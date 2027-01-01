package conclave.module

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import org.webrtc.audio.JavaAudioDeviceModule

internal class CallAudioRouteReading(
    val outputs: List<AudioDeviceInfo>,
    val inputs: List<AudioDeviceInfo>,
    val routeDevices: List<AudioDeviceInfo>,
    val hiddenBluetooth: List<AudioDeviceInfo>,
    val current: AudioDeviceInfo?,
    val isSpeakerphoneOn: Boolean,
    val isSystemRoute: Boolean,
    val isSystemMoving: Boolean,
) {
    val signature: String = listOf(outputs, inputs, hiddenBluetooth, listOfNotNull(current))
        .joinToString("|") { devices -> devices.joinToString(",") { CallRouteDevices.key(it) } } + "|$isSpeakerphoneOn|$isSystemRoute|$isSystemMoving"

    fun hides(selectionId: String): Boolean = hiddenBluetooth.any { CallRouteDevices.matches(selectionId, it) }
}

internal class CallAudioRouteRequest(
    val session: Long,
    val isInCall: Boolean,
    val outputId: String?,
    val inputId: String?,
    val records: Boolean,
    val acknowledgedMoves: Int,
    val choice: Int,
    val audioModule: JavaAudioDeviceModule?,
)

internal class CallAudioRouteResult(
    val reading: CallAudioRouteReading,
    val signature: String,
    val droppedOutputId: String?,
    val droppedInputId: String?,
)

internal interface CallAudioRouterListener {
    fun routeApplied(session: Long, result: CallAudioRouteResult)
    fun devicesChanged(session: Long, reading: CallAudioRouteReading, added: Boolean, removed: Boolean)
    fun routeMoved(session: Long, reading: CallAudioRouteReading, moves: Int)
    fun otherCallAudioChanged(session: Long, hasAudio: Boolean)
}

internal class CallAudioRouter(
    private val context: Context,
    private val lane: CallAudioLane,
    private val listener: CallAudioRouterListener,
    private val systemCall: SystemCall = SystemCall.shared,
) : SystemCallAudio {
    private class Ask {
        var count = 0
        var isAnswered = true
        var isRefused = false
        var sentAtMillis = 0L
        var heldSinceMillis = -1L
    }

    private val manager = context.getSystemService(AudioManager::class.java)
    private val newestRequest = AtomicLong(0)
    private val isUnmutePosted = AtomicBoolean(false)

    private var session = 0L
    private var lastRequest: CallAudioRouteRequest? = null
    private var known: AudioDeviceInfo? = null
    private var waitingFor: AudioDeviceInfo? = null
    private var moves = 0
    private val asks = HashMap<String, Ask>()
    private var announcedDevices: Set<String> = emptySet()
    private var focus: CallAudioFocus? = null
    private var deviceCallback: AudioDeviceCallback? = null
    private var routeListener: AudioManager.OnCommunicationDeviceChangedListener? = null
    private var inputModule: JavaAudioDeviceModule? = null
    private var inputKey: String? = null
    private var lastSignature = ""
    private var askedChoice: Int? = null
    private var askedDevice: AudioDeviceInfo? = null
    private var lastReading: CallAudioRouteReading? = null
    private var isHandedOver = false

    private val authority: CallAudioAuthority
        get() {
            val granted = systemCall.state.audio
            return if (granted == CallAudioAuthority.System && systemCall.route == null) CallAudioAuthority.Nobody else granted
        }

    private val systemAnswerCheck = Runnable {
        if (askedDevice != null) systemMoveIsOver()
    }

    private val answerCheck = Runnable {
        val request = lastRequest
        if (waitingFor != null && request != null && request.session == session) apply(request)
    }

    fun request(request: CallAudioRouteRequest) {
        val ticket = newestRequest.incrementAndGet()
        lane.post {
            if (ticket == newestRequest.get()) apply(request)
        }
    }

    fun forgetRefusals() {
        lane.post { asks.clear() }
    }

    fun unmuteMicrophone() {
        if (!isUnmutePosted.compareAndSet(false, true)) return
        lane.post {
            isUnmutePosted.set(false)
            if (authority == CallAudioAuthority.App) unmuteIfMuted()
        }
    }

    fun clearInput(module: JavaAudioDeviceModule?) {
        lane.post { preferInput(module, null) }
    }

    fun refresh(done: (CallAudioRouteReading) -> Unit) {
        lane.post { done(read()) }
    }

    fun stop() {
        newestRequest.incrementAndGet()
        lane.post { detach() }
    }

    fun read(): CallAudioRouteReading {
        val system = systemCall.route.takeIf { authority == CallAudioAuthority.System }
        val showsBluetooth = system != null || Build.VERSION.SDK_INT < 31 || PermissionHelper.hasBluetoothConnectPermission()
        val ports = ports(AudioManager.GET_DEVICES_OUTPUTS) + ports(AudioManager.GET_DEVICES_INPUTS)
        val communication = if (Build.VERSION.SDK_INT >= 31) communicationDevices() ?: ports else emptyList()
        val visible = if (showsBluetooth) communication else communication.filterNot { CallRouteDevices.isBluetooth(it) }
        val routeDevices = CallRouteDevices.dedupe(visible + ports)
        val listed = (if (Build.VERSION.SDK_INT >= 31) visible else routeDevices).filter { CallRouteDevices.isOutput(it) }
        return CallAudioRouteReading(
            outputs = CallRouteDevices.sorted(system?.outputsIn(listed) ?: listed),
            inputs = CallRouteDevices.sorted(routeDevices.filter { CallRouteDevices.isInput(it) }),
            routeDevices = routeDevices,
            hiddenBluetooth = if (showsBluetooth) emptyList() else {
                CallRouteDevices.dedupe(communication + ports).filter { CallRouteDevices.isBluetooth(it) }
            },
            current = if (system != null) system.currentIn(listed) else currentDevice(),
            isSpeakerphoneOn = Build.VERSION.SDK_INT < 31 && isSpeakerphoneOn(),
            isSystemRoute = system != null,
            isSystemMoving = system != null && askedDevice != null,
        )
    }

    private fun apply(request: CallAudioRouteRequest) {
        val startedAt = System.nanoTime()
        if (request.isInCall) attach(request.session)
        lastRequest = request
        val focusHeld = focus?.isHeld == true
        val authority = authority
        var reading = lastReading.takeIf { authority == CallAudioAuthority.Nobody } ?: read()
        val dropsOutput = authority != CallAudioAuthority.Nobody && isGone(request.outputId, reading.outputs, CallRouteDirection.output, reading)
        val dropsInput = authority != CallAudioAuthority.Nobody && isGone(request.inputId, reading.inputs, CallRouteDirection.input, reading)
        val outputId = request.outputId?.takeUnless { dropsOutput }
        val inputId = request.inputId?.takeUnless { dropsInput }
        val isRouteOurs = request.acknowledgedMoves == moves || !request.isInCall

        val signature: String
        if (authority == CallAudioAuthority.Nobody) {
            signature = lastSignature
        } else if (authority == CallAudioAuthority.System) {
            if (CallRouteDevices.isSame(reading.current, askedDevice)) stopAskingSystem()
            askSystem(request.choice, outputId, inputId, reading)
            reading = read()
            signature = followInput(request, reading, inputId)
        } else if (Build.VERSION.SDK_INT >= 31) {
            if (isRouteOurs && place(target(outputId, inputId, request, reading), request, reading)) reading = read()
            if (enterCommunicationMode()) reading = read()
            known = reading.current
            signature = followInput(request, reading, inputId)
        } else {
            enterCommunicationMode()
            signature = placeBeforeCommunicationDevices(outputId, inputId, request, reading)
            reading = read()
        }
        lastSignature = signature
        lastReading = reading
        if (request.records && authority == CallAudioAuthority.App) unmuteIfMuted()
        NativePerformanceDiagnostics.timingAlways(
            "audio_route_apply",
            startedAt,
            "record=${request.records} focusHeld=$focusHeld waiting=${waitingFor != null}"
        )
        listener.routeApplied(
            request.session,
            CallAudioRouteResult(
                reading = reading,
                signature = signature,
                droppedOutputId = request.outputId.takeIf { dropsOutput },
                droppedInputId = request.inputId.takeIf { dropsInput },
            )
        )
    }

    override val isOnEarpiece: Boolean
        get() {
            val chosen = lastRequest?.outputId ?: return false
            return ports(AudioManager.GET_DEVICES_OUTPUTS).any {
                it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE && CallRouteDevices.matches(chosen, it)
            }
        }

    override val isInterrupted: Boolean get() = focus?.isInterrupted == true

    override fun authorityChanged(authority: CallAudioAuthority) {
        when (authority) {
            CallAudioAuthority.Nobody -> {
                stopWaiting()
                handFocusOver()
            }
            CallAudioAuthority.System -> {
                askedChoice = null
                stopAskingSystem()
                handRouteOver()
            }
            CallAudioAuthority.App -> {
                isHandedOver = false
                asks.clear()
                portsChanged()
                lastRequest?.let { apply(it) }
            }
        }
    }

    override fun systemRouteChanged() {
        portsChanged()
        lastRequest?.let { apply(it) }
    }

    override fun clearSystemMute() = unmuteIfMuted()

    private fun handFocusOver() {
        try {
            focus?.handOver()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to hand over call audio focus: ${error}")
        }
    }

    private fun handRouteOver() {
        isHandedOver = true
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                manager.clearCommunicationDevice()
            } else {
                @Suppress("DEPRECATION")
                manager.stopBluetoothSco()
            }
            manager.mode = AudioManager.MODE_NORMAL
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to hand over the call route: ${error}")
        }
    }

    private fun askSystem(choice: Int, outputId: String?, inputId: String?, reading: CallAudioRouteReading) {
        if (choice == askedChoice) return
        askedChoice = choice
        val wanted = outputId?.let { id ->
            reading.outputs.firstOrNull { CallRouteDevices.matches(id, it, CallRouteDirection.output) }
        } ?: inputId?.let { id ->
            reading.inputs.firstOrNull { CallRouteDevices.matches(id, it, CallRouteDirection.input) && CallRouteDevices.isOutput(it) }
        } ?: return
        if (CallRouteDevices.isSame(wanted, reading.current)) return
        stopAskingSystem()
        askedDevice = wanted
        lane.postDelayed(SYSTEM_ANSWER_MILLIS, systemAnswerCheck)
        systemCall.move(wanted, reading.outputs) {
            if (CallRouteDevices.isSame(askedDevice, wanted)) systemMoveIsOver()
        }
    }

    private fun systemMoveIsOver() {
        stopAskingSystem()
        systemRouteChanged()
    }

    private fun stopAskingSystem() {
        askedDevice = null
        lane.cancel(systemAnswerCheck)
    }

    private fun followInput(request: CallAudioRouteRequest, reading: CallAudioRouteReading, inputId: String?): String {
        val isLeftToSystem = reading.isSystemRoute &&
            (inputId == null || reading.inputs.none { CallRouteDevices.matches(inputId, it, CallRouteDirection.input) && CallRouteDevices.canApply(it) })
        val input = if (isLeftToSystem) null else CallRouteDevices.captureInput(
            inputs = reading.inputs,
            routeDevices = CallRouteDevices.applicable(CallRouteDevices.sorted(reading.routeDevices)),
            selectedInputId = inputId,
            preferredOutput = waitingFor ?: reading.current,
        )
        preferInput(request.audioModule, input)
        return "${CallRouteDevices.key(reading.current)}|${CallRouteDevices.key(input)}"
    }

    private fun isGone(
        selectionId: String?,
        devices: List<AudioDeviceInfo>,
        direction: CallRouteDirection,
        reading: CallAudioRouteReading,
    ): Boolean {
        if (selectionId.isNullOrBlank()) return false
        return devices.none { CallRouteDevices.matches(selectionId, it, direction) } && !reading.hides(selectionId)
    }

    private fun target(
        outputId: String?,
        inputId: String?,
        request: CallAudioRouteRequest,
        reading: CallAudioRouteReading,
    ): AudioDeviceInfo? {
        val inputs = CallRouteDevices.applicable(reading.inputs)
        val hasCaptureInput = !request.records || inputs.isNotEmpty()
        val wanted = outputId?.let { id ->
            reading.outputs.firstOrNull { CallRouteDevices.matches(id, it, CallRouteDirection.output) }
        } ?: inputId?.let { id ->
            inputs.firstOrNull { CallRouteDevices.matches(id, it, CallRouteDirection.input) && CallRouteDevices.isOutput(it) }
        } ?: CallRouteDevices.defaultTarget(reading.outputs, request.records, hasCaptureInput = hasCaptureInput)
        if (wanted == null || asks[CallRouteDevices.key(wanted)]?.isRefused != true) return wanted
        return CallRouteDevices.defaultTarget(
            reading.outputs,
            request.records,
            excluding = wanted,
            hasCaptureInput = hasCaptureInput
        )
    }

    private fun place(target: AudioDeviceInfo?, request: CallAudioRouteRequest, reading: CallAudioRouteReading): Boolean {
        val now = SystemClock.uptimeMillis()
        val ask = asks.getOrPut(CallRouteDevices.key(target)) { Ask() }
        val isLeaving = waitingFor != null && !CallRouteDevices.isSame(waitingFor, target)
        if (CallRouteDevices.isSame(reading.current, target) && !isLeaving) {
            landed(ask, now)
            return false
        }
        if (ask.heldSinceMillis >= 0 && now - ask.heldSinceMillis >= HELD_MILLIS) ask.count = 0
        ask.heldSinceMillis = -1
        if (!ask.isAnswered && now - ask.sentAtMillis < ANSWER_MILLIS) return false
        if (ask.count >= MAX_ASKS) {
            stopWaiting()
            return false
        }

        ask.count += 1
        ask.sentAtMillis = now
        ask.isAnswered = false
        waitingFor = target
        AudioRouteOwnerBridge.noteSetCommunicationDevice()
        if (send(target)) {
            if (CallRouteDevices.isSame(currentDevice(), target)) {
                landed(ask, now)
            } else {
                lane.cancel(answerCheck)
                lane.postDelayed(ANSWER_MILLIS, answerCheck)
            }
            return true
        }

        ask.isRefused = true
        stopWaiting()
        val fallback = target(request.outputId, request.inputId, request, reading)
        if (CallRouteDevices.isSame(fallback, target)) return true
        if (!CallRouteDevices.isSame(reading.current, fallback)) {
            AudioRouteOwnerBridge.noteSetCommunicationDevice()
            if (!send(fallback)) send(null)
        }
        return true
    }

    private fun send(target: AudioDeviceInfo?): Boolean {
        return try {
            if (target != null) return manager.setCommunicationDevice(target)
            manager.clearCommunicationDevice()
            true
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to set communication device: ${error}")
            false
        }
    }

    private fun landed(ask: Ask, now: Long) {
        ask.isAnswered = true
        if (ask.heldSinceMillis < 0) ask.heldSinceMillis = now
        stopWaiting()
    }

    private fun stopWaiting() {
        waitingFor = null
        lane.cancel(answerCheck)
    }

    private fun moved(device: AudioDeviceInfo?) {
        if (session == 0L || authority != CallAudioAuthority.App) return
        val awaited = waitingFor
        if (awaited != null && CallRouteDevices.isSame(device, awaited)) {
            lastRequest?.let { apply(it) }
            return
        }
        if (CallRouteDevices.isSame(device, known)) return
        val reading = read()
        if (CallRouteDevices.isSame(reading.current, known)) return
        known = reading.current
        stopWaiting()
        moves += 1
        listener.routeMoved(session, reading, moves)
    }

    private fun portsChanged() {
        if (session == 0L || authority == CallAudioAuthority.Nobody) return
        val reading = read()
        val devices = deviceIds(reading)
        val before = announcedDevices
        if (devices == before) return
        announcedDevices = devices
        val present = reading.routeDevices.map { CallRouteDevices.key(it) }
        if (CallRouteDevices.key(waitingFor) !in present) stopWaiting()
        startCountingAgain()
        listener.devicesChanged(
            session,
            reading,
            added = (devices - before).isNotEmpty(),
            removed = (before - devices).isNotEmpty(),
        )
    }

    private fun startCountingAgain() {
        val awaitedKey = CallRouteDevices.key(waitingFor)
        val awaited = asks[awaitedKey].takeIf { waitingFor != null }
        asks.clear()
        if (awaited == null) return
        awaited.count = 0
        asks[awaitedKey] = awaited
    }

    private fun deviceIds(reading: CallAudioRouteReading): Set<String> =
        reading.routeDevices.map { it.id.toString() }.toSet()

    private fun attach(next: Long) {
        if (session == next) {
            claimFocus()
            return
        }
        detach(clearsRoute = false)
        session = next
        systemCall.carry(this)
        isHandedOver = systemCall.state.audio == CallAudioAuthority.System
        askedChoice = null
        asks.clear()
        moves = 0
        announcedDevices = deviceIds(read())
        focus = CallAudioFocus(context, lane.handler) { hasAudio -> listener.otherCallAudioChanged(next, hasAudio) }
        claimFocus()
        watch()
    }

    private fun claimFocus() {
        if (authority != CallAudioAuthority.App) return
        try {
            focus?.claim()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to request call audio focus: ${error}")
        }
    }

    private fun detach(clearsRoute: Boolean = true) {
        session = 0L
        lastRequest = null
        known = null
        stopWaiting()
        asks.clear()
        unwatch()
        val givesRouteBack = clearsRoute && !isHandedOver
        if (givesRouteBack) clearRoute()
        try {
            focus?.release()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to release call audio focus: ${error}")
        }
        focus = null
        lastReading = null
        stopAskingSystem()
        systemCall.letGo(this)
        if (!givesRouteBack) return
        try {
            manager.mode = AudioManager.MODE_NORMAL
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to restore normal audio mode: ${error}")
        }
    }

    private fun clearRoute() {
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                manager.clearCommunicationDevice()
            } else {
                @Suppress("DEPRECATION")
                manager.stopBluetoothSco()
                @Suppress("DEPRECATION")
                manager.isBluetoothScoOn = false
                @Suppress("DEPRECATION")
                manager.isSpeakerphoneOn = false
            }
            unmuteIfMuted()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to release call audio mode: ${error}")
        }
    }

    private fun watch() {
        val devices = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(addedDevices: kotlin.Array<out AudioDeviceInfo>?) = portsChanged()

            override fun onAudioDevicesRemoved(removedDevices: kotlin.Array<out AudioDeviceInfo>?) = portsChanged()
        }
        try {
            manager.registerAudioDeviceCallback(devices, lane.handler)
            deviceCallback = devices
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to watch audio devices: ${error}")
        }
        if (Build.VERSION.SDK_INT < 31) return
        val route = AudioManager.OnCommunicationDeviceChangedListener { device -> moved(device) }
        try {
            manager.addOnCommunicationDeviceChangedListener({ command -> lane.handler.post(command) }, route)
            routeListener = route
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to watch communication device: ${error}")
        }
    }

    private fun unwatch() {
        deviceCallback?.let { runCatching { manager.unregisterAudioDeviceCallback(it) } }
        deviceCallback = null
        val route = routeListener ?: return
        routeListener = null
        if (Build.VERSION.SDK_INT >= 31) runCatching { manager.removeOnCommunicationDeviceChangedListener(route) }
    }

    private fun enterCommunicationMode(): Boolean {
        try {
            if (manager.mode == AudioManager.MODE_IN_COMMUNICATION) return false
            manager.mode = AudioManager.MODE_IN_COMMUNICATION
            NativePerformanceDiagnostics.event("audio_mode_set", "mode=in_communication")
            return true
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to set communication audio mode: ${error}")
            return false
        }
    }

    private fun unmuteIfMuted() {
        try {
            if (manager.isMicrophoneMute) manager.isMicrophoneMute = false
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to unmute system microphone: ${error}")
        }
    }

    private fun preferInput(module: JavaAudioDeviceModule?, device: AudioDeviceInfo?) {
        if (module == null) return
        val key = CallRouteDevices.key(device)
        if (inputModule === module && inputKey == key) return
        inputModule = module
        inputKey = key
        try {
            module.setPreferredInputDevice(device)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to apply preferred input device: ${error}")
        }
    }

    private fun ports(flags: Int): List<AudioDeviceInfo> {
        return try {
            manager.getDevices(flags).toList()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to list audio devices: ${error}")
            emptyList()
        }
    }

    private fun communicationDevices(): List<AudioDeviceInfo>? {
        if (Build.VERSION.SDK_INT < 31) return null
        return try {
            manager.availableCommunicationDevices
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to list communication devices: ${error}")
            null
        }
    }

    private fun currentDevice(): AudioDeviceInfo? {
        if (Build.VERSION.SDK_INT < 31) return null
        return try {
            manager.communicationDevice
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to read communication device: ${error}")
            null
        }
    }

    private fun placeBeforeCommunicationDevices(
        outputId: String?,
        inputId: String?,
        request: CallAudioRouteRequest,
        reading: CallAudioRouteReading,
    ): String {
        val chosenOutput = outputId?.let { id ->
            reading.outputs.firstOrNull { CallRouteDevices.matches(id, it, CallRouteDirection.output) }
        }
        val chosenInput = inputId?.let { id ->
            reading.inputs.firstOrNull { CallRouteDevices.matches(id, it, CallRouteDirection.input) }
        }
        val external = CallRouteDevices.automaticExternalOutput(
            devices = reading.outputs,
            records = request.records,
            hasCaptureInput = !request.records || chosenInput != null || reading.inputs.isNotEmpty(),
        )
        val output = chosenOutput ?: external
        useSpeakerphone(if (chosenOutput != null) chosenOutput.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else external == null)
        useBluetoothSco(output?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
        val input = chosenInput ?: CallRouteDevices.captureInput(
            inputs = reading.inputs,
            routeDevices = if (chosenOutput != null) emptyList() else reading.outputs,
            selectedInputId = null,
            preferredOutput = output,
        )
        preferInput(request.audioModule, input)
        return "${CallRouteDevices.key(output ?: CallRouteDevices.fallbackOutput(reading.outputs))}|${CallRouteDevices.key(input)}"
    }

    @Suppress("DEPRECATION")
    private fun isSpeakerphoneOn(): Boolean {
        return try {
            manager.isSpeakerphoneOn
        } catch (_: Throwable) {
            false
        }
    }

    @Suppress("DEPRECATION")
    private fun useSpeakerphone(enabled: Boolean) {
        try {
            if (manager.isSpeakerphoneOn != enabled) manager.isSpeakerphoneOn = enabled
        } catch (_: Throwable) {
        }
    }

    @Suppress("DEPRECATION")
    private fun useBluetoothSco(enabled: Boolean) {
        try {
            if (manager.isBluetoothScoOn == enabled) return
            manager.isBluetoothScoOn = enabled
            if (enabled) manager.startBluetoothSco() else manager.stopBluetoothSco()
        } catch (_: Throwable) {
        }
    }

    private companion object {
        const val MAX_ASKS = 3
        const val ANSWER_MILLIS = 1_500L
        const val HELD_MILLIS = 10_000L
        const val SYSTEM_ANSWER_MILLIS = 3_000L
    }
}
