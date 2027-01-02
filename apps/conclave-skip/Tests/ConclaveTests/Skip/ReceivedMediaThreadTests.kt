package conclave.module

import android.os.Looper
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mediasoup.droid.Consumer
import org.mediasoup.droid.Device
import org.mediasoup.droid.RecvTransport
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.webrtc.FakeAudioPeerConnectionFactory
import org.webrtc.MediaStreamTrack
import org.webrtc.VideoSink
import org.webrtc.VideoTrack
import sun.misc.Unsafe

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class ReceivedMediaThreadTests {
    class Library {
        val calls = CopyOnWriteArrayList<Pair<String, Thread>>()
        val events = CopyOnWriteArrayList<String>()
        val sinkCalls = CopyOnWriteArrayList<String>()
        @Volatile var consuming = CountDownLatch(1)
        @Volatile var mayConsume = CountDownLatch(0)
        @Volatile var mayRead = CountDownLatch(0)
        @Volatile var framesDecoded = 0

        fun note(call: String) {
            calls.add(call to Thread.currentThread())
            events.add(call)
        }
    }

    open class QuietVideoTrack : VideoTrack(0L) {
        override fun id(): String = "remote-video"
        override fun enabled(): Boolean = true
        override fun setEnabled(enable: Boolean): Boolean = true
        override fun state(): MediaStreamTrack.State = MediaStreamTrack.State.LIVE
        override fun addSink(sink: VideoSink?) {}
        override fun removeSink(sink: VideoSink?) {}
        override fun dispose() {}
    }

    class LibraryVideoTrack : QuietVideoTrack() {
        lateinit var library: Library
        private fun noteSink(call: String) {
            val isFreed = library.events.any { it == "close consumer" || it == "close transport" }
            library.sinkCalls.add(if (isFreed) "$call on a freed track" else call)
        }
        override fun addSink(sink: VideoSink?) = noteSink("add")
        override fun removeSink(sink: VideoSink?) = noteSink("remove")
    }

    class LibraryConsumer : Consumer(0L) {
        lateinit var library: Library
        var remoteTrack: VideoTrack? = null
        override fun getId(): String = "consumer-1"
        override fun getProducerId(): String = "producer-1"
        override fun getKind(): String = "video"
        override fun getTrack(): MediaStreamTrack? = remoteTrack
        override fun isClosed(): Boolean = false
        override fun resume() = library.note("resume")
        override fun close() = library.note("close consumer")
        override fun getStats(): String {
            library.note("consumer stats")
            return "[{\"type\":\"inbound-rtp\",\"kind\":\"video\",\"framesDecoded\":${library.framesDecoded},\"bytesReceived\":1}]"
        }
    }

    class LibraryTransport : RecvTransport(0L) {
        lateinit var library: Library
        lateinit var consumer: LibraryConsumer
        override fun isClosed(): Boolean = false
        override fun getId(): String = "receive-1"
        override fun close() = library.note("close transport")
        override fun getStats(): String {
            library.note("transport stats")
            library.mayRead.await(10, TimeUnit.SECONDS)
            return "[{\"type\":\"inbound-rtp\",\"kind\":\"video\",\"packetsLost\":0,\"packetsReceived\":10}]"
        }
        override fun consume(
            listener: Consumer.Listener?,
            id: String?,
            producerId: String?,
            kind: String?,
            rtpParameters: String?,
        ): Consumer {
            library.note("consume")
            library.consuming.countDown()
            library.mayConsume.await(10, TimeUnit.SECONDS)
            return consumer
        }
    }

    class LoadedDevice : Device() {
        override fun getRtpCapabilities(): String = "{}"
        override fun dispose() {}
    }

    class RoomSocket : io.socket.client.Socket(null, "/", null) {
        lateinit var emitted: MutableList<String>
        override fun emit(event: String?, vararg args: Any?): io.socket.emitter.Emitter {
            emitted.add(event.orEmpty())
            val answer = if (event == "consume") {
                JSONObject().put("id", "consumer-1").put("producerId", "producer-1").put("kind", "video")
                    .put("rtpParameters", JSONObject())
            } else {
                JSONObject()
            }
            (args.lastOrNull() as? io.socket.client.Ack)?.call(answer)
            return this
        }
    }

    private val unsafe: Unsafe = Unsafe::class.java.getDeclaredField("theUnsafe").let {
        it.isAccessible = true
        it.get(null) as Unsafe
    }
    private val library = Library()
    private val emitted = CopyOnWriteArrayList<String>()
    private lateinit var media: WebRTCClient
    private lateinit var consumer: LibraryConsumer

    private fun <T> make(type: Class<T>): T = type.cast(unsafe.allocateInstance(type))!!

    private fun field(name: String) = WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }

    private fun pumpUntil(condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 5_000
        while (!condition() && System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(2)
        }
    }

    private fun <T> onMain(work: suspend () -> T): Deferred<Result<T>> =
        CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
            .async(start = CoroutineStart.UNDISPATCHED) { runCatching { work() } }

    private fun <T> finish(work: Deferred<Result<T>>): Result<T> {
        pumpUntil { work.isCompleted }
        assertTrue("the work never finished", work.isCompleted)
        return runBlocking { work.await() }
    }

    private fun watchTheCamera() = onMain {
        media.consumeProducer(producerId = "producer-1", producerUserId = "ana", producerKind = "video")
    }

    private fun mainThreadCalls(): List<String> =
        library.calls.filter { it.second === Looper.getMainLooper().thread }.map { it.first }

    @Before
    fun joinWithOneRemoteCamera() {
        useThisTestsContext()
        val wire = make(RoomSocket::class.java)
        wire.emitted = emitted
        val socket = make(SocketIOManager::class.java)
        SocketIOManager::class.java.getDeclaredField("socket").apply { isAccessible = true }.set(socket, wire)
        consumer = make(LibraryConsumer::class.java)
        consumer.library = library
        consumer.remoteTrack = make(LibraryVideoTrack::class.java).also { it.library = library }
        val transport = make(LibraryTransport::class.java)
        transport.library = library
        transport.consumer = consumer
        media = WebRTCClient()
        field("socketManager").set(media, socket)
        field("device").set(media, make(LoadedDevice::class.java))
        field("receiveTransport").set(media, transport)
        field("receiveTransportId").set(media, "receive-1")
        runCatching { field("receiveTransportLane").set(media, SendTransportLane("TestReceiveLane")) }
    }

    @Test
    fun receivingAVideoKeepsEveryLibraryCallAwayFromTheMainThread() {
        assertNull(finish(watchTheCamera()).exceptionOrNull())
        finish(onMain { media.checkVideoFreezes() })
        media.closeConsumer("producer-1", "ana")
        pumpUntil { library.events.contains("close consumer") }

        assertEquals(listOf("consume", "resume", "consumer stats", "close consumer"), library.events.toList())
        assertEquals("library calls on the main thread", emptyList<String>(), mainThreadCalls())
    }

    @Test
    fun joiningLoadsTheDeviceAwayFromTheMainThread() {
        val room = make(SocketIOManager::class.java)
        SocketIOManager::class.java.getDeclaredField("routerRtpCapabilitiesJson").apply { isAccessible = true }
            .set(room, "{\"codecs\":[],\"headerExtensions\":[]}")
        field("mediasoupInitialized").setBoolean(media, true)
        field("peerConnectionFactory").set(media, make(FakeAudioPeerConnectionFactory::class.java))
        field("receiveTransport").set(media, null)
        media.deviceLoader = { _ ->
            library.note("load device")
            make(LoadedDevice::class.java)
        }

        media.configure(room, make(RtpCapabilities::class.java), null)
        pumpUntil { media.isConfigured }

        assertTrue(media.isConfigured)
        assertEquals(listOf("load device"), library.events.toList())
        assertEquals("library calls on the main thread", emptyList<String>(), mainThreadCalls())
    }

    @Test
    fun readingTheConnectionKeepsEveryLibraryCallAwayFromTheMainThread() {
        assertNull(finish(onMain { media.sampleConnectionStatsCounters() }).exceptionOrNull())
        assertNull(finish(onMain { media.sampleConnectionQualitySample() }).exceptionOrNull())

        assertEquals(listOf("transport stats", "transport stats"), library.events.toList())
        assertEquals("library calls on the main thread", emptyList<String>(), mainThreadCalls())
    }

    @Test
    fun aReadingThatEndsAfterTheCallIsDropped() {
        library.mayRead = CountDownLatch(1)
        val reading = onMain { media.sampleConnectionStatsCounters() }
        pumpUntil { library.events.contains("transport stats") }
        val leaving = onMain { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
        library.mayRead.countDown()
        finish(leaving)

        assertNull(finish(reading).getOrThrow())
    }

    @Test
    fun aCameraThatStopsWhileItsVideoIsSetUpNeverShows() {
        library.mayConsume = CountDownLatch(1)
        Thread {
            library.consuming.await(5, TimeUnit.SECONDS)
            Thread.sleep(200)
            library.mayConsume.countDown()
        }.start()
        val watching = watchTheCamera()
        pumpUntil { library.consuming.count == 0L }
        media.closeConsumer("producer-1", "ana")

        assertTrue("a stopped camera was accepted", finish(watching).isFailure)
        pumpUntil { library.events.contains("close consumer") }
        assertTrue("the unused video was never closed", library.events.contains("close consumer"))
        assertNull(media.remoteVideoTrack("ana"))
        assertTrue("the server kept sending it", emitted.contains("closeConsumer"))
    }

    @Test
    fun aPauseThatArrivesWhileTheVideoIsSetUpIsKept() {
        library.mayConsume = CountDownLatch(1)
        val watching = watchTheCamera()
        pumpUntil { library.consuming.count == 0L }
        media.applyConsumerTelemetry(
            ConsumerTelemetryNotification(
                event = "producerPaused",
                consumerId = "consumer-1",
                producerId = "producer-1",
                kind = "video",
                paused = false,
                producerPaused = true,
                priority = 1,
            )
        )
        library.mayConsume.countDown()
        assertNull(finish(watching).exceptionOrNull())

        val info = (field("consumers").get(media) as Map<*, *>)["consumer-1"]!!
        val isPaused = info.javaClass.getDeclaredField("isProducerPaused").apply { isAccessible = true }
        assertEquals(true, isPaused.getBoolean(info))
    }

    private fun serverSays(event: String, paused: Boolean = false, producerPaused: Boolean = false) =
        media.applyConsumerTelemetry(
            ConsumerTelemetryNotification(
                event = event,
                consumerId = "consumer-1",
                producerId = "producer-1",
                kind = "video",
                paused = paused,
                producerPaused = producerPaused,
                priority = 1,
            )
        )

    @Test
    fun aPictureIsShownAsSoonAsItsPauseEnds() {
        assertNull(finish(watchTheCamera()).exceptionOrNull())
        val picture = media.remoteVideoTrack("ana")!!
        serverSays("preferences", paused = true)
        picture.isReceivingFrames = false

        serverSays("preferences", paused = true, producerPaused = true)
        serverSays("producerResumed", paused = true)
        assertFalse("shown while it is still paused", picture.isReceivingFrames)
        serverSays("preferences")
        assertTrue("covered until the next check", picture.isReceivingFrames)

        picture.isReceivingFrames = false
        serverSays("preferences")
        assertFalse("a stuck camera was never paused", picture.isReceivingFrames)
    }

    private fun receivePictures(wanted: Boolean) = finish(onMain {
        media.applyRemoteConsumerBandwidthPolicy(
            focusedUserIds = skip.lib.Set(listOf("ana")),
            visibleUserIds = skip.lib.Set(listOf("ana")),
            connectionQuality = ConnectionQuality.good,
            videoQuality = VideoQuality.standard,
            receiveVideo = wanted,
        )
    })

    @Test
    fun aPictureIsShownWhenTheAppsOwnPauseIsTheLastToEnd() {
        assertNull(finish(watchTheCamera()).exceptionOrNull())
        val picture = media.remoteVideoTrack("ana")!!
        assertNull(receivePictures(false).exceptionOrNull())
        picture.isReceivingFrames = false

        serverSays("preferences")
        assertFalse("the app still wants no pictures", picture.isReceivingFrames)
        assertNull(receivePictures(true).exceptionOrNull())
        assertTrue("covered until the next check", picture.isReceivingFrames)
    }

    @Test
    fun aPictureStillOnScreenWhenItsMediaClosesLeavesTheTrackBeforeTheLibraryFreesIt() {
        val closes: Map<String, () -> Unit> = mapOf(
            "close transport" to {
                finish(onMain { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) })
                Unit
            },
            "close consumer" to { media.closeConsumer("producer-1", "ana") },
        )
        for ((call, close) in closes) {
            library.events.clear()
            library.sinkCalls.clear()
            joinWithOneRemoteCamera()
            assertNull(finish(watchTheCamera()).exceptionOrNull())
            val track = media.remoteVideoTrack("ana")!!.rtcVideoTrack
            val stage = VideoSinkAttachment.attach(track, VideoSink { })
            val smallWindow = VideoSinkAttachment.attach(track, VideoSink { })

            close()
            pumpUntil { library.events.contains(call) }
            stage.detach()
            smallWindow.detach()
            VideoSinkAttachment.attach(track, VideoSink { }).detach()

            assertEquals(call, listOf("add", "add", "add", "remove", "remove", "remove"), library.sinkCalls.toList())
        }
    }

    @Test
    fun aTrackTheLibraryFreedByItselfIsNeverTouchedAgain() {
        assertNull(finish(watchTheCamera()).exceptionOrNull())
        val track = media.remoteVideoTrack("ana")!!.rtcVideoTrack
        val stage = VideoSinkAttachment.attach(track, VideoSink { })
        library.note("close transport")
        Thread { media.onTransportClose(consumer) }.apply { start() }.join()

        stage.detach()
        pumpUntil { media.remoteVideoTrack("ana") == null }
        VideoSinkAttachment.attach(track, VideoSink { }).detach()

        assertNull(media.remoteVideoTrack("ana"))
        assertEquals(listOf("add", "add"), library.sinkCalls.toList())
    }

    @Test
    fun leavingWhileAVideoIsSetUpNeitherWaitsNorShowsIt() {
        library.mayConsume = CountDownLatch(1)
        val watching = watchTheCamera()
        pumpUntil { library.consuming.count == 0L }

        val startedAt = System.nanoTime()
        finish(onMain { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) })
        val waitedMillis = (System.nanoTime() - startedAt) / 1_000_000
        assertEquals("the transport closed under a running consume", listOf("consume"), library.events.toList())
        library.mayConsume.countDown()

        assertTrue(finish(watching).isFailure)
        pumpUntil { library.events.contains("close transport") }
        assertEquals("close transport", library.events.last())
        assertNull(media.remoteVideoTrack("ana"))
        assertTrue("leaving waited $waitedMillis ms", waitedMillis < 3_000)
        assertEquals(emptyList<String>(), mainThreadCalls())
    }
}
