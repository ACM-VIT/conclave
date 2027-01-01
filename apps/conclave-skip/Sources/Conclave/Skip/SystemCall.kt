package conclave.module

import android.media.AudioDeviceInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.android.asCoroutineDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import skip.foundation.ProcessInfo

internal enum class CallAudioAuthority { App, System, Nobody }

internal enum class SystemCallState(val audio: CallAudioAuthority) {
    Absent(CallAudioAuthority.App),
    Registering(CallAudioAuthority.Nobody),
    Active(CallAudioAuthority.System),
    Held(CallAudioAuthority.System),
    SteppedAside(CallAudioAuthority.Nobody),
    Over(CallAudioAuthority.Nobody),
}

internal interface SystemCallAudio {
    val isOnEarpiece: Boolean
    val isInterrupted: Boolean
    fun authorityChanged(authority: CallAudioAuthority)
    fun systemRouteChanged()
    fun clearSystemMute()
}

internal class SystemCall(
    private val lane: CallAudioLane,
    makeLine: () -> SystemCallLine,
    makeOtherCalls: () -> OtherCalls,
    private val command: (SystemCallCommandKind, Int, () -> Unit) -> Unit,
) {
    private val line by lazy(makeLine)
    private val otherCalls by lazy(makeOtherCalls)
    private val scope = CoroutineScope(SupervisorJob() + lane.handler.asCoroutineDispatcher())
    private val turn = Mutex()

    private var session = 0
    private var title = ""
    private var isAppMuted = true
    private var isOnHold = false
    private var isMutedBySystem = false
    private var isUnmuteAsked = false
    private var mutesOnTheirWay = 0
    private var leg: Leg? = null
    private var audio: SystemCallAudio? = null

    @Volatile
    var state = SystemCallState.Absent
        private set

    @Volatile
    var route: SystemCallRoute? = null
        private set

    private val lookForOtherCall = object : Runnable {
        override fun run() {
            if (state != SystemCallState.Held) return
            if (otherCalls.isOn()) stepAside() else lane.postDelayed(LOOK_INTERVAL_MILLIS, this)
        }
    }

    fun presenceAdapter(): CallPresenceAdapter =
        CallPresenceAdapter(name = "androidTelecom", presenceDidChange = { old, new ->
            if (old.phase != new.phase || old.presenceSession != new.presenceSession || old.isMuted != new.isMuted) {
                lane.post { follow(new) }
            }
        })

    fun resume() = lane.post {
        when (state) {
            SystemCallState.Held -> leg?.takeOffHold()
            SystemCallState.SteppedAside -> comeBack()
            SystemCallState.Absent -> tellAppToResume()
            SystemCallState.Registering, SystemCallState.Active, SystemCallState.Over -> Unit
        }
    }

    fun carry(next: SystemCallAudio) {
        audio = next
    }

    fun letGo(old: SystemCallAudio) {
        if (audio !== old) return
        audio = null
        if (state == SystemCallState.Over) enter(SystemCallState.Absent)
    }

    fun move(device: AudioDeviceInfo, devices: List<AudioDeviceInfo>, refused: () -> Unit) {
        val controls = leg?.controls ?: return
        val endpoint = route?.endpointFor(device, devices) ?: return
        scope.launch {
            if (!controls.move(endpoint)) refused()
        }
    }

    private fun follow(now: CallPresenceSnapshot) {
        val isInProgress = CallPresencePhasePolicy.isCallInProgress(now.phase)
        if (session != 0 && (!isInProgress || now.presenceSession != session)) end()
        if (session == 0 && isInProgress && state == SystemCallState.Over) enter(SystemCallState.Absent)
        val isUnmuted = isAppMuted && !now.isMuted
        isAppMuted = now.isMuted
        if (isUnmuted) isUnmuteAsked = false
        if (session == 0 && now.phase == CallPresencePhase.live) {
            session = now.presenceSession
            title = now.title.ifBlank { APP_NAME }
            if (audio?.isInterrupted != true && !otherCalls.isOn()) register()
        } else if (isUnmuted && mutesOnTheirWay == 0 && state.audio == CallAudioAuthority.System) {
            isMutedBySystem = false
            audio?.clearSystemMute()
        }
    }

    private fun register() {
        val opening = Leg()
        leg = opening
        enter(SystemCallState.Registering)
        scope.launch {
            try {
                turn.withLock {
                    if (leg === opening) line.open(title, audio?.isOnEarpiece == true, opening, opening::opened)
                }
            } catch (error: Throwable) {
                debugLog("[Call] The system did not take the call: ${error}")
            }
            opening.closed()
        }
    }

    private fun end() {
        session = 0
        isOnHold = false
        otherCalls.stopWaiting()
        hangUpLeg()
        enter(if (audio == null) SystemCallState.Absent else SystemCallState.Over)
    }

    private fun stepAside() {
        hangUpLeg()
        waitForOtherCalls()
    }

    private fun waitForOtherCalls() {
        enter(SystemCallState.SteppedAside)
        otherCalls.whenOver { comeBack() }
    }

    private fun comeBack() {
        if (state != SystemCallState.SteppedAside) return
        otherCalls.stopWaiting()
        register()
    }

    private fun tellAppToResume() {
        if (!isOnHold) return
        isOnHold = false
        tell(SystemCallCommandKind.resume)
    }

    private fun tell(kind: SystemCallCommandKind, handled: () -> Unit = {}) = command(kind, session, handled)

    private fun hangUpLeg() {
        val controls = leg?.controls
        dropLeg()
        if (controls != null) scope.launch { controls.hangUp() }
    }

    private fun dropLeg() {
        leg?.watching?.cancel()
        leg = null
        route = null
        isMutedBySystem = false
        isUnmuteAsked = false
    }

    private fun enter(next: SystemCallState) {
        if (state == next) return
        val before = state.audio
        state = next
        NativePerformanceDiagnostics.event("system_call", "state=$next")
        if (before != next.audio) audio?.authorityChanged(next.audio)
    }

    private inner class Leg : SystemCallEvents {
        var controls: SystemCallControls? = null
            private set
        var watching: Job? = null
            private set

        private val isCurrent: Boolean get() = leg === this

        fun opened(controls: SystemCallControls) {
            if (!isCurrent) {
                scope.launch { controls.hangUp() }
                return
            }
            this.controls = controls
            watching = scope.launch {
                val isActive = controls.activate()
                if (!isCurrent) return@launch
                if (!isActive) {
                    hangUpLeg()
                    giveAudioBack()
                    return@launch
                }
                if (state == SystemCallState.Registering) {
                    enter(SystemCallState.Active)
                    tellAppToResume()
                }
                launch { controls.routes.collect { routed(it) } }
                launch { controls.isMuted.collect { muted(it) } }
            }
        }

        fun closed() {
            if (!isCurrent) return
            dropLeg()
            if (state == SystemCallState.Held) waitForOtherCalls() else giveAudioBack()
        }

        fun takeOffHold() {
            val controls = controls ?: return
            scope.launch {
                val isActive = controls.activate()
                if (!isCurrent || state != SystemCallState.Held) return@launch
                if (isActive) {
                    takenOffHold()
                } else {
                    hangUpLeg()
                    giveAudioBack()
                }
            }
        }

        override fun hungUp() {
            if (!isCurrent) return
            dropLeg()
            enter(SystemCallState.Over)
            tell(SystemCallCommandKind.leave)
        }

        override fun putOnHold() {
            if (!isCurrent || state == SystemCallState.Held) return
            isOnHold = true
            isMutedBySystem = false
            isUnmuteAsked = false
            enter(SystemCallState.Held)
            tell(SystemCallCommandKind.hold)
            lookForOtherCall.run()
        }

        override fun takenOffHold() {
            if (!isCurrent || state != SystemCallState.Held) return
            enter(SystemCallState.Active)
            tellAppToResume()
            audio?.systemRouteChanged()
        }

        private fun giveAudioBack() {
            enter(SystemCallState.Absent)
            tellAppToResume()
        }

        private fun routed(next: SystemCallRoute) {
            route = next
            if (state == SystemCallState.Active) audio?.systemRouteChanged()
        }

        private fun muted(isMuted: Boolean) {
            if (state != SystemCallState.Active) return
            if (isMuted && (!isAppMuted || isUnmuteAsked)) {
                isUnmuteAsked = false
                isMutedBySystem = true
                mutesOnTheirWay += 1
                tell(SystemCallCommandKind.mute) { lane.post { mutesOnTheirWay -= 1 } }
            } else if (!isMuted && isMutedBySystem) {
                isMutedBySystem = false
                if (otherCalls.isOn()) return
                isUnmuteAsked = true
                tell(SystemCallCommandKind.unmute)
            }
        }
    }

    companion object {
        private const val LOOK_INTERVAL_MILLIS = 1_000L
        private const val APP_NAME = "Conclave"

        val shared: SystemCall by lazy {
            val lane = CallAudioLane.shared
            SystemCall(
                lane = lane,
                makeLine = { CoreTelecomLine(ProcessInfo.processInfo.androidContext) },
                makeOtherCalls = { OtherCalls(ProcessInfo.processInfo.androidContext, lane.handler) },
                command = { kind, session, handled -> CallActionDispatcher.handle(kind, SystemCallSource.telecom, session, handled) },
            )
        }
    }
}
