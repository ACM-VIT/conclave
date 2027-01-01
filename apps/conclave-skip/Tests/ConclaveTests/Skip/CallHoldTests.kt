package conclave.module

import android.os.Looper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.launch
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
import org.webrtc.VideoTrack

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class CallHoldTests {
    private lateinit var call: MeetingViewModel
    private lateinit var adapters: CallPresenceAdapters

    @Before
    fun joinTheCall() {
        useThisTestsContext()
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(
            android.Manifest.permission.RECORD_AUDIO, android.Manifest.permission.CAMERA)
        call = MeetingViewModel.shared
        adapters = call.callPresence.adapters
        call.callPresence.adapters = CallPresenceAdapters.none()
        call.state.roomId = "hold-room"
        call.state.connectionState = ConnectionState.joined
    }

    @After
    fun leaveTheCall() {
        call.state.connectionState = ConnectionState.disconnected
        call.deactivateCallPresence()
        call.callPresence.adapters = adapters
        call.state.roomId = ""
    }

    private fun system(kind: SystemCallCommandKind) {
        val result = call.callPresence.handle(kind, source = SystemCallSource.telecom,
            presenceSession = call.callPresence.snapshot.presenceSession)
        assertEquals(SystemCommandResult.dispatched, result)
    }

    private fun isOnHold() = WebRTCClient::class.java.getDeclaredField("isCallOnHold").apply { isAccessible = true }
        .getBoolean(call.webRTCClient)

    @Test
    fun anOpenMicrophoneIsOpenAgainAfterTheHold() {
        call.state.isMuted = false
        system(SystemCallCommandKind.hold)
        assertTrue(call.state.isMuted)
        assertTrue(isOnHold())
        shadowOf(Looper.getMainLooper()).idle()
        system(SystemCallCommandKind.resume)
        if (call.state.isMuted) shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(150))

        assertEquals(false, call.state.isMuted)
        assertEquals(false, isOnHold())
    }

    private fun muteIsOnItsWay(token: skip.foundation.UUID?) {
        MeetingViewModel::class.java.getDeclaredMethod("setMuteToggleToken", skip.foundation.UUID::class.java)
            .apply { isAccessible = true }.invoke(call, token)
    }

    private fun hostMutes() = GlobalScope.launch(Dispatchers.Main) {
        call.closeAdminEnforcedProducer(AdminMediaProducer(producerId = "own-voice", kind = "audio", type = "webcam"))
    }

    private fun resumeWhileTheMuteIsStillOnItsWay() {
        call.state.isMuted = false
        system(SystemCallCommandKind.hold)
        muteIsOnItsWay(skip.foundation.UUID())
        shadowOf(Looper.getMainLooper()).idle()
        system(SystemCallCommandKind.resume)
        assertTrue(call.state.isMuted)
    }

    @Test
    fun theMicrophoneOpensHoweverLongTheMuteTook() {
        resumeWhileTheMuteIsStillOnItsWay()
        shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(25))
        assertTrue(call.state.isMuted)
        muteIsOnItsWay(null)
        assertFalse(call.state.isMuted)
    }

    @Test
    fun aHostsMuteAfterTheHoldWins() {
        resumeWhileTheMuteIsStillOnItsWay()
        hostMutes()
        shadowOf(Looper.getMainLooper()).idle()
        muteIsOnItsWay(null)
        assertTrue(call.state.isMuted)
    }

    @Test
    fun theMuteLandingDuringTheHoldKeepsTheMicrophoneShut() {
        call.state.isMuted = false
        system(SystemCallCommandKind.hold)
        shadowOf(Looper.getMainLooper()).idle()
        muteIsOnItsWay(null)
        assertTrue(call.state.isMuted)
        system(SystemCallCommandKind.resume)
        assertFalse(call.state.isMuted)
    }

    @Test
    fun aMutedMicrophoneStaysMutedAfterTheHold() {
        call.state.isMuted = true
        system(SystemCallCommandKind.hold)
        shadowOf(Looper.getMainLooper()).idle()
        system(SystemCallCommandKind.resume)
        shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(1))

        assertTrue(call.state.isMuted)
    }

    @Test
    fun theOwnTileHasNoPictureOnHold() {
        val client = call.webRTCClient
        val camera = WebRTCClient::class.java.getDeclaredField("localVideoTrackWrapper").apply { isAccessible = true }
        val track = object : VideoTrack(1L) {
            override fun id(): String = "own-camera"
            override fun enabled(): Boolean = true
        }
        camera.set(client, VideoTrackWrapper(id = "own", userId = "me", isLocal = true, track = track))
        try {
            assertEquals("own-camera", client.localVideoStageKey())
            client.fenceLocalVideoForHold()
            assertEquals("", client.localVideoStageKey())
        } finally {
            camera.set(client, null)
        }
    }

    @Test
    fun onlyAWebViewThatWaitsForTheSoundKeepsAVideoGoing() {
        assertTrue(WebPageSound.playsDuringCalls("150.0.7871.20"))
        assertTrue(WebPageSound.playsDuringCalls("161.0.1.2"))
        assertTrue(WebPageSound.playsDuringCalls(null))
        assertFalse(WebPageSound.playsDuringCalls("134.0.6998.135"))
        assertFalse(WebPageSound.playsDuringCalls("custom"))
    }
}
