package conclave.module

import android.os.Handler
import android.os.Looper
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mediasoup.droid.Producer
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.webrtc.FakeAudioPeerConnectionFactory
import sun.misc.Unsafe

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class MicrophoneErrorRecoveryTests {
    private val unsafe: Unsafe = Unsafe::class.java.getDeclaredField("theUnsafe").let {
        it.isAccessible = true
        it.get(null) as Unsafe
    }
    private val lane = SendTransportLane("TestMicErrorLane")
    private val published = CopyOnWriteArrayList<String>()
    private lateinit var media: WebRTCClient
    @Volatile private var recordingFails = false

    private fun field(name: String) = WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }

    private fun microphone(id: String): Producer =
        (unsafe.allocateInstance(MicrophoneReplacementRecoveryTests.FakeProducer::class.java)
            as MicrophoneReplacementRecoveryTests.FakeProducer).also { it.fakeId = id }

    private fun track() = (unsafe.allocateInstance(MicrophoneReplacementRecoveryTests.FakeTrack::class.java)
        as MicrophoneReplacementRecoveryTests.FakeTrack).also { it.live = true }

    private fun recordingError() {
        WebRTCClient::class.java
            .getDeclaredMethod("recoverCallAudioAfterAdmError", String::class.java, Boolean::class.javaPrimitiveType)
            .apply { isAccessible = true }
            .invoke(media, "record start error", true)
    }

    private fun pass(seconds: Int) = repeat(seconds * 10) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        val deadline = System.currentTimeMillis() + 5_000
        while (!lane.isIdle && System.currentTimeMillis() < deadline) Thread.sleep(1)
    }

    private fun confirmTheMicrophoneIsOn() {
        CoroutineScope(Dispatchers.Main).launch {
            if (media.isLocalAudioPublishingHealthy) media.activateCallAudioSession()
            else runCatching { media.setAudioEnabled(true) }
        }
    }

    @Before
    fun joinUnmuted() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.RECORD_AUDIO)
        media = WebRTCClient()
        media.callAudioLane = CallAudioLane(Handler(Looper.getMainLooper()))
        media.routeOwnerOverride = AudioRouteOwner()
        media.onCallAudioRouteChanged = { confirmTheMicrophoneIsOn() }
        val transport = unsafe.allocateInstance(MicrophoneReplacementRecoveryTests.ProducingSendTransport::class.java)
            as MicrophoneReplacementRecoveryTests.ProducingSendTransport
        transport.codecOptions = published
        transport.firstAck = CountDownLatch(0)
        transport.makeProducer = { index ->
            if (recordingFails) recordingError()
            microphone("mic-${index + 1}")
        }
        val factory = unsafe.allocateInstance(FakeAudioPeerConnectionFactory::class.java) as FakeAudioPeerConnectionFactory
        factory.makeTrack = { track() }
        field("sendTransport").set(media, transport)
        field("sendTransportLane").set(media, lane)
        field("peerConnectionFactory").set(media, factory)
        field("socketManager").set(media, unsafe.allocateInstance(SocketIOManager::class.java))
        field("audioProducer").set(media, microphone("mic-1"))
        field("localAudioTrack").set(media, track())
        field("localAudioTargetEnabled").setBoolean(media, true)
        field("localAudioEnabled").setBoolean(media, true)
        media.activateCallAudioSession()
        pass(seconds = 6)
        published.clear()
    }

    @After
    fun leave() {
        WebRTCClient::class.java.getDeclaredMethod("releaseCallAudioMode").apply { isAccessible = true }.invoke(media)
    }

    @Test
    fun aMicrophoneThatNeverStartsIsNotPublishedOverAndOver() {
        recordingFails = true
        recordingError()
        pass(seconds = 60)
        val minute = published.size
        pass(seconds = 60)

        assertTrue("published $minute times in the first minute", minute in 1..5)
        assertTrue("published ${published.size - minute} times in the second minute", published.size - minute <= 1)
    }

    @Test
    fun oneFailedStartIsRepairedOnce() {
        recordingError()
        pass(seconds = 60)

        assertEquals(1, published.size)
        assertEquals("mic-2", (field("audioProducer").get(media) as Producer).id)
    }
}
