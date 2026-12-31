package conclave.module

import android.content.Context
import android.media.projection.MediaProjection
import android.os.Looper
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mediasoup.droid.Consumer
import org.mediasoup.droid.Producer
import org.mediasoup.droid.SendTransport
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraEnumerationAndroid.CaptureFormat
import org.webrtc.CameraVideoCapturer
import org.webrtc.CapturerObserver
import org.webrtc.FakeAudioPeerConnectionFactory
import org.webrtc.MediaStreamTrack
import org.webrtc.RtpParameters
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoFrame
import org.webrtc.VideoSink
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import sun.misc.Unsafe

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class LocalVideoTeardownTests {
    private val unsafe: Unsafe = Unsafe::class.java.getDeclaredField("theUnsafe").let {
        it.isAccessible = true
        it.get(null) as Unsafe
    }

    class FakeProducer : Producer(0L) {
        var fakeId: String? = null
        @Volatile var closed = false
        override fun getId(): String = fakeId ?: ""
        override fun isClosed(): Boolean = closed
        override fun close() { closed = true }
        override fun pause() {}
        override fun resume() {}
    }

    class CountingVideoTrack : VideoTrack(0L) {
        @Volatile var disposals = 0
        @Volatile var disposedOn: Thread? = null
        @Volatile var live = true
        override fun id(): String = "video"
        override fun enabled(): Boolean = live
        override fun setEnabled(enable: Boolean): Boolean { live = enable; return true }
        override fun state(): MediaStreamTrack.State = MediaStreamTrack.State.LIVE
        override fun addSink(sink: VideoSink?) {}
        override fun removeSink(sink: VideoSink?) {}
        override fun dispose() {
            disposals += 1
            disposedOn = Thread.currentThread()
        }
    }

    class SinkCountingVideoTrack : VideoTrack(0L) {
        val added: MutableList<VideoSink?> = CopyOnWriteArrayList()
        override fun addSink(sink: VideoSink?) { added.add(sink) }
        override fun removeSink(sink: VideoSink?) {}
    }

    class FakeConsumer : Consumer(0L) {
        var fakeTrack: VideoTrack? = null
        @Volatile var closed = false
        override fun getId(): String = "c1"
        override fun getProducerId(): String = "p1"
        override fun getKind(): String = "video"
        override fun getTrack(): MediaStreamTrack? = fakeTrack
        override fun isClosed(): Boolean = closed
        override fun close() { closed = true }
        override fun pause() {}
        override fun resume() {}
    }

    class RecordingObserver : CapturerObserver {
        @Volatile var frames = 0
        override fun onCapturerStarted(success: Boolean) {}
        override fun onCapturerStopped() {}
        override fun onFrameCaptured(frame: VideoFrame?) { frames += 1 }
    }

    class CountingVideoSource : VideoSource(0L) {
        @Volatile var disposals = 0
        @Volatile var disposedOn: Thread? = null
        @Volatile var observer: RecordingObserver? = null
        override fun getCapturerObserver(): CapturerObserver? = observer
        override fun dispose() {
            disposals += 1
            disposedOn = Thread.currentThread()
        }
    }

    class FakeCameraHardware {
        private val holders = java.util.concurrent.ConcurrentHashMap<String, String>()
        val doubleOpens: MutableList<String> = CopyOnWriteArrayList()
        fun open(id: String, who: String) {
            val holder = holders.putIfAbsent(id, who)
            if (holder != null && holder != who) doubleOpens.add("$who opened camera $id while $holder held it")
        }
        fun close(id: String, who: String) {
            holders.remove(id, who)
        }
        fun isAvailable(id: String): Boolean = !holders.containsKey(id)
        fun isIdle(): Boolean = holders.isEmpty()
        fun takenFrom(holder: String, id: String, by: String) {
            holders.remove(id, holder)
            holders[id] = by
        }
    }

    @Implements(Camera2Enumerator::class, isInAndroidSdk = false)
    class CameraFormatsShadow {
        @Implementation fun getDeviceNames(): Array<String> =
            if (anotherRearCameraIsListedFirst) arrayOf("1", "2", "0") else arrayOf("1", "0")
        @Implementation fun isFrontFacing(name: String): Boolean = name == "1"
        @Implementation fun isBackFacing(name: String): Boolean = name == "0" || name == "2"
        @Implementation fun getSupportedFormats(name: String): List<CaptureFormat> = when (name) {
            "1" -> listOf(CaptureFormat(1_280, 720, 15_000, 30_000))
            "0" -> listOf(backFormat)
            "2" -> listOf(CaptureFormat(640, 480, 15_000, 24_000))
            else -> emptyList()
        }

        companion object {
            var backFormat = CaptureFormat(1_920, 1_080, 15_000, 60_000)
            var anotherRearCameraIsListedFirst = false

            @JvmStatic
            @Implementation fun isSupported(context: Context): Boolean = true
        }
    }

    class FakeCapturer(
        private val stopRelease: CountDownLatch? = null,
        private val name: String = "",
        private val events: MutableList<String>? = null,
        private val stopWaitSeconds: Long = 3,
        private val hardware: FakeCameraHardware? = null,
        val cameraId: String = "1",
    ) : CameraVideoCapturer {
        @Volatile var reportsTarget = false
        @Volatile private var front = cameraId == "1"
        @Volatile var stops = 0
        @Volatile var starts = 0
        var startedSize: Pair<Int, Int>? = null
        @Volatile var formatChanges = 0
        @Volatile var disposals = 0
        @Volatile var observer: CapturerObserver? = null
        @Volatile var holdSwitches = false
        @Volatile var heldSwitch: CameraVideoCapturer.CameraSwitchHandler? = null
        var switchError: String? = null
        val switchTargets = CopyOnWriteArrayList<String>()
        fun holdHardware() {
            hardware?.open(cameraId, name)
        }
        override fun initialize(helper: SurfaceTextureHelper?, context: Context?, observer: CapturerObserver?) {
            this.observer = observer
        }
        override fun startCapture(width: Int, height: Int, framerate: Int) {
            starts += 1
            startedSize = width to height
            hardware?.open(cameraId, name)
            events?.add("$name started")
        }
        override fun stopCapture() {
            stops += 1
            stopRelease?.await(stopWaitSeconds, TimeUnit.SECONDS)
            hardware?.close(cameraId, name)
            events?.add("$name stopped")
        }
        override fun changeCaptureFormat(width: Int, height: Int, framerate: Int) {
            formatChanges += 1
        }
        override fun dispose() { disposals += 1 }
        override fun isScreencast(): Boolean = false
        override fun switchCamera(handler: CameraVideoCapturer.CameraSwitchHandler?) {
            finishSwitch(handler, !front)
        }
        override fun switchCamera(handler: CameraVideoCapturer.CameraSwitchHandler?, cameraName: String?) {
            switchTargets.add(requireNotNull(cameraName))
            finishSwitch(handler, cameraName == "1")
        }
        private fun finishSwitch(handler: CameraVideoCapturer.CameraSwitchHandler?, targetFront: Boolean) {
            events?.add("$name switched")
            if (holdSwitches) {
                heldSwitch = handler
                return
            }
            val error = switchError
            if (error == null) {
                if (reportsTarget) front = targetFront
                handler?.onCameraSwitchDone(if (reportsTarget) front else true)
            } else {
                handler?.onCameraSwitchError(error)
            }
        }
    }

    class LiveSendTransport : SendTransport(0L) {
        @Volatile var produced = 0
        override fun isClosed(): Boolean = false
        override fun getId(): String = "send-1"
        override fun close() {}
        override fun produce(
            listener: Producer.Listener?,
            track: MediaStreamTrack?,
            encodings: MutableList<RtpParameters.Encoding>?,
            codecOptions: String?,
            codec: String?,
            appData: String?,
        ): Producer {
            produced += 1
            return (Unsafe::class.java.getDeclaredField("theUnsafe").let {
                it.isAccessible = true
                it.get(null) as Unsafe
            }.allocateInstance(FakeProducer::class.java) as FakeProducer).also { it.fakeId = "produced-$produced" }
        }
    }

    class HeldSendTransport : SendTransport(0L) {
        @Volatile var release: CountDownLatch? = null
        @Volatile var waiting = false
        override fun isClosed(): Boolean = false
        override fun getId(): String = "send-1"
        override fun close() {}
        override fun produce(
            listener: Producer.Listener?,
            track: MediaStreamTrack?,
            encodings: MutableList<RtpParameters.Encoding>?,
            codecOptions: String?,
            codec: String?,
            appData: String?,
        ): Producer {
            waiting = true
            release?.await(10, TimeUnit.SECONDS)
            return (Unsafe::class.java.getDeclaredField("theUnsafe").let {
                it.isAccessible = true
                it.get(null) as Unsafe
            }.allocateInstance(FakeProducer::class.java) as FakeProducer).also { it.fakeId = "held-produced" }
        }
    }

    private class Capture(val capturer: FakeCapturer, val source: CountingVideoSource, val track: CountingVideoTrack)

    private fun field(name: String) = WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }

    private fun WebRTCClient.cameraLimits() = cameraCaptureCapability().let { it.maxHeight to it.maxFrameRate }

    private fun pumpMainLooperUntil(condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 5_000
        while (!condition() && System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    private fun settle() {
        val until = System.currentTimeMillis() + 400
        pumpMainLooperUntil { System.currentTimeMillis() > until }
    }

    private fun advanceMain(millis: Long) {
        repeat((millis / 100).toInt()) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)) }
    }

    private fun advanceMainUntil(condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 10_000
        while (!condition() && System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            Thread.sleep(2)
        }
    }

    private fun advanceMainAtMost(millis: Long, condition: () -> Boolean) {
        var advanced = 0L
        while (!condition() && advanced < millis) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            advanced += 100
            Thread.sleep(20)
        }
    }

    private fun waitUntil(condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 5_000
        while (!condition() && System.currentTimeMillis() < deadline) Thread.sleep(5)
    }

    private val hardware = FakeCameraHardware()

    private suspend fun awaitFakeCamera(name: String, timeoutMillis: Long): Boolean =
        withTimeoutOrNull(timeoutMillis) {
            while (!hardware.isAvailable(name)) delay(20)
            true
        } ?: false

    @After
    fun noCameraWasOpenedTwice() {
        assertEquals("a camera was opened while another capture still held it", emptyList<String>(), hardware.doubleOpens.toList())
        LocalPreviewController.shared.resetCallCamera()
        shadowOf(Looper.getMainLooper()).idle()
    }

    private val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())

    private fun grantShareConsent() {
        ScreenCaptureManager.startServiceForTesting = { _, _ -> }
        ScreenCaptureManager.grantForTesting()
    }

    private suspend fun WebRTCClient.startScreenSharing() = startScreenSharing(ScreenCaptureManager.currentGrantForTesting())

    @After
    fun resetShareConsent() {
        ScreenCaptureManager.clearConsentForTesting()
        ScreenCaptureManager.startServiceForTesting = null
    }

    private fun joinedCall(): Pair<WebRTCClient, SendTransportLane> {
        skip.foundation.ProcessInfo.launch(org.robolectric.RuntimeEnvironment.getApplication())
        val media = unsafe.allocateInstance(WebRTCClient::class.java) as WebRTCClient
        useQuietCallAudio(media)
        useUnansweredTransports(media)
        for (f in WebRTCClient::class.java.declaredFields) {
            if (java.lang.reflect.Modifier.isStatic(f.modifiers)) continue
            f.isAccessible = true
            if (f.get(media) != null) continue
            when (f.type) {
                java.util.Map::class.java -> f.set(media, mutableMapOf<Any, Any>())
                java.util.Set::class.java -> f.set(media, mutableSetOf<Any>())
            }
        }
        val lane = SendTransportLane("TeardownLane")
        field("sendProducerLanes").set(media, java.util.IdentityHashMap<Producer, SendTransportLane>())
        field("sendTransportLane").set(media, lane)
        field("webcamReceiverCapacityProofCache").set(media, WebcamReceiverCapacityProofCache())
        field("audioStartGate").set(media, SingleFlightGate())
        field("videoStartGate").set(media, SingleFlightGate())
        field("remoteVideoTracks").set(media, skip.lib.dictionaryOf<String, VideoTrackWrapper>())
        field("retiredTransports").set(media, RetiredTransportReaper<Any>(idleDelayMs = 45_000L, isIdle = { false }, dispose = {}))
        field("mainHandler").set(media, android.os.Handler(Looper.getMainLooper()))
        field("cameraReturnScope").set(media, CoroutineScope(Dispatchers.Main.immediate + SupervisorJob()))
        field("personCameBack").set(media, CompletableDeferred<Unit>())
        field("intentionalLocalVideoProducerCloseIds").set(media, mutableSetOf<String>())
        field("intentionalLocalScreenProducerCloseIds").set(media, mutableSetOf<String>())
        field("intentionalLocalAudioProducerCloseIds").set(media, mutableSetOf<String>())
        field("webcamTopologyTransitionState").set(media, WebcamTopologyTransitionState.initial())
        field("activeCameraFacing").set(media, LocalCameraFacing.front)
        field("currentVideoQuality").set(media, VideoQuality.standard)
        field("currentLocalBandwidthQuality").set(media, ConnectionQuality.good)
        field("webcamProducerTopology").set(media, WebcamProducerTopology.other)
        field("configuredCameraContentHint").set(media, "motion")
        field("configuredCameraDegradationPreference").set(media, "maintain-framerate")
        field("configuredScreenContentHint").set(media, "detail")
        field("configuredScreenDegradationPreference").set(media, "maintain-resolution")
        for ((name, value) in listOf(
            "configuredCameraWidth" to 1_280, "configuredCameraHeight" to 720, "configuredCameraFrameRate" to 30,
            "configuredCameraMaxBitrateBps" to 1_650_000, "configuredScreenMaxWidth" to 1_920,
            "configuredScreenMaxHeight" to 1_080, "configuredScreenFrameRate" to 15, "configuredScreenMaxBitrateBps" to 2_500_000,
        )) {
            field(name).setInt(media, value)
        }
        val catalog = CameraFacingCatalog(
            probe = { CameraFacingNames(front = "1", back = "0") },
            background = { it.run() },
            postToMain = { it.run() },
        )
        field("cameraFacings\$delegate").set(media, lazyOf(catalog))
        return media to lane
    }

    private fun countingSource(): CountingVideoSource =
        (unsafe.allocateInstance(CountingVideoSource::class.java) as CountingVideoSource).also { it.observer = RecordingObserver() }

    private fun capture(capturer: FakeCapturer) = Capture(
        capturer,
        countingSource(),
        unsafe.allocateInstance(CountingVideoTrack::class.java) as CountingVideoTrack,
    )

    @Suppress("UNCHECKED_CAST")
    private fun producerOn(media: WebRTCClient, lane: SendTransportLane, id: String): FakeProducer {
        val producer = (unsafe.allocateInstance(FakeProducer::class.java) as FakeProducer).also { it.fakeId = id }
        (field("sendProducerLanes").get(media) as java.util.IdentityHashMap<Producer, SendTransportLane>)[producer] = lane
        return producer
    }

    private fun installCamera(media: WebRTCClient, lane: SendTransportLane, capturer: FakeCapturer = FakeCapturer()): Capture {
        val camera = capture(capturer)
        capturer.holdHardware()
        field("videoCapturer").set(media, camera.capturer)
        field("cameraCapture").set(media, CaptureSession().also { it.capturer = camera.capturer; it.published = true })
        field("videoSource").set(media, camera.source)
        field("localVideoTrack").set(media, camera.track)
        field("videoProducer").set(media, producerOn(media, lane, "camera"))
        field("localVideoEnabled").setBoolean(media, true)
        field("isWebcamCaptureActive").setBoolean(media, true)
        return camera
    }

    private fun installShare(media: WebRTCClient, lane: SendTransportLane, capturer: FakeCapturer = FakeCapturer()): Capture {
        val share = capture(capturer)
        field("screenCapturer").set(media, share.capturer)
        field("screenCapture").set(media, CaptureSession().also { it.capturer = share.capturer; it.published = true })
        field("screenVideoSource").set(media, share.source)
        field("screenVideoTrack").set(media, share.track)
        field("screenProducer").set(media, producerOn(media, lane, "screen"))
        return share
    }

    private class Devices(val cameras: MutableList<FakeCapturer>, val sources: MutableList<CountingVideoSource>)

    private fun readyToStart(media: WebRTCClient, events: MutableList<String>, nextName: String = "next camera"): Devices {
        val app = org.robolectric.RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(android.Manifest.permission.CAMERA)
        val devices = Devices(CopyOnWriteArrayList(), CopyOnWriteArrayList())
        field("sendTransport").set(media, unsafe.allocateInstance(LiveSendTransport::class.java))
        field("sendTransportId").set(media, "send-1")
        val factory = unsafe.allocateInstance(FakeAudioPeerConnectionFactory::class.java) as FakeAudioPeerConnectionFactory
        factory.makeVideoSource = { countingSource().also { devices.sources.add(it) } }
        factory.makeVideoTrack = { unsafe.allocateInstance(CountingVideoTrack::class.java) as CountingVideoTrack }
        field("peerConnectionFactory").set(media, factory)
        media.createTextureHelper = { _ -> unsafe.allocateInstance(SurfaceTextureHelper::class.java) as SurfaceTextureHelper }
        media.openCameraCapturer = { _, name, _ ->
            FakeCapturer(null, nextName, events, hardware = hardware, cameraId = name).also { devices.cameras.add(it) }
        }
        media.awaitCameraAvailable = { name, timeoutMillis -> awaitFakeCamera(name, timeoutMillis) }
        media.awaitCamerasFree = {
            while (!hardware.isIdle()) delay(20)
            true
        }
        media.openScreenCapturer = { _, _ -> FakeCapturer(null, "next share", events) }
        return devices
    }

    class FakeBuffer : VideoFrame.Buffer {
        override fun getWidth(): Int = 2
        override fun getHeight(): Int = 2
        override fun toI420(): VideoFrame.I420Buffer? = null
        override fun retain() {}
        override fun release() {}
        override fun cropAndScale(
            cropX: Int, cropY: Int, cropWidth: Int, cropHeight: Int, scaleWidth: Int, scaleHeight: Int,
        ): VideoFrame.Buffer = this
    }

    private fun frame(): VideoFrame = VideoFrame(FakeBuffer(), 0, 0L)

    @Test
    fun hangingUpNeverWaitsOnTheCaptureThreads() {
        val (media, lane) = joinedCall()
        val release = CountDownLatch(1)
        val camera = installCamera(media, lane, FakeCapturer(release))
        val share = installShare(media, lane, FakeCapturer(release))

        val startedAt = System.nanoTime()
        runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
        val elapsedMs = (System.nanoTime() - startedAt) / 1_000_000
        release.countDown()

        assertTrue("hang-up waited $elapsedMs ms on the capture threads", elapsedMs < 1_000)
        pumpMainLooperUntil { camera.capturer.disposals == 1 && share.capturer.disposals == 1 }
        assertEquals(1, camera.capturer.disposals)
        assertEquals(1, share.capturer.disposals)
        assertTrue(camera.capturer.stops >= 1)
        assertTrue(share.capturer.stops >= 1)
    }

    @Test
    fun everyLocalVideoTrackAndSourceIsDisposedExactlyOnceOnTheMainThread() {
        val (media, firstLane) = joinedCall()
        val main = Looper.getMainLooper().thread
        val firstCamera = installCamera(media, firstLane)
        val share = installShare(media, firstLane)

        runBlocking { media.stopScreenSharing() }
        settle()
        assertEquals("stop share", 1, share.track.disposals)
        assertEquals("stop share", 1, share.source.disposals)
        assertEquals(0, firstCamera.track.disposals)

        val flip = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
        pumpMainLooperUntil { flip.isCompleted }
        settle()
        assertEquals("camera switch keeps the track", 0, firstCamera.track.disposals)

        runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
        settle()
        assertEquals("leave", 1, firstCamera.track.disposals)
        assertEquals("leave", 1, firstCamera.source.disposals)

        val secondLane = SendTransportLane("TeardownRejoinedLane")
        field("sendTransportLane").set(media, secondLane)
        val secondCamera = installCamera(media, secondLane)
        val secondShare = installShare(media, secondLane)
        runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }
        settle()
        assertEquals("server camera-off", 1, secondCamera.track.disposals)
        assertEquals("server camera-off", 1, secondCamera.source.disposals)

        runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
        settle()
        for (dropped in listOf(firstCamera, share, secondCamera, secondShare)) {
            assertEquals(1, dropped.track.disposals)
            assertEquals(1, dropped.source.disposals)
            assertEquals(1, dropped.capturer.disposals)
            assertSame(main, dropped.track.disposedOn)
            assertSame(main, dropped.source.disposedOn)
            assertTrue("a dropped track was disposed outside the ledger", VideoTrackLedger.isDisposed(dropped.track))
        }
    }

    @Test
    fun aCameraStartOpensItsCameraOnlyAfterThePreviousCameraStopped() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val stopping = CountDownLatch(1)
        installCamera(media, lane, FakeCapturer(stopping, "previous camera", events, hardware = hardware))
        runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }

        val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
        advanceMain(1_000)
        assertFalse("the next camera opened while the previous camera was still stopping", events.contains("next camera started"))

        stopping.countDown()
        pumpMainLooperUntil { start.isCompleted }
        assertEquals(listOf("previous camera stopped", "next camera started"), events.toList())
    }

    @Test
    fun aCameraSwitchRunsOnlyAfterThePreviousCameraStopped() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val stopping = CountDownLatch(1)
        installCamera(media, lane, FakeCapturer(stopping, "previous camera", events))
        runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }
        installCamera(media, lane, FakeCapturer(null, "current camera", events))

        val switch = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
        advanceMain(500)
        assertFalse("the camera switch ran while the previous camera was still stopping", events.contains("current camera switched"))

        stopping.countDown()
        pumpMainLooperUntil { switch.isCompleted }
        assertEquals(listOf("previous camera stopped", "current camera switched"), events.toList())
    }

    @Test
    fun aScreenShareStartOpensItsCaptureOnlyAfterThePreviousShareStopped() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        grantShareConsent()
        val stopping = CountDownLatch(1)
        installShare(media, lane, FakeCapturer(stopping, "previous share", events))
        runBlocking { media.stopScreenSharing() }

        val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
        advanceMain(500)
        assertFalse("the next share opened while the previous share was still stopping", events.contains("next share started"))

        stopping.countDown()
        pumpMainLooperUntil { start.isCompleted }
        assertEquals(listOf("previous share stopped", "next share started"), events.toList())
    }

    @Test
    fun aStartAfterAStuckTeardownOpensTheCameraOnlyOnceItIsReleased() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        val stuck = CopyOnWriteArrayList<String>()
        media.onTeardownStuck = { stuck.add(it) }
        val stopping = CountDownLatch(1)
        try {
            installCamera(media, lane, FakeCapturer(stopping, "slow camera", events, stopWaitSeconds = 30, hardware = hardware))
            runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }

            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMain(CaptureTeardown.DEADLINE_MILLIS + 1_000)
            advanceMainAtMost(2_000) { devices.cameras.isNotEmpty() }
            assertEquals(listOf("camera"), stuck.toList())
            assertEquals("a camera was opened past the teardown deadline while the slow camera still held it", 0, devices.cameras.size)
            assertFalse(start.isCompleted)

            stopping.countDown()
            waitUntil { hardware.isAvailable("1") }
            advanceMainUntil { start.isCompleted }
            assertTrue(runBlocking { start.await() }.isSuccess)
            assertEquals(listOf("slow camera stopped", "next camera started"), events.toList())
        } finally {
            stopping.countDown()
        }
    }

    @Test
    fun aCameraTheSystemCannotReportOpensOnceItsStuckTeardownFinishes() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        media.awaitCameraAvailable = { _, timeoutMillis ->
            delay(timeoutMillis)
            false
        }
        val stopping = CountDownLatch(1)
        try {
            installCamera(media, lane, FakeCapturer(stopping, "slow camera", events, stopWaitSeconds = 30, hardware = hardware))
            runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }

            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMain(CaptureTeardown.DEADLINE_MILLIS + 1_000)
            stopping.countDown()
            waitUntil { events.contains("slow camera stopped") }
            advanceMainAtMost(1_000) { start.isCompleted }
            assertTrue("the start waited out the availability wait after its teardown finished", start.isCompleted)
            assertTrue(runBlocking { start.await() }.isSuccess)
            assertEquals(1, devices.cameras.size)
            assertEquals(listOf("slow camera stopped", "next camera started"), events.toList())
        } finally {
            stopping.countDown()
        }
    }

    @Test
    fun aCameraThatStaysHeldFailsTheStartVisiblyAndOpensNothing() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        val stuck = CopyOnWriteArrayList<String>()
        media.onTeardownStuck = { stuck.add(it) }
        val never = CountDownLatch(1)
        try {
            installCamera(media, lane, FakeCapturer(never, "stuck camera", events, stopWaitSeconds = 60, hardware = hardware))
            runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }

            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMainUntil { start.isCompleted }
            val failure = runBlocking { start.await() }.exceptionOrNull()
            assertNotNull("the start opened a camera a stuck teardown still held", failure)
            assertTrue(failure!!.message ?: "", (failure.message ?: "").contains("device busy"))
            assertEquals("a start behind a stuck teardown opened a capture that would need another teardown", 0, devices.cameras.size)
            assertEquals(listOf("camera"), stuck.toList())
            settle()
            assertEquals(PreviewInterruption.inUseByAnotherClient, LocalPreviewController.shared.callCameraInterruption)
        } finally {
            never.countDown()
        }

        waitUntil { events.contains("stuck camera stopped") && hardware.isAvailable("1") }
        val retry = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
        advanceMainUntil { retry.isCompleted }
        assertTrue(runBlocking { retry.await() }.isSuccess)
        assertEquals(listOf("stuck camera stopped", "next camera started"), events.toList())
    }

    @Test
    fun aStuckShareTeardownFailsTheNextShareInsteadOfOpeningAnother() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val stuck = CopyOnWriteArrayList<String>()
        media.onTeardownStuck = { stuck.add(it) }
        val opened = CopyOnWriteArrayList<FakeCapturer>()
        media.openScreenCapturer = { _, _ -> FakeCapturer(null, "next share", events).also { opened.add(it) } }
        val never = CountDownLatch(1)
        try {
            installShare(media, lane, FakeCapturer(never, "stuck share", events, stopWaitSeconds = 60))
            runBlocking { media.stopScreenSharing() }
            grantShareConsent()

            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
            advanceMainUntil { start.isCompleted }
            assertNotNull("a share opened its capture behind a stuck share teardown", runBlocking { start.await() }.exceptionOrNull())
            assertEquals(0, opened.size)
            assertEquals(listOf("screen"), stuck.toList())
        } finally {
            never.countDown()
        }

        waitUntil { events.contains("stuck share stopped") }
        grantShareConsent()
        val retry = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
        advanceMainUntil { retry.isCompleted }
        assertTrue(runBlocking { retry.await() }.isSuccess)
        assertEquals(1, opened.size)
    }

    @Test
    fun aStalledTextureHelperNeverFreezesTheMainThreadAndOpensNoCamera() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        val egl = CountDownLatch(1)
        val stalledHelper = unsafe.allocateInstance(SurfaceTextureHelper::class.java) as SurfaceTextureHelper
        val creations = java.util.concurrent.atomic.AtomicInteger(0)
        media.createTextureHelper = { _ ->
            creations.incrementAndGet()
            egl.await(2, TimeUnit.SECONDS)
            stalledHelper
        }
        try {
            val startedAt = System.nanoTime()
            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMainUntil { start.isCompleted }
            val heldMs = (System.nanoTime() - startedAt) / 1_000_000
            assertTrue("the camera start held the main thread $heldMs ms on a stalled texture helper", heldMs < 1_500)
            assertNotNull(runBlocking { start.await() }.exceptionOrNull())
            assertEquals("a camera was opened without a texture helper to capture into", 0, devices.cameras.size)

            val second = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMainUntil { second.isCompleted }
            assertNotNull(runBlocking { second.await() }.exceptionOrNull())
            assertEquals("a second start stacked another helper creation behind the stalled one", 1, creations.get())
        } finally {
            egl.countDown()
        }
        val running = CaptureTeardown::class.java.getDeclaredField("helperCreationRunning").apply { isAccessible = true }
            .get(CaptureTeardown.camera) as java.util.concurrent.atomic.AtomicBoolean
        waitUntil { !running.get() }
    }

    @Test
    fun aCameraFlipThatFinishesAfterARejoinLeavesTheRejoinedCameraAlone() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val cameras = CopyOnWriteArrayList<FakeCapturer>()
        fun ready() {
            readyToStart(media, events)
            media.openCameraCapturer = { _, name, _ ->
                FakeCapturer(null, "camera ${cameras.size + 1}", events, hardware = hardware, cameraId = name)
                    .also { it.holdSwitches = cameras.isEmpty() }
                    .also { cameras.add(it) }
            }
        }
        ready()
        runBlocking { media.startProducingVideo() }
        val retired = cameras[0]
        val flip = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
        assertNotNull("the flip never reached the camera", retired.heldSwitch)

        runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
        ready()
        field("sendTransportLane").set(media, SendTransportLane("TeardownFlipRejoinLane"))
        media.setPreferredCameraFacing(LocalCameraFacing.front)
        val rejoin = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
        advanceMainUntil { rejoin.isCompleted }
        assertTrue(runBlocking { rejoin.await() }.isSuccess)
        assertEquals(2, cameras.size)
        assertEquals(LocalCameraFacing.front, media.currentCameraFacing)
        field("configuredCameraFrameRate").setInt(media, 24)

        retired.heldSwitch!!.onCameraSwitchDone(false)
        advanceMainUntil { flip.isCompleted }
        settle()

        assertEquals("the ended flip overwrote the rejoined camera's facing", LocalCameraFacing.front, media.currentCameraFacing)
        assertEquals("the ended flip called into the retired capturer", 0, retired.formatChanges)
        assertEquals(1, retired.starts)
        assertEquals(0, cameras[1].stops)
    }

    @Test
    fun anEndedSharesStopCallbackThatPassedItsCheckBeforeTheNextShareLeavesThatShareAlone() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val callbacks = CopyOnWriteArrayList<MediaProjection.Callback>()
        media.openScreenCapturer = { _, callback ->
            callbacks.add(callback)
            FakeCapturer(null, "share ${callbacks.size}", events)
        }
        grantShareConsent()
        runBlocking { media.startScreenSharing() }
        val stateLock = ScreenCaptureManager::class.java.getDeclaredField("stateLock").apply { isAccessible = true }
            .get(ScreenCaptureManager)!!
        val stopper: Thread
        synchronized(stateLock) {
            stopper = Thread { callbacks[0].onStop() }.apply { start() }
            waitUntil { stopper.state == Thread.State.BLOCKED || !stopper.isAlive }
            runBlocking { media.stopScreenSharing() }
            grantShareConsent()
            runBlocking { media.startScreenSharing() }
        }
        stopper.join(2_000)
        settle()
        assertEquals(2, callbacks.size)
        assertNotNull("the ended share's stop callback cleared the next share's consent", ScreenCaptureManager.getCaptureResultIntent())

        callbacks[1].onStop()
        settle()
        assertNull(ScreenCaptureManager.getCaptureResultIntent())
    }

    @Test
    fun anEndedSharesStopCallbackLeavesTheNextShareAlone() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val callbacks = CopyOnWriteArrayList<MediaProjection.Callback>()
        media.openScreenCapturer = { _, callback ->
            callbacks.add(callback)
            FakeCapturer(null, "share ${callbacks.size}", events)
        }
        grantShareConsent()
        runBlocking { media.startScreenSharing() }
        runBlocking { media.stopScreenSharing() }
        grantShareConsent()
        runBlocking { media.startScreenSharing() }
        assertEquals(2, callbacks.size)

        callbacks[0].onStop()
        settle()
        assertNotNull("the ended share's stop callback cleared the next share's consent", ScreenCaptureManager.getCaptureResultIntent())
        callbacks[1].onStop()
        settle()
        assertNull(ScreenCaptureManager.getCaptureResultIntent())
    }

    @Test
    fun anEndedCamerasEventsAndFramesLeaveTheNextCameraAlone() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        val handlers = CopyOnWriteArrayList<CameraVideoCapturer.CameraEventsHandler>()
        media.openCameraCapturer = { _, name, handler ->
            handlers.add(handler)
            FakeCapturer(null, "camera ${handlers.size}", events, hardware = hardware, cameraId = name).also { devices.cameras.add(it) }
        }
        runBlocking { media.startProducingVideo() }
        val endedObserver = devices.cameras[0].observer
        val endedSource = devices.sources[0]
        handlers[0].onCameraDisconnected()
        runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }
        waitUntil { hardware.isAvailable("1") }
        runBlocking { media.startProducingVideo() }
        assertEquals(2, handlers.size)
        assertNotNull(field("activeWebcamCaptureProfile").get(media))

        handlers[0].onCameraError("ended camera failed")
        settle()
        assertNotNull("the ended camera's events reset the live camera", field("activeWebcamCaptureProfile").get(media))
        assertEquals(PreviewInterruption.none, LocalPreviewController.shared.callCameraInterruption)

        endedObserver!!.onFrameCaptured(frame())
        assertEquals("a frame from the ended camera reached its source", 0, endedSource.observer!!.frames)
        devices.cameras[1].observer!!.onFrameCaptured(frame())
        assertEquals(1, devices.sources[1].observer!!.frames)

        handlers[1].onCameraDisconnected()
        settle()
        assertNull("the live camera's own disconnect was dropped", field("activeWebcamCaptureProfile").get(media))
        assertEquals(PreviewInterruption.inUseByAnotherClient, LocalPreviewController.shared.callCameraInterruption)
    }

    private fun seedRemoteVideoConsumer(media: WebRTCClient): Pair<FakeConsumer, SinkCountingVideoTrack> {
        val track = unsafe.allocateInstance(SinkCountingVideoTrack::class.java) as SinkCountingVideoTrack
        SinkCountingVideoTrack::class.java.getDeclaredField("added").apply { isAccessible = true }.set(track, CopyOnWriteArrayList<VideoSink?>())
        val consumer = unsafe.allocateInstance(FakeConsumer::class.java) as FakeConsumer
        consumer.fakeTrack = track
        val role = Class.forName("conclave.module.ConsumerGenerationLifecycleRole").enumConstants.first { (it as Enum<*>).name == "CURRENT" }
        val info = Class.forName("conclave.module.WebRTCClient\$ConsumerInfo").declaredConstructors.first { it.parameterCount == 18 }.let {
            it.isAccessible = true
            it.newInstance(consumer, "p1", "u1", "video", "webcam", 1, "room", 0, 0L, null, null, null, false, false, false, role, false, "u1")
        }
        @Suppress("UNCHECKED_CAST")
        (field("consumers").get(media) as MutableMap<String, Any>)["c1"] = info
        return consumer to track
    }

    @Test
    fun aRemoteTileRemountedAfterItsConsumerClosedAddsNoSink() {
        val closes: List<Pair<String, (WebRTCClient, FakeConsumer) -> Unit>> = listOf(
            "consumer closed" to { media, _ -> media.closeConsumer("c1") },
            "producer closed" to { media, _ -> media.closeConsumer("p1", "u1") },
            "participant left" to { media, _ -> media.closeConsumers(userIdPrefix = "u1") },
            "stale consumer sweep" to { media, _ -> media.closeConsumers(exceptProducerIds = skip.lib.Array(listOf<String>())) },
            "receive transport closed" to { media, consumer ->
                val closing = Thread { media.onTransportClose(consumer) }
                closing.start()
                closing.join()
            },
            "leave" to { media, _ -> runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) } },
        )
        val remountsThatAddedASink = mutableListOf<String>()
        for ((path, close) in closes) {
            val (media, _) = joinedCall()
            val (consumer, track) = seedRemoteVideoConsumer(media)
            val sink = VideoSink { }
            VideoSinkAttachment.attach(track, sink).detach()
            assertEquals("$path: a live remote tile could not attach its sink", 1, track.added.size)

            close(media, consumer)
            VideoSinkAttachment.attach(track, sink).detach()
            if (track.added.size != 1) remountsThatAddedASink.add(path)
            shadowOf(Looper.getMainLooper()).idle()
        }
        assertEquals("a tile remounted on a closed consumer's track added a sink", emptyList<String>(), remountsThatAddedASink)
    }

    @Test
    fun aFlipDuringACameraStartsWaitsOpensOrSwitchesToTheNewlyChosenCamera() {
        val wrongCameras = mutableListOf<String>()
        for (wait in listOf("device wait", "helper creation", "produce ack")) {
            val (media, lane) = joinedCall()
            val events = CopyOnWriteArrayList<String>()
            val devices = readyToStart(media, events)
            val stopping = CountDownLatch(1)
            val helperGate = CountDownLatch(1)
            val ack = CountDownLatch(1)
            val helperEntered = java.util.concurrent.atomic.AtomicBoolean(false)
            try {
                when (wait) {
                    "device wait" -> {
                        installCamera(media, lane, FakeCapturer(stopping, "slow camera", events, stopWaitSeconds = 30, hardware = hardware))
                        runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }
                    }
                    "helper creation" -> media.createTextureHelper = { _ ->
                        helperEntered.set(true)
                        helperGate.await(10, TimeUnit.SECONDS)
                        unsafe.allocateInstance(SurfaceTextureHelper::class.java) as SurfaceTextureHelper
                    }
                    "produce ack" -> {
                        val held = unsafe.allocateInstance(HeldSendTransport::class.java) as HeldSendTransport
                        held.release = ack
                        field("sendTransport").set(media, held)
                        media.openCameraCapturer = { _, name, _ ->
                            FakeCapturer(null, "next camera", events, hardware = hardware, cameraId = name)
                                .also { it.reportsTarget = true }
                                .also { devices.cameras.add(it) }
                        }
                    }
                }
                val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
                when (wait) {
                    "device wait" -> advanceMain(CaptureTeardown.DEADLINE_MILLIS + 1_000)
                    "helper creation" -> advanceMainAtMost(1_000) { helperEntered.get() }
                    "produce ack" -> {
                        val held = field("sendTransport").get(media) as HeldSendTransport
                        advanceMainUntil { held.waiting }
                    }
                }
                assertFalse("$wait: the start finished before the flip", start.isCompleted)
                runBlocking { media.switchCamera() }
                stopping.countDown()
                helperGate.countDown()
                ack.countDown()
                advanceMainUntil { start.isCompleted }
                settle()
                assertTrue("$wait: ${runBlocking { start.await() }.exceptionOrNull()}", runBlocking { start.await() }.isSuccess)
                val opened = devices.cameras.map { it.cameraId }
                val switched = events.contains("next camera switched")
                val onBack = opened == listOf("0") || (opened == listOf("1") && switched)
                if (!onBack || media.currentCameraFacing != LocalCameraFacing.back) {
                    wrongCameras.add("$wait: opened $opened, switched=$switched, facing ${media.currentCameraFacing}")
                }
            } finally {
                stopping.countDown()
                helperGate.countDown()
                ack.countDown()
            }
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
        assertEquals("a flip during a camera start was lost", emptyList<String>(), wrongCameras)
    }

    @Test
    fun aCameraStartThatTimesOutAfterLeavingLeavesTheNextCallsCameraAlone() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val never = CountDownLatch(1)
        try {
            installCamera(media, lane, FakeCapturer(never, "stuck camera", events, stopWaitSeconds = 60, hardware = hardware))
            runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }
            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMain(CaptureTeardown.DEADLINE_MILLIS + 1_000)
            assertFalse(start.isCompleted)

            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            LocalPreviewController.shared.noteCallCameraResumed()
            advanceMainUntil { start.isCompleted }
            settle()

            assertEquals("the ended start's timeout paused the next call's camera", PreviewInterruption.none, LocalPreviewController.shared.callCameraInterruption)
            val failure = runBlocking { start.await() }.exceptionOrNull()?.message ?: ""
            assertFalse("the ended start reported its device busy: $failure", failure.contains("device busy"))
        } finally {
            never.countDown()
        }
    }

    @Test
    fun aCameraFlipThatTimesOutAfterLeavingLeavesTheNextCallsCameraAlone() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val never = CountDownLatch(1)
        try {
            installCamera(media, lane, FakeCapturer(null, "live camera", events, hardware = hardware))
            val back = FakeCapturer(never, "stuck back camera", events, stopWaitSeconds = 60, hardware = hardware, cameraId = "0")
            back.holdHardware()
            CaptureTeardown.camera.release(back, null) {}
            val flip = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
            advanceMain(CaptureTeardown.DEADLINE_MILLIS + 1_000)
            assertFalse(flip.isCompleted)

            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            LocalPreviewController.shared.noteCallCameraResumed()
            advanceMainUntil { flip.isCompleted }
            settle()

            assertEquals("the ended flip's timeout paused the next call's camera", PreviewInterruption.none, LocalPreviewController.shared.callCameraInterruption)
            val failure = runBlocking { flip.await() }.exceptionOrNull()?.message ?: ""
            assertFalse("the ended flip reported its device busy: $failure", failure.contains("device busy"))
        } finally {
            never.countDown()
        }
    }

    @Test
    fun aSecondFlipWhileTheFirstWaitsKeepsTheCameraFacingFront() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        media.openCameraCapturer = { _, name, _ ->
            FakeCapturer(null, "live camera", events, cameraId = name)
                .also { it.reportsTarget = true; devices.cameras.add(it) }
        }
        val ack = CountDownLatch(1)
        val stopping = CountDownLatch(1)
        val held = unsafe.allocateInstance(HeldSendTransport::class.java) as HeldSendTransport
        held.release = ack
        field("sendTransport").set(media, held)
        try {
            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMainUntil { held.waiting }
            assertTrue(held.waiting)
            runBlocking { media.switchCamera() }
            val previous = FakeCapturer(stopping, "previous camera", events, stopWaitSeconds = 30)
            CaptureTeardown.camera.release(previous, null) {}
            waitUntil { previous.stops > 0 }
            ack.countDown()
            pumpMainLooperUntil { media.localVideoEnabled }
            assertTrue(media.localVideoEnabled)
            assertFalse(start.isCompleted)

            val flip = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
            stopping.countDown()
            advanceMainUntil { start.isCompleted && flip.isCompleted }

            assertTrue(runBlocking { start.await() }.isSuccess)
            assertTrue(runBlocking { flip.await() }.isSuccess)
            assertEquals(events.toString(), LocalCameraFacing.front, media.currentCameraFacing)
            assertEquals(listOf("live camera started", "previous camera stopped"), events.toList())
        } finally {
            ack.countDown()
            stopping.countDown()
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    @Test
    fun aStoppedSharesAcknowledgementCannotRevokeNewConsentDuringHelperCreation() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val ack = CountDownLatch(1)
        val helperGate = CountDownLatch(1)
        val helperEntered = CountDownLatch(1)
        val held = unsafe.allocateInstance(HeldSendTransport::class.java) as HeldSendTransport
        held.release = ack
        field("sendTransport").set(media, held)
        try {
            grantShareConsent()
            val first = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
            advanceMainUntil { held.waiting }
            assertTrue(held.waiting)
            runBlocking { media.stopScreenSharing() }

            grantShareConsent()
            val consent = ScreenCaptureManager.getCaptureResultIntent()
            val serviceCommands = CopyOnWriteArrayList<String?>()
            ScreenCaptureManager.startServiceForTesting = { intent, _ -> serviceCommands.add(intent.action) }
            media.createTextureHelper = {
                helperEntered.countDown()
                helperGate.await(10, TimeUnit.SECONDS)
                unsafe.allocateInstance(SurfaceTextureHelper::class.java) as SurfaceTextureHelper
            }
            val second = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
            advanceMainAtMost(1_000) { helperEntered.count == 0L }
            assertEquals(0L, helperEntered.count)
            ack.countDown()
            advanceMainUntil { first.isCompleted }
            assertNotNull(runBlocking { first.await() }.exceptionOrNull())
            assertSame("the ended share revoked the next share's consent", consent, ScreenCaptureManager.getCaptureResultIntent())
            assertTrue("the ended share stopped the next share's service", serviceCommands.isEmpty())

            helperGate.countDown()
            advanceMainUntil { second.isCompleted }
            assertTrue(runBlocking { second.await() }.isSuccess)
        } finally {
            ack.countDown()
            helperGate.countDown()
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    @Test
    fun aCameraOffDuringAPendingStartDoesNotReportOrWaitForTheRetiredCamera() {
        val failures = mutableListOf<String>()
        for (wait in listOf("preview release", "teardown", "availability")) {
            val (media, _) = joinedCall()
            val events = CopyOnWriteArrayList<String>()
            readyToStart(media, events)
            var diagnosticCount = 0
            media.onTeardownStuck = { diagnosticCount += 1 }
            val stopping = CountDownLatch(1)
            val previous = FakeCapturer(stopping, "previous camera", events, stopWaitSeconds = 30)
            CaptureTeardown.camera.release(previous, null) {}
            media.awaitCameraAvailable = { _, timeout -> delay(timeout); false }
            try {
                val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
                when (wait) {
                    "teardown" -> advanceMain(500)
                    "availability" -> advanceMain(CaptureTeardown.DEADLINE_MILLIS + 500)
                }
                val expectedDiagnostics = if (wait == "availability") 1 else 0
                assertEquals(expectedDiagnostics, diagnosticCount)
                media.fenceLocalVideoForHold()
                advanceMain(CaptureTeardown.DEADLINE_MILLIS + 100)
                if (diagnosticCount != expectedDiagnostics) failures.add("$wait reported camera stuck after camera off")
                if (!start.isCompleted) failures.add("$wait held the start gate after camera off")
                assertFalse(events.contains("next camera started"))
            } finally {
                stopping.countDown()
                runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
                settle()
            }
        }
        assertEquals(emptyList<String>(), failures)
    }

    @Test
    fun aCameraOffWhileWaitingAgainAfterHelperCreationLeavesNoHelperOrCamera() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        val creating = CountDownLatch(1)
        val helperGate = CountDownLatch(1)
        val stopping = CountDownLatch(1)
        val helper = unsafe.allocateInstance(SurfaceTextureHelper::class.java) as SurfaceTextureHelper
        fun helperField(name: String) = SurfaceTextureHelper::class.java.getDeclaredField(name).apply { isAccessible = true }
        helperField("handler").set(helper, android.os.Handler(Looper.getMainLooper()))
        helperField("isTextureInUse").setBoolean(helper, true)
        val isQuitting = helperField("isQuitting")
        media.createTextureHelper = {
            creating.countDown()
            helperGate.await(10, TimeUnit.SECONDS)
            helper
        }
        try {
            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMainAtMost(1_000) { creating.count == 0L }
            assertEquals(0L, creating.count)
            CaptureTeardown.camera.release(FakeCapturer(stopping, "previous camera", events), null) {}
            runBlocking { media.switchCamera() }
            helperGate.countDown()
            settle()
            assertFalse(start.isCompleted)
            media.fenceLocalVideoForHold()
            stopping.countDown()
            advanceMainUntil { start.isCompleted }
            assertTrue(runBlocking { start.await() }.isSuccess)
            assertFalse(events.contains("next camera started"))
            assertNull("cancelled start left its texture helper behind", field("surfaceTextureHelper").get(media))
            pumpMainLooperUntil { isQuitting.getBoolean(helper) }
            assertTrue("cancelled start did not dispose its texture helper", isQuitting.getBoolean(helper))
        } finally {
            helperGate.countDown()
            stopping.countDown()
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    @Test
    fun queuedCameraTurnsWaitForTheNativeCallbackAndUseAbsoluteNames() {
        val (media, lane) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val capturer = FakeCapturer(null, "camera", events).apply {
            reportsTarget = true
            holdSwitches = true
        }
        installCamera(media, lane, capturer)
        try {
            val first = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
            assertNotNull(capturer.heldSwitch)
            assertTrue(media.isCameraSwitchInFlight)
            assertEquals(LocalCameraFacing.front, media.currentCameraFacing)

            runBlocking { media.switchCamera() }
            assertEquals(listOf("0"), capturer.switchTargets.toList())
            capturer.holdSwitches = false
            capturer.heldSwitch!!.onCameraSwitchDone(false)
            advanceMainUntil { first.isCompleted }
            assertTrue(runBlocking { first.await() }.isSuccess)
            assertEquals(listOf("0", "1"), capturer.switchTargets.toList())
            assertEquals(LocalCameraFacing.front, media.currentCameraFacing)
            assertFalse(media.isCameraSwitchInFlight)
        } finally {
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    @Test
    @Config(shadows = [CameraFormatsShadow::class], instrumentedPackages = ["org.webrtc"])
    fun cameraQualityUsesTheOffVideoChoiceAndRefreshesWhenVideoStarts() {
        val (media, _) = joinedCall()
        val devices = readyToStart(media, CopyOnWriteArrayList())
        val initialBackFormat = CaptureFormat(1_920, 1_080, 15_000, 60_000)
        CameraFormatsShadow.backFormat = initialBackFormat
        try {
            assertFalse(media.localVideoEnabled)
            assertEquals(720 to 30, media.cameraLimits())
            runBlocking { media.switchCamera() }
            val whileOff = media.cameraLimits()

            CameraFormatsShadow.backFormat = CaptureFormat(3_840, 2_160, 15_000, 30_000)
            val beforeStart = media.cameraLimits()
            var onEnable: Pair<Int, Int>? = null
            media.onLocalVideoEnabledChanged = { if (it) onEnable = media.cameraLimits() }
            runBlocking { media.startProducingVideo() }

            assertEquals(listOf("0"), devices.cameras.map { it.cameraId })
            assertEquals(LocalCameraFacing.back, media.currentCameraFacing)
            assertEquals("rear camera quality before turning video on", 1_080 to 60, whileOff)
            assertEquals("settings reuse the limits from the same inactive camera", whileOff, beforeStart)
            assertEquals("rear camera quality after turning video on", 2_160 to 30, onEnable)
        } finally {
            CameraFormatsShadow.backFormat = initialBackFormat
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    @Test
    @Config(shadows = [CameraFormatsShadow::class], instrumentedPackages = ["org.webrtc"])
    fun cameraQualityFollowsTheRequestedFacingWhileALiveFlipWaits() {
        val (media, lane) = joinedCall()
        readyToStart(media, CopyOnWriteArrayList())
        val capturer = FakeCapturer().apply { holdSwitches = true }
        installCamera(media, lane, capturer)
        val initialBackFormat = CaptureFormat(1_920, 1_080, 15_000, 60_000)
        CameraFormatsShadow.backFormat = initialBackFormat
        try {
            assertEquals(720 to 30, media.cameraLimits())
            val flip = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
            assertNotNull(capturer.heldSwitch)
            assertEquals(LocalCameraFacing.front, media.currentCameraFacing)
            val waiting = media.cameraLimits()

            CameraFormatsShadow.backFormat = CaptureFormat(3_840, 2_160, 15_000, 30_000)
            capturer.heldSwitch!!.onCameraSwitchDone(false)
            advanceMainUntil { flip.isCompleted }
            assertTrue(runBlocking { flip.await() }.isSuccess)

            assertEquals(LocalCameraFacing.back, media.currentCameraFacing)
            assertEquals("quality follows the selection before the live capturer flips", 1_080 to 60, waiting)
            assertEquals("quality refreshes after the live capturer flips", 2_160 to 30, media.cameraLimits())
        } finally {
            CameraFormatsShadow.backFormat = initialBackFormat
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    @Test
    @Config(shadows = [CameraFormatsShadow::class], instrumentedPackages = ["org.webrtc"])
    fun cameraQualityAndCaptureFormatUseTheCameraThatWasOpened() {
        val (media, _) = joinedCall()
        val devices = readyToStart(media, CopyOnWriteArrayList())
        val open = media.openCameraCapturer
        media.openCameraCapturer = { context, name, events ->
            CameraFormatsShadow.anotherRearCameraIsListedFirst = true
            open(context, name, events)
        }
        try {
            media.setPreferredCameraFacing(LocalCameraFacing.back)
            runBlocking { media.startProducingVideo() }

            val capturer = devices.cameras.single()
            assertEquals("0", capturer.cameraId)
            assertEquals("capture dimensions use the opened rear camera", 1_920 to 1_080, capturer.startedSize)
            assertEquals("quality choices use the opened rear camera", 1_080 to 60, media.cameraLimits())
        } finally {
            CameraFormatsShadow.anotherRearCameraIsListedFirst = false
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    @Test
    fun aFailedFlipChosenDuringStartPublishesTheCameraThatStayedLive() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        media.openCameraCapturer = { _, name, _ ->
            FakeCapturer(null, "camera", events, cameraId = name).apply { switchError = "refused" }
        }
        val publications = mutableListOf<LocalCameraFacing>()
        media.onLocalVideoEnabledChanged = { if (it) publications.add(media.currentCameraFacing) }
        media.onCameraFacingsChanged = { publications.add(media.currentCameraFacing) }
        val ack = CountDownLatch(1)
        val held = unsafe.allocateInstance(HeldSendTransport::class.java) as HeldSendTransport
        held.release = ack
        field("sendTransport").set(media, held)
        try {
            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
            advanceMainUntil { held.waiting }
            assertTrue(held.waiting)
            runBlocking { media.switchCamera() }
            ack.countDown()
            advanceMainUntil { start.isCompleted }
            assertTrue(runBlocking { start.await() }.isSuccess)
            assertTrue(events.contains("camera switched"))
            assertEquals(LocalCameraFacing.front, publications.last())
            assertTrue(media.localVideoEnabled)
        } finally {
            ack.countDown()
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            settle()
        }
    }

    private val routerCapabilities = "{\"codecs\":[],\"headerExtensions\":[]}"

    private fun reconfigurable(media: WebRTCClient) {
        field("mediasoupInitialized").setBoolean(media, true)
        field("mediaStackLock").set(media, Any())
        field("transportConnectScope").set(media, CoroutineScope(Dispatchers.Main.immediate + SupervisorJob()))
        media.deviceLoader = { _ -> throw IllegalStateException("these tests load no Device") }
    }

    private fun configure(media: WebRTCClient, capabilities: String? = null) {
        val socket = unsafe.allocateInstance(SocketIOManager::class.java) as SocketIOManager
        SocketIOManager::class.java.getDeclaredField("routerRtpCapabilitiesJson").apply { isAccessible = true }.set(socket, capabilities)
        media.configure(socket, unsafe.allocateInstance(RtpCapabilities::class.java) as RtpCapabilities, null)
    }

    @Test
    fun anEndedCallForgetsWhatTheServerAnsweredAboutItsTransports() {
        val (media, _) = joinedCall()
        reconfigurable(media)
        @Suppress("UNCHECKED_CAST")
        val answers = listOf("transportConnects", "produceAnswers").map { field(it).get(media) as MutableMap<String, Any> }
        val endings = listOf<Pair<String, () -> Unit>>(
            "leaving" to { runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) } },
            "a new session" to { configure(media) },
        )
        for ((name, end) in endings) {
            answers.forEach { it["from-this-call"] = CompletableDeferred(true) }
            end()
            answers.forEach { assertTrue("$name kept an answer", it.isEmpty()) }
        }
    }

    private fun joinWhileThePreviousCallsLaneIsBusy(media: WebRTCClient): CountDownLatch {
        val busy = CountDownLatch(1)
        val previous = SendTransportLane("PreviousCallLane")
        previous.post { busy.await(10, TimeUnit.SECONDS) }
        @Suppress("UNCHECKED_CAST")
        (field("retiredTransports").get(media) as RetiredTransportReaper<Any>).retireAfter(previous, Any()) {}
        field("sendTransport").set(media, null)
        field("sendTransportId").set(media, null)
        configure(media, routerCapabilities)
        return busy
    }

    @Test
    fun aShareStartedWhileTheDeviceLoadWaitsIsReleasedWhenARecoveryReconfigures() {
        val (media, _) = joinedCall()
        readyToStart(media, CopyOnWriteArrayList())
        reconfigurable(media)
        val previousLane = joinWhileThePreviousCallsLaneIsBusy(media)
        val serviceCommands = CopyOnWriteArrayList<String?>()
        try {
            assertFalse("the Device loaded while the previous call's lane still ran", media.isConfigured)
            grantShareConsent()
            ScreenCaptureManager::class.java.getDeclaredField("host").apply { isAccessible = true }
                .set(ScreenCaptureManager, ScreenShareServiceHost.none)
            ScreenCaptureManager.startServiceForTesting = { intent, _ -> serviceCommands.add(intent.action) }
            val share = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
            shadowOf(Looper.getMainLooper()).idle()
            assertFalse("the share went ahead before the Device loaded", share.isCompleted)

            assertFalse("a recovery join cleans up only a configured client", media.isConfigured)
            configure(media)
            pumpMainLooperUntil { share.isCompleted }
            assertNotNull(runBlocking { share.await() }.exceptionOrNull())
            assertNull("the replaced share kept its consent", ScreenCaptureManager.getCaptureResultIntent())
            assertEquals("the replaced share kept its capture service", listOf<String?>(ScreenCaptureService.ACTION_STOP), serviceCommands.toList())

            field("sendTransport").set(media, unsafe.allocateInstance(LiveSendTransport::class.java))
            field("sendTransportId").set(media, "send-1")
            grantShareConsent()
            val retry = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
            advanceMainUntil { retry.isCompleted }
            assertNull("the next share was refused", runBlocking { retry.await() }.exceptionOrNull())
        } finally {
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            previousLane.countDown()
            settle()
        }
    }

    @Test
    fun noReconfigureLeavesACaptureThatNothingCanRelease() {
        val stranded = mutableListOf<String>()
        for (path in listOf("configure", "cleanup")) {
            for (state in listOf(
                "share waiting for its Device",
                "share waiting for its ack",
                "camera waiting for its ack",
                "live share",
                "live camera",
            )) {
                stranded += capturesStrandedBy(path, state)
            }
        }
        assertEquals("a reconfigure left a capture nothing can release", emptyList<String>(), stranded)
    }

    private fun capturesStrandedBy(path: String, state: String): List<String> {
        val label = "$path with a $state"
        val problems = mutableListOf<String>()
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        readyToStart(media, events)
        reconfigurable(media)
        val projections = CopyOnWriteArrayList<MediaProjection.Callback>()
        val cameraHandlers = CopyOnWriteArrayList<CameraVideoCapturer.CameraEventsHandler>()
        media.openScreenCapturer = { _, callback -> FakeCapturer(null, "$label share", events).also { projections.add(callback) } }
        media.openCameraCapturer = { _, name, handler ->
            FakeCapturer(null, "$label camera", events, hardware = hardware, cameraId = name).also { cameraHandlers.add(handler) }
        }
        val ack = CountDownLatch(1)
        var previousLane: CountDownLatch? = null
        fun heldAcks() = (unsafe.allocateInstance(HeldSendTransport::class.java) as HeldSendTransport).also {
            it.release = ack
            field("sendTransport").set(media, it)
        }
        fun reconfigure() {
            if (path == "configure") configure(media)
            else runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
        }
        try {
            when (state) {
                "share waiting for its Device", "share waiting for its ack" -> {
                    val held = if (state == "share waiting for its ack") heldAcks() else null
                    if (held == null) previousLane = joinWhileThePreviousCallsLaneIsBusy(media)
                    grantShareConsent()
                    val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startScreenSharing() } }
                    if (held != null) advanceMainUntil { held.waiting } else shadowOf(Looper.getMainLooper()).idle()
                    if (start.isCompleted) problems.add("$label: the share finished before the reconfigure")
                    reconfigure()
                    settle()
                    if (ScreenCaptureManager.getCaptureResultIntent() != null) problems.add("$label: the share kept its consent")
                    ack.countDown()
                    advanceMainUntil { start.isCompleted }
                    if (field("screenCapture").get(media) != null) problems.add("$label: screenCapture stayed set after its start ended")
                }
                "camera waiting for its ack" -> {
                    val held = heldAcks()
                    val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.startProducingVideo() } }
                    advanceMainUntil { held.waiting }
                    reconfigure()
                    waitUntil { hardware.isAvailable("1") }
                    if (!hardware.isAvailable("1")) problems.add("$label: the camera stayed open")
                    ack.countDown()
                    advanceMainUntil { start.isCompleted }
                    if (field("cameraCapture").get(media) != null) problems.add("$label: cameraCapture stayed set after its start ended")
                }
                "live share" -> {
                    grantShareConsent()
                    runBlocking { media.startScreenSharing() }
                    reconfigure()
                    settle()
                    if (path == "configure") {
                        if (ScreenCaptureManager.getCaptureResultIntent() == null) problems.add("$label: configure stopped a live share")
                        projections.single().onStop()
                        settle()
                        if (ScreenCaptureManager.getCaptureResultIntent() != null) problems.add("$label: the share's own projection stop was ignored")
                        runBlocking { media.stopScreenSharing() }
                    }
                    if (ScreenCaptureManager.getCaptureResultIntent() != null) problems.add("$label: the share's consent was never released")
                    if (field("screenCapture").get(media) != null) problems.add("$label: screenCapture stayed set")
                }
                "live camera" -> {
                    runBlocking { media.startProducingVideo() }
                    reconfigure()
                    if (path == "configure") {
                        if (hardware.isAvailable("1")) problems.add("$label: configure stopped a live camera")
                        cameraHandlers.single().onCameraDisconnected()
                        settle()
                        if (LocalPreviewController.shared.callCameraInterruption != PreviewInterruption.inUseByAnotherClient) {
                            problems.add("$label: the camera's own disconnect was ignored")
                        }
                        runBlocking { media.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) }
                    }
                    waitUntil { hardware.isAvailable("1") }
                    if (!hardware.isAvailable("1")) problems.add("$label: the camera was never released")
                    if (field("cameraCapture").get(media) != null) problems.add("$label: cameraCapture stayed set")
                }
            }
        } finally {
            ack.countDown()
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            previousLane?.countDown()
            waitUntil { hardware.isAvailable("1") }
            settle()
            LocalPreviewController.shared.resetCallCamera()
            ScreenCaptureManager.clearConsentForTesting()
        }
        return problems
    }

    @Test
    fun aCameraFlipThatFinishesAcrossAConfigureRecordsTheCameraItReached() {
        val (media, _) = joinedCall()
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        reconfigurable(media)
        media.openCameraCapturer = { _, name, _ ->
            FakeCapturer(null, "camera", events, hardware = hardware, cameraId = name)
                .apply { reportsTarget = true; holdSwitches = true }
                .also { devices.cameras.add(it) }
        }
        try {
            runBlocking { media.startProducingVideo() }
            val camera = devices.cameras.single()
            val flip = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { media.switchCamera() } }
            assertNotNull("the flip never reached the camera", camera.heldSwitch)

            configure(media)
            camera.heldSwitch!!.onCameraSwitchDone(false)
            advanceMainUntil { flip.isCompleted }
            settle()

            assertEquals(listOf("0"), camera.switchTargets.toList())
            assertEquals("the live camera reached the rear camera, but the call kept the front", LocalCameraFacing.back, media.currentCameraFacing)
        } finally {
            runBlocking { media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
            waitUntil { hardware.isAvailable("1") && hardware.isAvailable("0") }
            settle()
        }
    }

    private inner class CallCameras(val media: WebRTCClient) {
        val events = CopyOnWriteArrayList<String>()
        val devices = readyToStart(media, events)
        val handlers = CopyOnWriteArrayList<CameraVideoCapturer.CameraEventsHandler>()
        val opened: List<String> get() = devices.cameras.map { it.cameraId }

        init {
            media.openCameraCapturer = { _, name, handler ->
                handlers.add(handler)
                FakeCapturer(null, "camera ${handlers.size}", events, hardware = hardware, cameraId = name)
                    .also { it.reportsTarget = true }
                    .also { devices.cameras.add(it) }
            }
        }

        fun showPicture() {
            handlers.last().onFirstFrameAvailable()
            shadowOf(Looper.getMainLooper()).idle()
        }

        fun evict(by: String? = null, id: String = opened.last()) {
            if (by == null) hardware.close(id, "camera ${handlers.size}") else hardware.takenFrom("camera ${handlers.size}", id, by)
            handlers.last().onCameraDisconnected()
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private val callCameraInterruption get() = LocalPreviewController.shared.callCameraInterruption

    @Test
    fun aCameraAnotherAppTookReturnsToTheSameProducerOnceThatAppLetsGo() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        val producer = field("videoProducer").get(call.media)
        val reports = CopyOnWriteArrayList<Boolean>()
        call.media.onLocalVideoEnabledChanged = { reports.add(it) }

        call.evict(by = "camera app")
        advanceMain(60_000)
        assertEquals("the call opened a camera another app was using", 1, call.opened.size)
        assertEquals(PreviewInterruption.inUseByAnotherClient, callCameraInterruption)

        hardware.close("1", "camera app")
        advanceMainUntil { call.opened.size == 2 }
        settle()
        assertEquals(listOf("1", "1"), call.opened)
        call.showPicture()
        assertEquals(PreviewInterruption.none, callCameraInterruption)
        call.devices.cameras[1].observer!!.onFrameCaptured(frame())
        assertEquals("the returned picture did not reach the source others receive", 1, call.devices.sources.single().observer!!.frames)
        assertEquals(0, call.devices.sources.single().disposals)
        assertSame(producer, field("videoProducer").get(call.media))
        assertEquals("the camera button changed while the camera was away", emptyList<Boolean>(), reports.toList())
    }

    @Test
    fun aCameraThatKeepsBeingTakenIsTriedFiveTimesAndAgainWhenThePersonReturns() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        fun loseEveryReturn() {
            for (attempt in 1..20) {
                call.evict()
                val before = call.opened.size
                advanceMainAtMost(12_000) { call.opened.size > before }
                if (call.opened.size == before) return
                call.showPicture()
            }
        }
        loseEveryReturn()
        assertEquals(1 + CameraReturnBudget.PAUSES_MILLIS.size, call.opened.size)
        assertEquals(PreviewInterruption.inUseByAnotherClient, callCameraInterruption)

        call.media.retryPausedCamera()
        advanceMainUntil { call.opened.size == 2 + CameraReturnBudget.PAUSES_MILLIS.size }
        assertEquals(2 + CameraReturnBudget.PAUSES_MILLIS.size, call.opened.size)
    }

    @Test
    fun aCameraThatStayedSteadyBetweenLossesAlwaysReturns() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        for (loss in 1..8) {
            call.showPicture()
            advanceMain(CameraReturnBudget.STEADY_PICTURE_MILLIS)
            call.evict()
            advanceMainUntil { call.opened.size == 1 + loss }
            settle()
        }
        assertEquals(9, call.opened.size)
    }

    @Test
    fun aCameraErrorIsRecoveredLikeADisconnect() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        hardware.close("1", "camera 1")
        call.handlers[0].onCameraError("Camera device has encountered a fatal error.")
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(PreviewInterruption.cameraError, callCameraInterruption)
        advanceMainUntil { call.opened.size == 2 }
        settle()
        assertEquals(listOf("1", "1"), call.opened)
        call.showPicture()
        assertEquals(PreviewInterruption.none, callCameraInterruption)
    }

    @Test
    fun aPausedCameraNeverReturnsAfterCameraOffHoldOrLeaving() {
        val reopened = mutableListOf<String>()
        val ends = mapOf<String, suspend (WebRTCClient) -> Unit>(
            "camera off" to { it.closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = null) },
            "hold" to { it.fenceLocalVideoForHold() },
            "leaving" to { it.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) },
            "send transport closed" to {
                WebRTCClient::class.java.getDeclaredMethod("handleLocalProducerTransportClose", Producer::class.java)
                    .apply { isAccessible = true }.invoke(it, field("videoProducer").get(it))
            },
        )
        for ((name, end) in ends) {
            for (duringHelper in listOf(false, true)) {
                val call = CallCameras(joinedCall().first)
                runBlocking { call.media.startProducingVideo() }
                call.showPicture()
                val gate = CountDownLatch(1)
                val entered = java.util.concurrent.atomic.AtomicBoolean(false)
                call.media.createTextureHelper = { _ ->
                    entered.set(true)
                    gate.await(10, TimeUnit.SECONDS)
                    unsafe.allocateInstance(SurfaceTextureHelper::class.java) as SurfaceTextureHelper
                }
                call.evict(by = if (duringHelper) null else "camera app")
                if (duringHelper) advanceMainUntil { entered.get() } else advanceMain(3_000)
                runBlocking { end(call.media) }
                hardware.close("1", "camera app")
                gate.countDown()
                settle()
                repeat(5) { advanceMain(4_000); settle() }
                if (call.opened.size != 1) reopened.add("$name, duringHelper=$duringHelper")
                runBlocking { call.media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true) }
                settle()
            }
        }
        assertEquals("a paused camera opened after it was no longer wanted", emptyList<String>(), reopened)
    }

    @Test
    fun aPersonWhoComesBackGetsTheirCameraWhileAnotherCameraIsNeverFree() {
        val call = CallCameras(joinedCall().first)
        call.media.awaitCamerasFree = { awaitCancellation() }
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        call.evict(by = "camera app")
        advanceMain(5_000)
        call.media.retryPausedCamera()
        advanceMain(20_000)
        assertEquals("coming back took the camera from the other app", listOf("1"), call.opened)
        hardware.close("1", "camera app")
        advanceMain(20_000)
        assertEquals("the call did not wait for the other cameras", listOf("1"), call.opened)

        call.media.retryPausedCamera()
        advanceMainUntil { call.opened.size == 2 }
        settle()
        assertEquals(listOf("1", "1"), call.opened)
        call.showPicture()
        assertEquals(PreviewInterruption.none, callCameraInterruption)
    }

    @Test
    fun everyFlipOfAPausedCameraGivesItNewTries() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        val tries = java.util.concurrent.atomic.AtomicInteger(0)
        call.media.openCameraCapturer = { _, _, _ -> tries.incrementAndGet(); null }
        call.evict()
        for (round in 1..3) {
            if (round > 1) runBlocking { call.media.switchCamera() }
            advanceMainAtMost(40_000) { tries.get() == round * CameraReturnBudget.PAUSES_MILLIS.size }
            assertEquals(round * CameraReturnBudget.PAUSES_MILLIS.size, tries.get())
        }
    }

    private class AnsweringSocket : io.socket.client.Socket(null, "/", null) {
        override fun emit(event: String?, vararg args: Any?): io.socket.emitter.Emitter {
            (args.last() as io.socket.client.Ack).call(org.json.JSONObject().put("success", true))
            return this
        }
    }

    @Test
    fun askingAgainForACameraThatIsOnGivesNoNewTries() {
        val call = CallCameras(joinedCall().first)
        val server = unsafe.allocateInstance(SocketIOManager::class.java)
        SocketIOManager::class.java.getDeclaredField("socket").apply { isAccessible = true }
            .set(server, unsafe.allocateInstance(AnsweringSocket::class.java))
        field("socketManager").set(call.media, server)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        val tries = java.util.concurrent.atomic.AtomicInteger(0)
        call.media.openCameraCapturer = { _, _, _ -> tries.incrementAndGet(); null }
        call.evict()
        advanceMainAtMost(40_000) { tries.get() == CameraReturnBudget.PAUSES_MILLIS.size }
        repeat(3) {
            runBlocking { call.media.setVideoEnabled(true) }
            advanceMain(12_000)
            settle()
        }
        assertEquals(CameraReturnBudget.PAUSES_MILLIS.size, tries.get())
    }

    @Test
    fun aPausedCameraStaysClosedWhileLeavingWaitsForOtherWork() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        call.evict(by = "camera app")
        val otherWorkDone = CompletableDeferred<Unit>()
        val otherWork = CoroutineScope(Dispatchers.Main.immediate).launch {
            withContext(NonCancellable) { otherWorkDone.await() }
        }
        WebRTCClient::class.java.getDeclaredField("plannedConsumerResetCoordinatorJob")
            .apply { isAccessible = true }.set(call.media, otherWork)
        val leaving = CoroutineScope(Dispatchers.Main.immediate).launch {
            call.media.cleanup(notifyLocalState = false, preserveCallAudioRouting = true)
        }
        hardware.close("1", "camera app")
        call.media.retryPausedCamera()
        repeat(5) { advanceMain(4_000); settle() }
        assertFalse("leaving did not wait", leaving.isCompleted)
        assertEquals("the camera opened while the person was leaving", listOf("1"), call.opened)
        otherWorkDone.complete(Unit)
        advanceMainUntil { leaving.isCompleted }
    }

    @Test
    fun aFlipWhileTheCameraIsPausedReturnsWithTheOtherCamera() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        call.evict(by = "camera app")
        runBlocking { call.media.switchCamera() }
        advanceMain(5_000)
        assertEquals("a flip took the camera from the other app", listOf("1"), call.opened)
        hardware.close("1", "camera app")
        advanceMainUntil { call.opened.size == 2 }
        settle()
        assertEquals(listOf("1", "0"), call.opened)
        assertEquals(LocalCameraFacing.back, call.media.currentCameraFacing)
    }

    @Test
    fun aFlipThatLosesTheCameraReturnsToTheCameraThatWasLive() {
        val call = CallCameras(joinedCall().first)
        runBlocking { call.media.startProducingVideo() }
        call.showPicture()
        call.devices.cameras[0].holdSwitches = true
        val flip = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { call.media.switchCamera() } }
        advanceMainUntil { call.devices.cameras[0].heldSwitch != null }
        call.evict()
        advanceMain(3_000)
        assertEquals("the return raced the flip", 1, call.opened.size)
        call.devices.cameras[0].heldSwitch!!.onCameraSwitchError("Camera disconnected / evicted.")
        advanceMainUntil { flip.isCompleted && call.opened.size == 2 }
        settle()
        assertTrue(runBlocking { flip.await() }.isFailure)
        assertEquals(listOf("1", "1"), call.opened)
        assertEquals(LocalCameraFacing.front, call.media.currentCameraFacing)
    }

    @Test
    fun aCameraTakenBeforeTheServerAcceptsItReturnsAfterItIsPublished() {
        val call = CallCameras(joinedCall().first)
        val ack = CountDownLatch(1)
        val held = unsafe.allocateInstance(HeldSendTransport::class.java) as HeldSendTransport
        held.release = ack
        field("sendTransport").set(call.media, held)
        try {
            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { call.media.startProducingVideo() } }
            advanceMainUntil { held.waiting }
            call.showPicture()
            call.evict()
            advanceMain(3_000)
            assertEquals("the camera was replaced under a pending publish", 1, call.opened.size)
            ack.countDown()
            advanceMainUntil { start.isCompleted && call.opened.size == 2 }
            settle()
            assertTrue(runBlocking { start.await() }.isSuccess)
            assertEquals(listOf("1", "1"), call.opened)
        } finally {
            ack.countDown()
        }
    }

    @Test
    fun aLobbyCameraStillStartingWhenTheCallTakesOverNeverStarts() {
        LocalPreviewController.shared.resetCallCamera()
        val sharedRelease = CameraPreviewController.onReleased
        val lobby = LocalPreviewController()
        try {
            LocalPreviewController::class.java.getDeclaredField("machine").apply { isAccessible = true }
                .set(lobby, LocalPreviewPolicy.next(LocalPreviewMachine.initial, event = LocalPreviewEvent.start))
            val call = CallCameras(joinedCall().first)
            val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { call.media.startProducingVideo() } }
            advanceMainUntil { start.isCompleted }
            assertEquals(listOf("1"), call.opened)
            assertFalse("the lobby could still take the camera from the call", LocalPreviewPolicy.mayCapture(lobby.machine))
            assertTrue(lobby.isPublishLatched)
        } finally {
            CameraPreviewController.onReleased = sharedRelease
        }
    }

    @Test
    fun aCallCameraWaitsForTheLobbyCameraThatIsStillOpening() {
        val call = CallCameras(joinedCall().first)
        PreviewCameraOpens.shared.requested("1")
        val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { call.media.startProducingVideo() } }
        advanceMain(3_000)
        assertEquals("the call opened its camera under a pending lobby open", emptyList<String>(), call.opened)

        PreviewCameraOpens.shared.opened("1")
        advanceMainUntil { start.isCompleted }
        PreviewCameraOpens.shared.closed("1")
        assertTrue(runBlocking { start.await() }.isSuccess)
        assertEquals(listOf("1"), call.opened)
    }

    @Test
    fun aLobbyCameraThatNeverOpensDelaysTheCallCameraOnlyOnce() {
        val call = CallCameras(joinedCall().first)
        PreviewCameraOpens.shared.requested("1")
        val start = scope.async(start = CoroutineStart.UNDISPATCHED) { runCatching { call.media.startProducingVideo() } }
        advanceMain(PreviewCameraOpens.OPEN_WAIT_MILLIS + 1_000)
        advanceMainUntil { start.isCompleted }
        assertEquals(listOf("1"), call.opened)
        assertTrue(runBlocking { PreviewCameraOpens.shared.awaitPendingOpen() })
    }
}
