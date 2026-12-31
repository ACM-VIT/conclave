package conclave.module

import android.media.AudioRecord
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

object RecorderCalls {
    val threads = CopyOnWriteArrayList<Pair<String, Thread>>()
    @Volatile var starting = CountDownLatch(1)
    @Volatile var mayStart = CountDownLatch(0)
    @Volatile var released = CountDownLatch(1)

    fun note(call: String) {
        threads.add(call to Thread.currentThread())
    }

    fun reset(startIsSlow: Boolean) {
        threads.clear()
        starting = CountDownLatch(1)
        mayStart = CountDownLatch(if (startIsSlow) 1 else 0)
        released = CountDownLatch(1)
    }
}

@Implements(AudioRecord::class)
class RecordingAudioRecord {
    @Volatile private var recording = false

    @Implementation
    fun getState(): Int = AudioRecord.STATE_INITIALIZED

    @Implementation
    fun startRecording() {
        RecorderCalls.note("start")
        RecorderCalls.starting.countDown()
        RecorderCalls.mayStart.await(10, TimeUnit.SECONDS)
        recording = true
    }

    @Implementation
    fun getRecordingState(): Int =
        if (recording) AudioRecord.RECORDSTATE_RECORDING else AudioRecord.RECORDSTATE_STOPPED

    @Implementation
    fun read(audioData: ShortArray, offsetInShorts: Int, sizeInShorts: Int, readMode: Int): Int {
        Thread.sleep(5)
        return if (recording) sizeInShorts else AudioRecord.ERROR_INVALID_OPERATION
    }

    @Implementation
    fun stop() {
        RecorderCalls.note("stop")
        recording = false
    }

    @Implementation
    fun release() {
        RecorderCalls.note("release")
        RecorderCalls.released.countDown()
    }

    companion object {
        @JvmStatic
        @Implementation
        fun getMinBufferSize(sampleRateInHz: Int, channelConfig: Int, audioFormat: Int): Int = 3_840
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33], shadows = [RecordingAudioRecord::class])
class NativeMicTestAudioTests {
    private val test = NativeMicTestAudio()

    @Before
    fun allowTheMicrophone() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.RECORD_AUDIO)
    }

    @After
    fun finish() {
        RecorderCalls.mayStart.countDown()
        test.stop()
    }

    @Test
    fun stoppingWhileTheMicrophoneIsStillOpeningDoesNotWaitForIt() {
        RecorderCalls.reset(startIsSlow = true)
        test.record(noiseSuppression = true)
        assertTrue(RecorderCalls.starting.await(5, TimeUnit.SECONDS))

        val stopped = CountDownLatch(1)
        Thread { test.stop(); stopped.countDown() }.start()

        assertTrue("stop waited for the microphone to open", stopped.await(1, TimeUnit.SECONDS))
        assertEquals(MicTestAudioStatus.idle, test.status)
        RecorderCalls.mayStart.countDown()
        assertTrue("the microphone was not given back", RecorderCalls.released.await(5, TimeUnit.SECONDS))
    }

    @Test
    fun theMicrophoneIsClosedAwayFromTheThreadThatAsked() {
        RecorderCalls.reset(startIsSlow = false)
        test.record(noiseSuppression = true)
        assertTrue(RecorderCalls.starting.await(5, TimeUnit.SECONDS))
        Thread.sleep(50)

        test.stop()

        assertTrue("the microphone was not given back", RecorderCalls.released.await(5, TimeUnit.SECONDS))
        assertEquals(emptyList<String>(), RecorderCalls.threads.filter { it.second === Thread.currentThread() }.map { it.first })
    }
}
