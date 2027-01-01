package conclave.module

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import androidx.core.telecom.CallEndpointCompat
import java.time.Duration
import java.util.UUID
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.AudioDeviceInfoBuilder

private class FakeSystemCall(val events: SystemCallEvents, val startedOnEarpiece: Boolean) : SystemCallControls {
    override val routes = MutableSharedFlow<SystemCallRoute>(replay = 1)
    override val isMuted = MutableStateFlow(false)
    val moves = mutableListOf<Int>()
    val over = CompletableDeferred<Unit>()
    var activations = 0
    var hangUps = 0
    var takesMoves = true
    var answer: CompletableDeferred<Boolean>? = null
    var onMove: (CallEndpointCompat) -> Unit = {}

    override suspend fun activate(): Boolean {
        activations += 1
        answer?.let { late -> return withContext(NonCancellable) { late.await() } }
        return !over.isCompleted
    }

    override suspend fun move(endpoint: CallEndpointCompat): Boolean {
        moves += endpoint.type
        if (takesMoves) onMove(endpoint)
        return takesMoves
    }

    override suspend fun hangUp() {
        hangUps += 1
        over.complete(Unit)
    }
}

private class FakeSystemCallLine : SystemCallLine {
    val calls = mutableListOf<FakeSystemCall>()
    var tries = 0
    var refuses = false
    var waits: CompletableDeferred<Unit>? = null
    var answer: CompletableDeferred<Boolean>? = null

    override suspend fun open(
        title: String,
        startsOnEarpiece: Boolean,
        events: SystemCallEvents,
        opened: (SystemCallControls) -> Unit,
    ) {
        tries += 1
        waits?.await()
        if (refuses) throw UnsupportedOperationException("no calls here")
        val call = FakeSystemCall(events, startsOnEarpiece)
        call.answer = answer
        calls += call
        opened(call)
        call.over.await()
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33], shadows = [CountingAudioManager::class])
class SystemCallTests {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val manager: AudioManager get() = context.getSystemService(AudioManager::class.java)
    private val audio: CountingAudioManager get() = Shadow.extract(manager)
    private val phone = device(1, AudioDeviceInfo.TYPE_BUILTIN_EARPIECE)
    private val speaker = device(2, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
    private val headset = device(12, AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
    private val phoneEndpoint = endpoint("Earpiece", CallEndpointCompat.TYPE_EARPIECE)
    private val speakerEndpoint = endpoint("Speaker", CallEndpointCompat.TYPE_SPEAKER)
    private val headsetEndpoint = endpoint("Buds", CallEndpointCompat.TYPE_BLUETOOTH)

    private val line = FakeSystemCallLine()
    private val presence = CallPresence()
    private val commands = mutableListOf<SystemCallCommandKind>()
    private val waiting = mutableListOf<() -> Unit>()
    private var isAppBusy = false
    private val owner = AudioRouteOwner()
    private val routeEvents = mutableListOf<String>()
    private lateinit var systemCall: SystemCall
    private lateinit var media: WebRTCClient

    private val call: FakeSystemCall get() = line.calls.last()

    private fun device(id: Int, type: Int): AudioDeviceInfo {
        fun portField(name: String) =
            Class.forName("android.media.AudioPort").getDeclaredField(name).apply { isAccessible = true }

        val made = AudioDeviceInfoBuilder.newBuilder().setType(type).build()
        val port = AudioDeviceInfo::class.java.getDeclaredField("mPort").apply { isAccessible = true }.get(made)
        val handle = Class.forName("android.media.AudioHandle").getDeclaredConstructor(Int::class.javaPrimitiveType)
            .apply { isAccessible = true }.newInstance(id)
        portField("mHandle").set(port, handle)
        portField("mRole").setInt(port, 2)
        return made
    }

    private fun builtInMicrophone(id: Int): AudioDeviceInfo {
        val made = device(id, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
        val port = AudioDeviceInfo::class.java.getDeclaredField("mPort").apply { isAccessible = true }.get(made)
        Class.forName("android.media.AudioPort").getDeclaredField("mRole").apply { isAccessible = true }.setInt(port, 1)
        val inputType = Class.forName("android.media.AudioSystem").getDeclaredField("DEVICE_IN_BUILTIN_MIC").apply { isAccessible = true }.getInt(null)
        Class.forName("android.media.AudioDevicePort").getDeclaredField("mType").apply { isAccessible = true }.setInt(port, inputType)
        return made
    }

    private fun endpoint(name: String, type: Int) = CallEndpointCompat(name, type, ParcelUuid(UUID.randomUUID()))

    private fun field(name: String) = WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }

    private fun pass(seconds: Long = 2) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    private fun inputs(phase: MeetingPhaseKind, isMuted: Boolean) =
        CallPresenceInputs.make(callSession = 1, sessionPhase = phase, roomLabel = "Standup", isMuted = isMuted)

    private fun be(phase: MeetingPhaseKind, isMuted: Boolean = true) {
        presence.apply(inputs(phase, isMuted))
        pass(seconds = 0)
    }

    private fun devices(vararg devices: AudioDeviceInfo) {
        audio.setOutputDevices(devices.toList())
        audio.setAvailableCommunicationDevices(devices.toList())
    }

    private fun systemRoute(current: CallEndpointCompat, vararg available: CallEndpointCompat) {
        call.onMove = { next -> call.routes.tryEmit(SystemCallRoute(next, available.toList())) }
        call.routes.tryEmit(SystemCallRoute(current, available.toList()))
        pass()
    }

    @Before
    fun prepare() {
        useThisTestsContext()
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.BLUETOOTH_CONNECT)
        val lane = CallAudioLane(Handler(Looper.getMainLooper()))
        systemCall = SystemCall(
            lane = lane,
            makeLine = { line },
            makeOtherCalls = { OtherCalls(context, lane.handler) },
            command = { kind, session, handled ->
                val work = {
                    presence.handle(kind, source = SystemCallSource.telecom, presenceSession = session)
                    handled()
                }
                if (isAppBusy) waiting.add(work) else work()
            },
        )
        presence.adapters = CallPresenceAdapters.single(systemCall.presenceAdapter())
        presence.onCommand = { commands += it.kind }
        owner.presence = presence
        owner.nowMillis = { SystemClock.uptimeMillis().toDouble() }
        owner.onRouteEvent = { routeEvents += it.routeId }
        media = WebRTCClient()
        media.callAudioLane = lane
        media.systemCall = systemCall
        media.routeOwnerOverride = owner
        devices(speaker, phone)
        audio.startOn(speaker)
    }

    @After
    fun stopAudio() {
        releaseAudio()
    }

    private fun releaseAudio() {
        WebRTCClient::class.java.getDeclaredMethod("releaseCallAudioMode").apply { isAccessible = true }.invoke(media)
        pass(seconds = 0)
    }

    private fun join(isMuted: Boolean = true) {
        be(MeetingPhaseKind.entering, isMuted)
        media.activateCallAudioSession()
        pass()
        be(MeetingPhaseKind.inCall, isMuted)
    }

    private fun joinInSystem(isMuted: Boolean = true) {
        join(isMuted)
        systemRoute(speakerEndpoint, speakerEndpoint, phoneEndpoint)
        assertEquals(SystemCallState.Active, systemCall.state)
        audio.requested.clear()
    }

    private fun answerPhoneCall() {
        manager.mode = AudioManager.MODE_IN_CALL
        audio.setNextFocusRequestResponse(AudioManager.AUDIOFOCUS_REQUEST_DELAYED)
        call.events.putOnHold()
        pass(seconds = 0)
    }

    private fun endPhoneCall() {
        manager.mode = AudioManager.MODE_NORMAL
        audio.setNextFocusRequestResponse(AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        audio.lastAudioFocusRequest.listener.onAudioFocusChange(AudioManager.AUDIOFOCUS_GAIN)
        pass(seconds = 0)
    }

    @Test
    fun theSystemHearsOfACallOnlyOnceItIsJoined() {
        be(MeetingPhaseKind.entering)
        be(MeetingPhaseKind.waiting)
        assertEquals(0, line.tries)
        be(MeetingPhaseKind.home)
        assertEquals(0, line.tries)

        join()

        assertEquals(1, line.calls.size)
        assertEquals(1, call.activations)
    }

    @Test
    fun theAppGivesItsRouteModeAndFocusToTheSystem() {
        join()
        systemRoute(speakerEndpoint, speakerEndpoint, phoneEndpoint)

        assertEquals(AudioManager.MODE_NORMAL, manager.mode)
        assertTrue(audio.lastAbandonedAudioFocusRequest != null)
        audio.requested.clear()
        media.selectAudioOutput("out:1")
        pass(seconds = 30)

        assertEquals(listOf(CallEndpointCompat.TYPE_EARPIECE), call.moves)
        assertEquals(emptyList<Int>(), audio.requested)
        assertEquals(AudioManager.MODE_NORMAL, manager.mode)
        assertEquals("out:1", owner.route.currentId)
        assertEquals(RouteSwitchPhase.idle, owner.route.phase)
        assertEquals(AudioInterruptionKind.none, presence.snapshot.interruption)
    }

    @Test
    fun aRouteEventNeverSetsARoute() {
        joinInSystem()
        devices(speaker, phone, headset)
        val all = arrayOf(speakerEndpoint, phoneEndpoint, headsetEndpoint)
        repeat(20) { turn ->
            systemRoute(if (turn % 2 == 0) headsetEndpoint else speakerEndpoint, *all)
            audio.listAgain(speaker, phone, headset)
            audio.callOnCommunicationDeviceChangedListeners(if (turn % 2 == 0) headset else speaker)
            pass()
        }

        assertEquals(emptyList<Int>(), call.moves)
        assertEquals(emptyList<Int>(), audio.requested)
        assertEquals("out:2", owner.route.currentId)
    }

    @Test
    fun aHeadsetTheSystemPicksIsShownAndNamedOnce() {
        joinInSystem()
        routeEvents.clear()
        devices(speaker, phone, headset)
        systemRoute(headsetEndpoint, speakerEndpoint, phoneEndpoint, headsetEndpoint)
        assertEquals("out:12", owner.route.currentId)
        devices(speaker, phone)
        systemRoute(speakerEndpoint, speakerEndpoint, phoneEndpoint)

        assertEquals("out:2", owner.route.currentId)
        assertEquals(listOf("out:12", "out:2"), routeEvents)
        assertEquals(emptyList<Int>(), call.moves)
    }

    @Test
    fun anEarpieceChosenBeforeTheCallIsAskedForOnceAndOnlyOnce() {
        be(MeetingPhaseKind.entering)
        media.activateCallAudioSession()
        pass()
        media.selectAudioOutput("out:1")
        pass()
        be(MeetingPhaseKind.inCall)
        assertTrue(call.startedOnEarpiece)
        call.takesMoves = false
        routeEvents.clear()

        systemRoute(speakerEndpoint, speakerEndpoint, phoneEndpoint)
        pass(seconds = 30)
        audio.listAgain(speaker, phone)
        pass(seconds = 30)

        assertEquals(listOf(CallEndpointCompat.TYPE_EARPIECE), call.moves)
        assertEquals("out:2", owner.route.currentId)
    }

    @Test
    fun aChoiceTheSystemRefusesEndsAsAFailedChoice() {
        joinInSystem()
        call.takesMoves = false
        media.selectAudioOutput("out:1")
        pass(seconds = 30)

        assertEquals(1, call.moves.size)
        assertEquals(RouteSwitchPhase.failed, owner.route.phase)
        assertEquals("out:2", owner.route.currentId)
        assertEquals("out:2", media.currentAudioOutputId())
    }

    @Test
    fun aRefusedRegistrationLeavesTheCallAsItWas() {
        line.refuses = true
        join()
        pass(seconds = 30)

        assertEquals(1, line.tries)
        assertEquals(SystemCallState.Absent, systemCall.state)
        assertEquals(AudioManager.MODE_IN_COMMUNICATION, manager.mode)
        assertEquals(CallPresencePhase.live, presence.snapshot.phase)
        assertEquals(emptyList<SystemCallCommandKind>(), commands)
        media.selectAudioOutput("out:1")
        pass()
        assertTrue(audio.now === phone)
        audio.lastAudioFocusRequest.listener.onAudioFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)
        pass(seconds = 0)
        assertEquals(AudioInterruptionKind.otherAudio, presence.snapshot.interruption)
    }

    @Test
    fun aCallJoinedDuringAPhoneCallIsNotRegistered() {
        be(MeetingPhaseKind.entering)
        manager.mode = AudioManager.MODE_IN_CALL
        be(MeetingPhaseKind.inCall)
        pass(seconds = 5)

        assertEquals(0, line.tries)
        assertEquals(CallPresencePhase.live, presence.snapshot.phase)
    }

    @Test
    fun aPhoneCallHoldsTheCallAndItsEndBringsItBack() {
        joinInSystem()
        val first = call
        answerPhoneCall()

        assertEquals(CallPresencePhase.onHold, presence.snapshot.phase)
        assertEquals(1, first.hangUps)
        pass(seconds = 120)
        assertEquals(1, line.calls.size)
        assertEquals(AudioManager.MODE_IN_CALL, manager.mode)
        assertEquals(CallPresencePhase.onHold, presence.snapshot.phase)
        endPhoneCall()

        assertEquals(2, line.calls.size)
        assertEquals(CallPresencePhase.live, presence.snapshot.phase)
        assertEquals(listOf(SystemCallCommandKind.hold, SystemCallCommandKind.resume), commands)
        assertEquals(1, first.hangUps)
        assertEquals(0, call.hangUps)
        assertEquals(emptyList<Int>(), audio.requested)
    }

    @Test
    fun theRouteFromBeforeThePhoneCallIsAskedForOnceAfterIt() {
        joinInSystem()
        media.selectAudioOutput("out:1")
        pass()
        answerPhoneCall()
        endPhoneCall()
        systemRoute(speakerEndpoint, speakerEndpoint, phoneEndpoint)
        pass(seconds = 30)

        assertEquals(listOf(CallEndpointCompat.TYPE_EARPIECE), call.moves)
        assertEquals("out:1", owner.route.currentId)
    }

    @Test
    fun aHoldFromACarStaysRegisteredUntilTheCarTakesItOff() {
        joinInSystem()
        call.events.putOnHold()
        pass(seconds = 60)
        assertEquals(SystemCallState.Held, systemCall.state)
        assertEquals(0, call.hangUps)
        call.events.takenOffHold()
        pass(seconds = 0)

        assertEquals(CallPresencePhase.live, presence.snapshot.phase)
        assertEquals(1, line.calls.size)
    }

    @Test
    fun theResumeButtonTakesTheCallOffHold() {
        joinInSystem()
        call.events.putOnHold()
        pass()
        systemCall.resume()
        pass(seconds = 0)
        assertEquals(CallPresencePhase.live, presence.snapshot.phase)
        assertEquals(2, call.activations)

        answerPhoneCall()
        manager.mode = AudioManager.MODE_NORMAL
        systemCall.resume()
        pass(seconds = 0)
        assertEquals(CallPresencePhase.live, presence.snapshot.phase)
        assertEquals(2, line.calls.size)
    }

    @Test
    fun hangingUpFromAWatchLeavesTheCallAndEndsItOnce() {
        joinInSystem()
        call.events.hungUp()
        call.over.complete(Unit)
        pass(seconds = 0)
        assertEquals(listOf(SystemCallCommandKind.leave), commands)
        be(MeetingPhaseKind.leaving)
        be(MeetingPhaseKind.home)
        releaseAudio()
        pass(seconds = 10)

        assertEquals(0, call.hangUps)
        assertEquals(1, line.tries)
        assertEquals(SystemCallState.Absent, systemCall.state)
        assertEquals(emptyList<Int>(), audio.requested)
    }

    @Test
    fun leavingFromTheAppEndsTheSystemCallOnce() {
        joinInSystem()
        be(MeetingPhaseKind.recovering)
        be(MeetingPhaseKind.inCall)
        assertEquals(1, line.tries)
        be(MeetingPhaseKind.leaving)
        be(MeetingPhaseKind.home)
        releaseAudio()
        pass(seconds = 10)

        assertEquals(1, call.hangUps)
        assertEquals(1, line.tries)
        assertEquals(emptyList<SystemCallCommandKind>(), commands)
        assertEquals(emptyList<Int>(), audio.requested)
    }

    @Test
    fun leavingWhileTheSystemStillDecidesEndsItOnce() {
        val answer = CompletableDeferred<Unit>()
        line.waits = answer
        join()
        be(MeetingPhaseKind.leaving)
        be(MeetingPhaseKind.home)
        answer.complete(Unit)
        pass(seconds = 10)

        assertEquals(1, line.calls.size)
        assertEquals(0, call.activations)
        assertEquals(1, call.hangUps)
    }

    @Test
    fun aSecondCallWaitsForTheFirstToEnd() {
        joinInSystem()
        val first = call
        be(MeetingPhaseKind.home)
        join()
        pass()

        assertEquals(1, first.hangUps)
        assertEquals(2, line.calls.size)
        assertEquals(0, call.hangUps)
        assertEquals(1, call.activations)
    }

    private fun joinAgainBeforeTheSystemAnswers(answer: Boolean) {
        val late = CompletableDeferred<Boolean>()
        line.answer = late
        join()
        be(MeetingPhaseKind.home)
        line.answer = CompletableDeferred()
        join()
        assertEquals(2, line.calls.size)
        late.complete(answer)
        pass()
        assertEquals(SystemCallState.Registering, systemCall.state)
        assertEquals(0, call.hangUps)
        call.answer?.complete(true)
        pass()
        assertEquals(SystemCallState.Active, systemCall.state)
    }

    @Test
    fun aLateRefusalLeavesTheNextCallAlone() = joinAgainBeforeTheSystemAnswers(answer = false)

    @Test
    fun aLateYesIsNotTakenForTheNextCall() = joinAgainBeforeTheSystemAnswers(answer = true)

    @Test
    fun aMuteRightAfterAnUnmuteOnTheWatchIsHeard() {
        muteFromAWatch()
        call.isMuted.value = false
        pass(seconds = 0)
        call.isMuted.value = true
        pass(seconds = 0)
        assertEquals(listOf(SystemCallCommandKind.unmute, SystemCallCommandKind.mute), commands)
        call.isMuted.value = false
        pass(seconds = 0)
        assertEquals(SystemCallCommandKind.unmute, commands.last())
    }

    @Test
    fun anOlderAnswerDoesNotUndoANewerMuteOnTheWatch() {
        muteFromAWatch()
        isAppBusy = true
        call.isMuted.value = false
        pass(seconds = 0)
        call.isMuted.value = true
        manager.isMicrophoneMute = true
        pass(seconds = 0)
        isAppBusy = false
        waiting.removeAt(0)()
        be(MeetingPhaseKind.inCall, isMuted = false)
        assertTrue(manager.isMicrophoneMute)
        waiting.removeAt(0)()
        be(MeetingPhaseKind.inCall, isMuted = true)
        assertEquals(listOf(SystemCallCommandKind.unmute, SystemCallCommandKind.mute), commands)

        call.isMuted.value = false
        pass(seconds = 0)
        assertEquals(SystemCallCommandKind.unmute, commands.last())
        be(MeetingPhaseKind.inCall, isMuted = false)
        assertFalse(manager.isMicrophoneMute)
    }

    @Test
    fun leavingDuringThePhoneCallEndsTheWait() {
        joinInSystem()
        answerPhoneCall()
        be(MeetingPhaseKind.leaving)
        be(MeetingPhaseKind.home)
        endPhoneCall()
        pass(seconds = 10)

        assertEquals(1, line.calls.size)
        assertEquals(1, call.hangUps)
    }

    @Test
    fun aMuteFromAWatchIsUndoneOnlyByTheWatchOrThePerson() {
        joinInSystem(isMuted = false)
        call.isMuted.value = true
        pass(seconds = 0)
        assertEquals(listOf(SystemCallCommandKind.mute), commands)
        be(MeetingPhaseKind.inCall, isMuted = true)
        call.isMuted.value = false
        pass(seconds = 0)
        assertEquals(listOf(SystemCallCommandKind.mute, SystemCallCommandKind.unmute), commands)
        be(MeetingPhaseKind.inCall, isMuted = false)

        commands.clear()
        call.isMuted.value = true
        pass(seconds = 0)
        be(MeetingPhaseKind.inCall, isMuted = true)
        manager.isMicrophoneMute = true
        be(MeetingPhaseKind.inCall, isMuted = false)
        assertFalse(manager.isMicrophoneMute)
        call.isMuted.value = false
        pass(seconds = 0)
        assertEquals(listOf(SystemCallCommandKind.mute), commands)
    }

    private fun muteFromAWatch() {
        joinInSystem(isMuted = false)
        call.isMuted.value = true
        pass(seconds = 0)
        be(MeetingPhaseKind.inCall, isMuted = true)
        assertEquals(listOf(SystemCallCommandKind.mute), commands)
        commands.clear()
    }

    @Test
    fun aMuteFromAWatchOutlivesAPhoneCall() {
        muteFromAWatch()
        answerPhoneCall()
        pass(seconds = 2)
        endPhoneCall()

        assertEquals(2, line.calls.size)
        assertEquals(SystemCallState.Active, systemCall.state)
        assertEquals(listOf(SystemCallCommandKind.hold, SystemCallCommandKind.resume), commands)
    }

    @Test
    fun aMuteFromAWatchOutlivesAShortHold() {
        muteFromAWatch()
        call.events.putOnHold()
        call.events.takenOffHold()
        call.isMuted.value = false
        pass(seconds = 0)

        assertEquals(listOf(SystemCallCommandKind.hold, SystemCallCommandKind.resume), commands)
    }

    @Test
    fun anAnsweredPhoneCallDoesNotUndoAMuteFromAWatch() {
        muteFromAWatch()
        manager.mode = AudioManager.MODE_IN_CALL
        call.isMuted.value = false
        pass(seconds = 0)

        assertEquals(emptyList<SystemCallCommandKind>(), commands)
    }

    @Test
    fun aMuteOfOnesOwnIsNotUndoneByAWatch() {
        joinInSystem(isMuted = true)
        call.isMuted.value = true
        pass(seconds = 0)
        call.isMuted.value = false
        pass(seconds = 0)

        assertEquals(emptyList<SystemCallCommandKind>(), commands)
    }

    @Test
    fun theSystemPicksTheMicrophoneUntilThePersonDoes() {
        val ownMicrophone = builtInMicrophone(3)
        audio.setInputDevices(listOf(ownMicrophone))
        shadowOf(RuntimeEnvironment.getApplication()).denyPermissions(android.Manifest.permission.BLUETOOTH_CONNECT)
        devices(speaker, phone, headset)
        joinInSystem(isMuted = false)
        systemRoute(headsetEndpoint, speakerEndpoint, phoneEndpoint, headsetEndpoint)
        assertEquals("${CallRouteDevices.key(headset)}|default", routeInUse())

        media.selectAudioInput(CallRouteDevices.selectionId(ownMicrophone, CallRouteDirection.input))
        pass()
        assertEquals("${CallRouteDevices.key(headset)}|${CallRouteDevices.key(ownMicrophone)}", routeInUse())
    }

    private fun routeInUse(): String {
        val router = WebRTCClient::class.java.getDeclaredMethod("getCallAudioRouter").apply { isAccessible = true }.invoke(media)
        return CallAudioRouter::class.java.getDeclaredField("lastSignature").apply { isAccessible = true }.get(router) as String
    }

    @Test
    fun aCallOnHoldCannotCaptureTheMicrophone() {
        joinInSystem(isMuted = false)
        field("localAudioTargetEnabled").setBoolean(media, true)
        field("localAudioEnabled").setBoolean(media, true)
        val isCapturing = WebRTCClient::class.java.getDeclaredMethod("shouldLocalAudioCaptureStayActive").apply { isAccessible = true }
        assertEquals(true, isCapturing.invoke(media))
        media.setCallOnHold(true)
        assertEquals(false, isCapturing.invoke(media))
        media.setCallOnHold(false)
        assertEquals(true, isCapturing.invoke(media))
    }

    @Test
    fun aPhoneWithoutTelecomKeepsTheCall() {
        val missing = systemCallNobodyTakes()
        presence.adapters = CallPresenceAdapters.single(missing.presenceAdapter())
        join()
        pass(seconds = 10)
        assertEquals(SystemCallState.Absent, missing.state)
        assertEquals(CallPresencePhase.live, presence.snapshot.phase)
    }
}
