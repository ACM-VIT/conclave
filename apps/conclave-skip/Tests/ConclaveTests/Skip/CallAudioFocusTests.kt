package conclave.module

import android.app.AppOpsManager
import android.content.Context
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.Process
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class CallAudioFocusTests {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val audio: AudioManager get() = context.getSystemService(AudioManager::class.java)
    private val appOps: AppOpsManager get() = context.getSystemService(AppOpsManager::class.java)
    private val presence = CallPresence()
    private lateinit var media: WebRTCClient

    private val interruption: AudioInterruptionKind get() = presence.snapshot.interruption

    @Before
    fun joinTheCall() {
        skip.foundation.ProcessInfo.launch(context)
        media = WebRTCClient()
        media.callAudioLane = CallAudioLane(Handler(Looper.getMainLooper()))
        presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.entering, isMuted = true))
        presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.inCall, isMuted = true))
        media.routeOwnerOverride = AudioRouteOwner().also { it.presence = presence }
        media.activateCallAudioSession()
        pass(seconds = 1)
        assertEquals(AudioInterruptionKind.none, interruption)
    }

    @After
    fun leaveTheCall() {
        WebRTCClient::class.java.getDeclaredMethod("releaseCallAudioMode").apply { isAccessible = true }.invoke(media)
    }

    private fun field(name: String) = WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }

    private fun pass(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    private fun focusChanges(change: Int) {
        shadowOf(audio).lastAudioFocusRequest.listener.onAudioFocusChange(change)
        pass(seconds = 0)
    }

    private fun turnMicrophoneOn() {
        appOps.startOp(AppOpsManager.OPSTR_RECORD_AUDIO, Process.myUid(), context.packageName, null, null)
        record(context.packageName)
        field("localAudioTargetEnabled").setBoolean(media, true)
        field("localAudioEnabled").setBoolean(media, true)
        media.activateCallAudioSession()
    }

    private fun record(vararg packages: String) {
        val recorders = packages.mapIndexed { index, name ->
            shadowOf(audio).createActiveRecordingConfiguration(index + 1, MediaRecorder.AudioSource.VOICE_COMMUNICATION, name)
        }
        shadowOf(audio).setActiveRecordingConfigurations(recorders, true)
    }

    @Test
    fun aVideoOfTheCallTakesTheFocusWithoutPausingTheCall() {
        focusChanges(AudioManager.AUDIOFOCUS_LOSS)
        pass(seconds = 5)

        assertEquals(AudioInterruptionKind.none, interruption)
    }

    @Test
    fun turningTheMicrophoneOnLeavesTheFocusWithTheVideo() {
        val claimed = shadowOf(audio).lastAudioFocusRequest
        focusChanges(AudioManager.AUDIOFOCUS_LOSS)

        turnMicrophoneOn()
        pass(seconds = 5)

        assertSame(claimed, shadowOf(audio).lastAudioFocusRequest)
        assertEquals(AudioInterruptionKind.none, interruption)
    }

    @Test
    fun aCallThatTakesTheFocusForAWhileKeepsItAndGivesItBack() {
        val claimed = shadowOf(audio).lastAudioFocusRequest
        focusChanges(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)
        assertEquals(AudioInterruptionKind.otherAudio, interruption)

        turnMicrophoneOn()
        pass(seconds = 5)
        assertSame(claimed, shadowOf(audio).lastAudioFocusRequest)
        assertEquals(AudioInterruptionKind.otherAudio, interruption)

        focusChanges(AudioManager.AUDIOFOCUS_GAIN)
        assertEquals(AudioInterruptionKind.none, interruption)
    }

    @Test
    fun aPhoneCallAfterAVideoPausesTheCallUntilItEnds() = phoneCallAfterAVideo()

    @Test
    @Config(sdk = [28])
    fun aPhoneCallAfterAVideoPausesTheCallUntilItEndsOnAndroid9() = phoneCallAfterAVideo()

    private fun phoneCallAfterAVideo() {
        focusChanges(AudioManager.AUDIOFOCUS_LOSS)

        for (mode in listOf(AudioManager.MODE_RINGTONE, AudioManager.MODE_IN_CALL)) {
            audio.mode = mode
            pass(seconds = 2)
            assertEquals(AudioInterruptionKind.otherAudio, interruption)
        }

        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        pass(seconds = 2)
        assertEquals(AudioInterruptionKind.none, interruption)
    }

    @Test
    fun anInternetCallInAnotherAppAfterAVideoPausesTheCallUntilItEnds() {
        focusChanges(AudioManager.AUDIOFOCUS_LOSS)

        record("other.call")
        pass(seconds = 2)
        assertEquals(AudioInterruptionKind.otherAudio, interruption)

        record()
        pass(seconds = 2)
        assertEquals(AudioInterruptionKind.none, interruption)
    }

    @Test
    fun theNextCallTakesTheFocusAgain() {
        val claimed = shadowOf(audio).lastAudioFocusRequest
        focusChanges(AudioManager.AUDIOFOCUS_LOSS)

        leaveTheCall()
        media.activateCallAudioSession()
        pass(seconds = 0)

        assertNotSame(claimed, shadowOf(audio).lastAudioFocusRequest)
        focusChanges(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)
        assertEquals(AudioInterruptionKind.otherAudio, interruption)
    }
}
