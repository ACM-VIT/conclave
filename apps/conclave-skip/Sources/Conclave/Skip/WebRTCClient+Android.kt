package conclave.module

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaRecorder
import android.media.ToneGenerator
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.mediasoup.droid.Consumer
import org.mediasoup.droid.Device
import org.mediasoup.droid.MediasoupClient
import org.mediasoup.droid.Producer
import org.mediasoup.droid.PeerConnection as MediasoupPeerConnection
import org.mediasoup.droid.RecvTransport
import org.mediasoup.droid.SendTransport
import org.mediasoup.droid.Transport
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.CameraVideoCapturer
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.MediaConstraints
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import skip.foundation.Data
import skip.foundation.JSONDecoder
import skip.foundation.JSONEncoder
import skip.foundation.ProcessInfo
import skip.lib.*
import skip.ui.UIApplication
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import java.util.UUID

private data class ConsumerGenerationIdentity(
    val consumerId: String,
    val generation: Int,
)

private object ConsumerGenerationRemovalPolicy {
    fun ownsConsumerSlot(
        expected: ConsumerGenerationIdentity,
        current: ConsumerGenerationIdentity?,
    ): Boolean = current == expected

    fun ownsTrackSlot(
        expected: ConsumerGenerationIdentity,
        current: ConsumerGenerationIdentity?,
    ): Boolean = current == expected
}

private enum class ConsumerGenerationLifecycleRole {
    CURRENT,
    STAGED,
    DISPLACED;

    val acceptsPeriodicControls: Boolean get() = this == CURRENT
}

private object PlannedConsumerResetCoordinatorOwnershipPolicy {
    fun ownsCompletion(ownerToken: Long, activeOwnerToken: Long?): Boolean =
        activeOwnerToken == ownerToken

    fun shouldWake(
        candidateRemoved: Boolean,
        activeCandidateMatches: Boolean,
    ): Boolean = candidateRemoved || activeCandidateMatches
}

private data class PlannedConsumerHandoffAbortIdentity(
    val requestId: String,
    val producerId: String,
    val predecessorConsumerId: String,
)

private enum class PlannedWebcamConsumerResetOutcome(val rawValue: String) {
    PROMOTED("promoted"),
    PROMOTED_PREDECESSOR_CLOSE_UNCONFIRMED("promoted_predecessor_close_unconfirmed"),
    ROLLED_BACK("rolled_back"),
    ROLLBACK_UNCONFIRMED("rollback_unconfirmed"),
    STARTUP_DEADLINE_EXPIRED("startup_deadline_expired"),
    CONTEXT_CHANGED("context_changed"),
    INELIGIBLE_SUCCESSOR("ineligible_successor"),
    ATTEMPTS_EXHAUSTED("attempts_exhausted"),
}

private class FirstDecodedVideoFrameObserver(
    track: VideoTrack,
    private val signal: CompletableDeferred<Unit>,
) : org.webrtc.VideoSink {
    private val isFinished = AtomicBoolean(false)
    private val attachedTrack = AtomicReference<VideoTrack?>(track)

    override fun onFrame(frame: org.webrtc.VideoFrame) {
        if (!isFinished.compareAndSet(false, true)) return
        signal.complete(Unit)
        mainHandler.post { detach() }
    }

    fun cancel() {
        isFinished.set(true)
        detach()
        signal.cancel()
    }

    private fun detach() {
        val trackToDetach = attachedTrack.getAndSet(null) ?: return
        try {
            trackToDetach.removeSink(this)
        } catch (_: Throwable) {

        }
    }

    private companion object {
        val mainHandler = Handler(Looper.getMainLooper())
    }
}

internal class VideoTrackWrapper(
    override val id: String,
    internal val userId: String,
    internal val isLocal: Boolean,
    track: VideoTrack? = null,
    internal val consumerGeneration: Int = 0,
) : Identifiable<String> {
    internal var rtcVideoTrack: VideoTrack? = track
    internal var isEnabled: Boolean = track?.enabled() ?: false
    internal var isReceivingFrames: Boolean by mutableStateOf(true)

    internal fun setTrack(track: VideoTrack?) {
        rtcVideoTrack = track
        isEnabled = track?.enabled() ?: false
    }
}

internal class WebRTCClient : RecvTransport.Listener, Producer.Listener, Consumer.Listener {
    internal var onLocalAudioEnabledChanged: ((Boolean) -> Unit)? = null
    internal var onLocalVideoEnabledChanged: ((Boolean) -> Unit)? = null
    internal var onTransportConnectionStateChanged: ((String, String) -> Unit)? = null
    internal var onCallAudioRouteChanged: (() -> Unit)? = null
    internal var onCameraFacingsChanged: (() -> Unit)? = null
    internal var onTeardownStuck: ((String) -> Unit)? = null
    internal var onLocalAudioProducerLost: (() -> Unit)? = null
    internal var onLocalVideoProducerLost: (() -> Unit)? = null
    internal var onLocalScreenProducerLost: (() -> Unit)? = null

    internal var localAudioEnabled: Boolean = false
        private set
    internal var localVideoEnabled: Boolean = false
        private set

    internal var remoteVideoTracks: Dictionary<String, VideoTrackWrapper> = dictionaryOf()
        get() = field.sref({ this.remoteVideoTracks = it })
        set(newValue) {
            field = newValue.sref()
        }

    private var localVideoTrackWrapper: VideoTrackWrapper? = null

    private var device: Device? = null
    internal var deviceLoader: (String) -> Device = { capabilities -> Device().also { it.load(capabilities, null) } }
    internal var openCameraCapturer: (Context, String, CameraVideoCapturer.CameraEventsHandler) -> VideoCapturer? =
        { context, name, events -> CameraFacingCatalog.enumerator(context).createCapturer(name, events) }
    internal var awaitCameraAvailable: suspend (String, Long) -> Boolean =
        { name, timeoutMillis -> CameraAvailability.await(ProcessInfo.processInfo.androidContext, name, timeoutMillis) }
    internal var awaitCamerasFree: suspend () -> Boolean =
        { CameraAvailability.awaitAllFree(ProcessInfo.processInfo.androidContext) }
    internal var openScreenCapturer: (Intent, MediaProjection.Callback) -> VideoCapturer =
        { data, callback -> ScreenCapturerAndroid(data, callback) }
    internal var createTextureHelper: (String) -> SurfaceTextureHelper? =
        { threadName -> SurfaceTextureHelper.create(threadName, eglBase.eglBaseContext) }
    private var deviceLoadJob: Job? = null
    private var configurationGeneration: Long = 0

    internal val isConfigured: Boolean get() = device != null
    private var sendTransport: SendTransport? = null
    private var sendTransportLane: SendTransportLane? = null
    private var sendTransportLaneSequence = 0
    private val sendProducerLanes = java.util.IdentityHashMap<Producer, SendTransportLane>()
    private var receiveTransport: RecvTransport? = null
    private var sendTransportId: String? = null
    private var receiveTransportId: String? = null
    private var runtimeIceServersJSON: String? = null
    private val transportConnectionStates: MutableMap<String, String> = mutableMapOf()
    private val mediaStackLock = Any()
    @Volatile private var mediaStackPrewarmStarted = false
    @Volatile private var mediasoupInitialized = false

    private var audioProducer: Producer? = null
    private var videoProducer: Producer? = null
    private var screenProducer: Producer? = null
    internal val hasLocalAudioProducer: Boolean
        get() = hasUsableProducer(audioProducer) &&
            sendTransport?.isClosed == false &&
            localAudioTrack?.state() == MediaStreamTrack.State.LIVE
    internal val isLocalAudioPublishingHealthy: Boolean
        get() = hasLocalAudioProducer &&
            localAudioEnabled &&
            localAudioTargetEnabled &&
            localAudioTrack?.enabled() == true &&
            localAudioTrack?.state() == MediaStreamTrack.State.LIVE
    internal val hasLocalVideoProducer: Boolean
        get() = hasUsableProducer(videoProducer) &&
            sendTransport?.isClosed == false &&
            localVideoTrack != null &&
            videoCapturer != null &&
            videoSource != null

    private data class ConsumerInfo(
        val consumer: Consumer,
        val producerId: String,
        val userId: String,
        val kind: String,
        val type: String,
        val generation: Int,
        val roomId: String,
        val meetingLifecycleGeneration: Int,
        val createdAtMonotonicMs: Long,
        val consumerType: String?,
        val actualVideoCodecMimeType: String?,
        val maxSpatialLayer: Int?,
        var isConsumerPaused: Boolean,
        var isProducerPaused: Boolean,
        var isAdaptivelyPaused: Boolean,
        var lifecycleRole: ConsumerGenerationLifecycleRole,
        var plannedResetCompleted: Boolean,

        val trackKey: String = "",
    )

    private val consumers: MutableMap<String, ConsumerInfo> = mutableMapOf()
    private var nextConsumerGeneration: Int = 0
    private val firstDecodedVideoFrameSignals:
        MutableMap<ConsumerGenerationIdentity, CompletableDeferred<Unit>> = mutableMapOf()
    private val firstDecodedVideoFrameObservers:
        MutableMap<ConsumerGenerationIdentity, FirstDecodedVideoFrameObserver> = mutableMapOf()
    private val remoteProducerClosureGenerations: MutableMap<String, Int> = mutableMapOf()
    private val remoteConsumerPreferenceSignatures: MutableMap<String, String> = mutableMapOf()
    private val remoteConsumerLayerPreferenceUnsupportedIds: MutableSet<String> = mutableSetOf()
    private val remoteConsumerPreferenceInFlightIds: MutableSet<String> = mutableSetOf()
    private val remoteConsumerPreferenceScope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    private val mainHandler = Handler(Looper.getMainLooper())
    private var remoteConsumerPreferenceRetryJob: Job? = null
    private var remoteConsumerPreferencePolicyRevision: Long = 0
    private var remoteVideoReceiveEnabled = true

    private var remoteReceiveDataSaver = false
    private var pausesUnseenWebcams = false
    private data class PlannedConsumerResetCandidate(
        val predecessor: ConsumerGenerationIdentity,
        val producerId: String,
        val userId: String,
        val roomId: String,
        val meetingLifecycleGeneration: Int,
        val configurationGeneration: Long,
        val producerClosureGeneration: Int,
        val adaptivePolicyRevision: Long,
        val firstTopLayerAtMs: Long,
        val readyAtMs: Long,
        val startupDeadlineMs: Long,
        val sequence: Int,
    )
    private val plannedConsumerResetCandidates:
        MutableMap<String, PlannedConsumerResetCandidate> = mutableMapOf()
    private var plannedConsumerResetCoordinatorJob: Job? = null
    private var plannedConsumerResetCoordinatorOwnerToken: Long? = null
    private var nextPlannedConsumerResetCoordinatorOwnerToken = 0L
    private var plannedConsumerResetActivePredecessorId: String? = null
    private var plannedConsumerResetActiveOwnerToken: Long? = null
    private var plannedConsumerResetSequence = 0
    private var activeConsumerResetRoomId: String? = null
    private var activeConsumerResetLifecycleGeneration: Int? = null
    private var serverRtpCapabilities: RtpCapabilities? = null

    companion object {
        private const val MAX_REMOTE_CONSUMER_PREFERENCE_UPDATES_PER_CYCLE = 8
        private const val REMOTE_CONSUMER_PREFERENCE_EMIT_SPACING_MS = 75L
        private const val REMOTE_CONSUMER_PREFERENCE_RETRY_DELAY_MS = 1_000L
        private const val CONSUMER_RESET_TOP_LAYER_SUSTAIN_MS = 1_250L
        private const val CONSUMER_RESET_STARTUP_DEADLINE_MS = 15_000L
        private const val CONSUMER_RESET_MINIMUM_ATTEMPT_BUDGET_MS = 5_200L
        private const val CONSUMER_RESET_PER_ATTEMPT_DEADLINE_MS = 6_500L
        private const val CONSUMER_RESET_SIGNALING_ACK_TIMEOUT_MS = 900
        private const val CONSUMER_RESET_FIRST_FRAME_TIMEOUT_MS = 3_200
        private const val CONSUMER_RESET_CLOSE_ACK_TIMEOUT_MS = 1_000
        private const val CONSUMER_RESET_RETRY_DELAY_MS = 200L
        private const val CONSUMER_RESET_CANDIDATE_STAGGER_MS = 350L
        private const val CONSUMER_RESET_MAX_ATTEMPTS = 2
        private const val PRE_JOIN_CAMERA_RELEASE_SETTLE_MS = 350L
        private const val RETIRED_TRANSPORT_DISPOSE_DELAY_MS = 45_000L
        private const val WEBRTC_NETWORK_PRIORITY_LOW = 1
        private const val SILENT_AUDIO_ID = "silent-audio"
        private const val WEBRTC_NETWORK_PRIORITY_HIGH = 3
    }

    private data class RemoteConsumerPreference(
        val spatialLayer: Int?,
        val temporalLayer: Int?,
        val priority: Int,
        val paused: Boolean,
    ) {
        val signature: String
            get() = listOf(
                spatialLayer?.toString() ?: "-",
                temporalLayer?.toString() ?: "-",
                priority.toString(),
                if (paused) "1" else "0",
            ).joinToString(":")

        val hasLayerPreference: Boolean
            get() = spatialLayer != null

        val withoutLayerPreference: RemoteConsumerPreference
            get() = RemoteConsumerPreference(
                spatialLayer = null,
                temporalLayer = null,
                priority = priority,
                paused = paused,
            )
    }

    private data class PendingRemoteConsumerPreferenceUpdate(
        val consumerId: String,
        val consumerGeneration: Int,
        val policyRevision: Long,
        val effectivePreference: RemoteConsumerPreference,
        val previousSignature: String?,
        val signature: String,
        val urgency: Int,
    )

    private data class InitialConsumerPreference(
        val spatialLayer: Int?,
        val temporalLayer: Int?,
        val priority: Int?,
    )

    private fun initialWebcamConsumerPreference(
        preferHighWebcamLayer: Boolean,
    ): InitialConsumerPreference {
        if (preferHighWebcamLayer) {
            when (currentLocalBandwidthQuality) {
                ConnectionQuality.good -> {
                    return InitialConsumerPreference(
                        spatialLayer = 2,
                        temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                        priority = 180,
                    )
                }
                ConnectionQuality.fair -> {
                    return InitialConsumerPreference(
                        spatialLayer = 1,
                        temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                        priority = 150,
                    )
                }
                ConnectionQuality.poor -> {
                    return InitialConsumerPreference(
                        spatialLayer = 0,
                        temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                        priority = 120,
                    )
                }
                ConnectionQuality.emergency -> {
                    return InitialConsumerPreference(
                        spatialLayer = 0,
                        temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                        priority = 145,
                    )
                }
                ConnectionQuality.unknown -> {
                }
            }
        }

        val priority = when (currentLocalBandwidthQuality) {
            ConnectionQuality.good -> 100
            ConnectionQuality.fair -> 90
            else -> 70
        }

        return InitialConsumerPreference(
            spatialLayer = 0,
            temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
            priority = priority,
        )
    }

    private fun initialScreenConsumerPreference(
        connectionQuality: ConnectionQuality,
    ): InitialConsumerPreference {
        val temporalLayer = when (connectionQuality) {
            ConnectionQuality.emergency -> 1
            ConnectionQuality.poor -> 1
            else -> 2
        }

        return InitialConsumerPreference(
            spatialLayer = 0,
            temporalLayer = temporalLayer,
            priority = 240,
        )
    }

    private fun initialConsumerPreference(
        producerKind: String?,
        producerType: String,
        preferHighWebcamLayer: Boolean,
        initialReceiveConnectionQuality: ConnectionQuality,
    ): InitialConsumerPreference {
        if (producerKind == "audio") {
            return InitialConsumerPreference(
                spatialLayer = null,
                temporalLayer = null,
                priority = 255,
            )
        }

        if (producerKind != "video") {
            return InitialConsumerPreference(
                spatialLayer = null,
                temporalLayer = null,
                priority = null,
            )
        }

        if (producerType == ProducerType.screen.rawValue) {
            return initialScreenConsumerPreference(
                connectionQuality = initialReceiveConnectionQuality,
            )
        }

        if (producerType != ProducerType.webcam.rawValue) {
            return InitialConsumerPreference(
                spatialLayer = null,
                temporalLayer = null,
                priority = null,
            )
        }

        return initialWebcamConsumerPreference(
            preferHighWebcamLayer = preferHighWebcamLayer,
        )
    }

    private fun isUnsupportedConsumerLayerPreferenceError(error: Throwable): Boolean {
        val message = error.toString().lowercase()
        return message.contains("layer") ||
            message.contains("support") ||
            message.contains("simulcast") ||
            message.contains("svc")
    }

    private fun isConsumerControlRateLimitError(error: Throwable): Boolean {
        val message = error.toString().lowercase()
        return message.contains("too many consumer control requests") ||
            message.contains("retry shortly")
    }

    private fun remoteConsumerPreferenceUrgency(
        info: ConsumerInfo,
        preference: RemoteConsumerPreference,
        focusedUserIds: skip.lib.Set<String>,
        visibleUserIds: skip.lib.Set<String>,
    ): Int {
        if (info.kind == "audio") return 1000
        if (info.type == ProducerType.screen.rawValue) return 990
        if (focusedUserIds.contains(info.userId)) return 850
        if (visibleUserIds.contains(info.userId)) return 750
        if (!preference.paused) return 600
        return 250
    }

    private fun recordAppliedRemoteConsumerPreference(
        preference: RemoteConsumerPreference,
        signature: String,
        consumerId: String,
        consumerGeneration: Int,
        policyRevision: Long,
    ) {
        if (remoteConsumerPreferencePolicyRevision != policyRevision) return
        val info = consumers[consumerId] ?: return
        if (info.generation != consumerGeneration) return
        info.isConsumerPaused = preference.paused
        if (preference.paused) {
            invalidatePlannedConsumerResetCandidate(consumerId)
        }
        if (info.lifecycleRole.acceptsPeriodicControls) {
            remoteConsumerPreferenceSignatures[consumerId] = signature
        }
    }

    private fun scheduleRemoteConsumerPreferenceRetry(
        focusedUserIds: skip.lib.Set<String>,
        visibleUserIds: skip.lib.Set<String>,
        connectionQuality: ConnectionQuality,
        videoQuality: VideoQuality,
        expectedPolicyRevision: Long,
    ) {
        if (
            remoteConsumerPreferencePolicyRevision != expectedPolicyRevision ||
            remoteConsumerPreferenceRetryJob?.isActive == true
        ) return
        remoteConsumerPreferenceRetryJob = remoteConsumerPreferenceScope.launch {
            delay(REMOTE_CONSUMER_PREFERENCE_RETRY_DELAY_MS)
            if (remoteConsumerPreferencePolicyRevision != expectedPolicyRevision) {
                remoteConsumerPreferenceRetryJob = null
                return@launch
            }
            remoteConsumerPreferenceRetryJob = null
            applyRemoteConsumerBandwidthPolicy(
                focusedUserIds = focusedUserIds,
                visibleUserIds = visibleUserIds,
                connectionQuality = connectionQuality,
                videoQuality = videoQuality,
                receiveVideo = remoteVideoReceiveEnabled,
                pausesUnseen = pausesUnseenWebcams,
                dataSaver = remoteReceiveDataSaver,
            )
        }
    }

    internal fun hasBrokenTransport(): Boolean {
        return transportConnectionStates.values.any { state ->
            state == "failed" || state == "disconnected" || state == "closed"
        }
    }

    private fun ensureCurrentConfiguration(generation: Long) {
        if (generation != configurationGeneration) {
            throw ErrorException("WebRTC session was replaced")
        }
    }

    internal fun consumerId(forProducer: String): String? {
        return consumers
            .filterValues {
                it.producerId == forProducer && it.lifecycleRole.acceptsPeriodicControls
            }
            .maxByOrNull { it.value.generation }
            ?.key
    }

    internal fun hasConsumerGeneration(forProducer: String): Boolean {
        return consumers.values.any { it.producerId == forProducer }
    }

    internal suspend fun waitForFirstDecodedVideoFrame(
        consumerId: String,
        timeoutMilliseconds: Int,
    ): Boolean = withContext(Dispatchers.Main.immediate) {
        val info = consumers[consumerId]
            ?: throw ErrorException("Video consumer is no longer available")
        if (info.kind != "video") {
            throw ErrorException("Consumer is not video")
        }
        val identity = ConsumerGenerationIdentity(
            consumerId = consumerId,
            generation = info.generation,
        )
        val signal = firstDecodedVideoFrameSignals[identity]
            ?: throw ErrorException("First-frame observation is unavailable")
        if (timeoutMilliseconds <= 0) return@withContext false

        val didDecode = withTimeoutOrNull(timeoutMilliseconds.toLong()) {
            signal.await()
            true
        } ?: false
        if (!didDecode) return@withContext false

        val currentIdentity = consumers[consumerId]?.let {
            ConsumerGenerationIdentity(
                consumerId = consumerId,
                generation = it.generation,
            )
        }
        if (!ConsumerGenerationRemovalPolicy.ownsConsumerSlot(
                expected = identity,
                current = currentIdentity,
            )
        ) {
            throw CancellationException("Video consumer generation was replaced")
        }
        true
    }

    internal fun cancelFirstDecodedVideoFrameObservation(consumerId: String) {
        val info = consumers[consumerId] ?: return
        cancelFirstDecodedVideoFrameObservation(
            ConsumerGenerationIdentity(
                consumerId = consumerId,
                generation = info.generation,
            )
        )
    }

    internal fun closeConsumers(exceptProducerIds: skip.lib.Array<String>) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { closeConsumers(exceptProducerIds) }
            return
        }
        val activeProducerIds = exceptProducerIds.toSet()
        val staleConsumers = consumers.filterValues { !activeProducerIds.contains(it.producerId) }
        for ((consumerId, info) in staleConsumers) {
            removeConsumer(consumerId, info, closeConsumer = true)
        }
    }

    internal fun closeConsumers(userIdPrefix: String) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { closeConsumers(userIdPrefix) }
            return
        }
        val prefix = userIdPrefix.trim()
        if (prefix.isEmpty()) return

        val matchingConsumers = consumers
            .filterValues { it.userId.startsWith(prefix) || it.trackKey.startsWith(prefix) }

        for ((consumerId, info) in matchingConsumers) {
            removeConsumer(consumerId, info, closeConsumer = true)
        }
    }

    internal fun applyConsumerTelemetry(notification: ConsumerTelemetryNotification) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { applyConsumerTelemetry(notification) }
            return
        }
        val info = consumers[notification.consumerId] ?: return
        if (info.producerId != notification.producerId) return
        if (
            info.roomId.isNotEmpty() &&
            normalizeConsumerResetRoomId(notification.roomId) != info.roomId
        ) return

        if (notification.event == "closed") {
            removeConsumer(
                notification.consumerId,
                info,
                closeConsumer = true,
                notifyServer = false
            )
            return
        }

        info.isConsumerPaused = notification.paused
        info.isProducerPaused = notification.producerPaused

        if (info.lifecycleRole.acceptsPeriodicControls) {
            remoteConsumerPreferenceSignatures[notification.consumerId] = RemoteConsumerPreference(
                spatialLayer = notification.preferredLayers?.spatialLayer,
                temporalLayer = notification.preferredLayers?.temporalLayer,
                priority = notification.priority,
                paused = notification.paused,
            ).signature
        }

        if (notification.paused || notification.producerPaused) {
            videoFreezeStats.remove(notification.consumerId)
            invalidatePlannedConsumerResetCandidate(notification.consumerId)
        } else {
            observePlannedConsumerResetLayer(
                consumerId = notification.consumerId,
                roomId = notification.roomId ?: "",
                currentSpatialLayer = notification.currentLayers?.spatialLayer,
            )
        }
    }

    private fun consumerResetMonotonicMs(): Long = SystemClock.elapsedRealtime()

    private fun wakePlannedConsumerResetCoordinator() {
        val coordinator = plannedConsumerResetCoordinatorJob
        if (coordinator != null) {
            coordinator.cancel()
        } else {
            schedulePlannedConsumerResetCoordinator()
        }
    }

    private fun invalidatePlannedConsumerResetCandidate(consumerId: String) {
        val removed = plannedConsumerResetCandidates.remove(consumerId) != null
        val active = plannedConsumerResetActivePredecessorId == consumerId
        if (PlannedConsumerResetCoordinatorOwnershipPolicy.shouldWake(
                candidateRemoved = removed,
                activeCandidateMatches = active,
            )
        ) {
            wakePlannedConsumerResetCoordinator()
        }
    }

    private fun invalidatePlannedConsumerResets(producerId: String) {
        var removed = false
        for ((consumerId, candidate) in plannedConsumerResetCandidates.toMap()) {
            if (candidate.producerId == producerId) {
                plannedConsumerResetCandidates.remove(consumerId)
                removed = true
            }
        }
        val active = plannedConsumerResetActivePredecessorId
            ?.let { consumers[it]?.producerId } == producerId
        if (PlannedConsumerResetCoordinatorOwnershipPolicy.shouldWake(
                candidateRemoved = removed,
                activeCandidateMatches = active,
            )
        ) {
            wakePlannedConsumerResetCoordinator()
        }
    }

    private fun normalizeConsumerResetRoomId(roomId: String?): String? {
        return roomId?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
    }

    private fun isPlannedConsumerResetEligible(
        kind: String,
        producerType: String,
        consumerType: String?,
        actualVideoCodecMimeType: String?,
        maxSpatialLayer: Int?,
    ): Boolean {
        return kind.lowercase() == "video" &&
            producerType.lowercase() == ProducerType.webcam.rawValue &&
            consumerType?.lowercase() == "simulcast" &&
            actualVideoCodecMimeType?.lowercase() == "video/vp8" &&
            (maxSpatialLayer ?: 0) > 0
    }

    private fun updatePlannedConsumerResetContext(
        roomId: String,
        meetingLifecycleGeneration: Int,
    ) {
        if (roomId.isEmpty()) return
        val activeRoomId = activeConsumerResetRoomId
        if (
            activeRoomId != null &&
            (activeRoomId != roomId ||
                activeConsumerResetLifecycleGeneration != meetingLifecycleGeneration)
        ) {
            plannedConsumerResetCoordinatorJob?.cancel()
            plannedConsumerResetCandidates.clear()
        }
        activeConsumerResetRoomId = roomId
        activeConsumerResetLifecycleGeneration = meetingLifecycleGeneration
    }

    private fun observePlannedConsumerResetLayer(
        consumerId: String,
        roomId: String,
        currentSpatialLayer: Int?,
    ) {
        val info = consumers[consumerId]
        if (
            info == null ||
            info.lifecycleRole != ConsumerGenerationLifecycleRole.CURRENT ||
            info.plannedResetCompleted ||
            info.isConsumerPaused ||
            info.isProducerPaused ||
            info.isAdaptivelyPaused ||
            !remoteVideoReceiveEnabled ||
            info.roomId.isEmpty() ||
            info.roomId != normalizeConsumerResetRoomId(roomId) ||
            !isPlannedConsumerResetEligible(
                kind = info.kind,
                producerType = info.type,
                consumerType = info.consumerType,
                actualVideoCodecMimeType = info.actualVideoCodecMimeType,
                maxSpatialLayer = info.maxSpatialLayer,
            )
        ) {
            invalidatePlannedConsumerResetCandidate(consumerId)
            return
        }
        val maxSpatialLayer = info.maxSpatialLayer
        val atTopLayer = currentSpatialLayer != null &&
            maxSpatialLayer != null &&
            maxSpatialLayer > 0 &&
            currentSpatialLayer >= maxSpatialLayer
        if (!atTopLayer) {
            if (currentSpatialLayer != null) {
                invalidatePlannedConsumerResetCandidate(consumerId)
            }
            return
        }
        if (plannedConsumerResetCandidates.containsKey(consumerId)) return

        val now = consumerResetMonotonicMs()
        val startupDeadline = info.createdAtMonotonicMs + CONSUMER_RESET_STARTUP_DEADLINE_MS
        if (now >= startupDeadline) {
            info.plannedResetCompleted = true
            emitPlannedConsumerResetOutcome(
                PlannedWebcamConsumerResetOutcome.STARTUP_DEADLINE_EXPIRED,
                info.producerId,
                consumerId,
                null,
                0,
                now,
            )
            return
        }

        plannedConsumerResetSequence += 1
        plannedConsumerResetCandidates[consumerId] = PlannedConsumerResetCandidate(
            predecessor = ConsumerGenerationIdentity(consumerId, info.generation),
            producerId = info.producerId,
            userId = info.userId,
            roomId = info.roomId,
            meetingLifecycleGeneration = info.meetingLifecycleGeneration,
            configurationGeneration = configurationGeneration,
            producerClosureGeneration = remoteProducerClosureGenerations[info.producerId] ?: 0,
            adaptivePolicyRevision = remoteConsumerPreferencePolicyRevision,
            firstTopLayerAtMs = now,
            readyAtMs = now + CONSUMER_RESET_TOP_LAYER_SUSTAIN_MS,
            startupDeadlineMs = startupDeadline,
            sequence = plannedConsumerResetSequence,
        )
        schedulePlannedConsumerResetCoordinator()
    }

    private fun schedulePlannedConsumerResetCoordinator() {
        if (
            plannedConsumerResetCoordinatorJob != null ||
            plannedConsumerResetCandidates.isEmpty()
        ) return
        nextPlannedConsumerResetCoordinatorOwnerToken += 1
        val ownerToken = nextPlannedConsumerResetCoordinatorOwnerToken
        plannedConsumerResetCoordinatorOwnerToken = ownerToken
        plannedConsumerResetCoordinatorJob = remoteConsumerPreferenceScope.launch {
            try {
                runPlannedConsumerResetCoordinator(ownerToken)
            } finally {
                if (PlannedConsumerResetCoordinatorOwnershipPolicy.ownsCompletion(
                        ownerToken,
                        plannedConsumerResetCoordinatorOwnerToken,
                    )
                ) {
                    if (PlannedConsumerResetCoordinatorOwnershipPolicy.ownsCompletion(
                            ownerToken,
                            plannedConsumerResetActiveOwnerToken,
                        )
                    ) {
                        plannedConsumerResetActiveOwnerToken = null
                        plannedConsumerResetActivePredecessorId = null
                    }
                    plannedConsumerResetCoordinatorJob = null
                    plannedConsumerResetCoordinatorOwnerToken = null
                    if (plannedConsumerResetCandidates.isNotEmpty()) {
                        schedulePlannedConsumerResetCoordinator()
                    }
                }
            }
        }
    }

    private suspend fun runPlannedConsumerResetCoordinator(ownerToken: Long) {
        while (true) {
            pruneInvalidPlannedConsumerResetCandidates()
            val candidate = plannedConsumerResetCandidates.values.minWithOrNull(
                compareBy<PlannedConsumerResetCandidate> { it.readyAtMs }
                    .thenBy { it.sequence }
            ) ?: return
            val now = consumerResetMonotonicMs()
            if (now < candidate.readyAtMs) {
                delay(candidate.readyAtMs - now)
                continue
            }
            if (now - candidate.firstTopLayerAtMs < CONSUMER_RESET_TOP_LAYER_SUSTAIN_MS) {
                continue
            }
            plannedConsumerResetCandidates.remove(candidate.predecessor.consumerId)
            plannedConsumerResetActiveOwnerToken = ownerToken
            plannedConsumerResetActivePredecessorId = candidate.predecessor.consumerId
            performPlannedConsumerReset(candidate)
            if (PlannedConsumerResetCoordinatorOwnershipPolicy.ownsCompletion(
                    ownerToken,
                    plannedConsumerResetActiveOwnerToken,
                )
            ) {
                plannedConsumerResetActiveOwnerToken = null
                plannedConsumerResetActivePredecessorId = null
            }
            if (plannedConsumerResetCandidates.isNotEmpty()) {
                delay(CONSUMER_RESET_CANDIDATE_STAGGER_MS)
            }
        }
    }

    private fun canStartPlannedConsumerResetAttempt(nowMs: Long, deadlineMs: Long): Boolean {
        return deadlineMs >= nowMs &&
            deadlineMs - nowMs >= CONSUMER_RESET_MINIMUM_ATTEMPT_BUDGET_MS
    }

    private fun pruneInvalidPlannedConsumerResetCandidates() {
        val now = consumerResetMonotonicMs()
        for ((consumerId, candidate) in plannedConsumerResetCandidates.toMap()) {
            if (!isPlannedConsumerResetCandidateCurrent(candidate)) {
                plannedConsumerResetCandidates.remove(consumerId)
                continue
            }
            if (!canStartPlannedConsumerResetAttempt(now, candidate.startupDeadlineMs)) {
                plannedConsumerResetCandidates.remove(consumerId)
                markPlannedConsumerResetCompleted(candidate.predecessor)
                emitPlannedConsumerResetOutcome(
                    PlannedWebcamConsumerResetOutcome.STARTUP_DEADLINE_EXPIRED,
                    candidate.producerId,
                    consumerId,
                    null,
                    0,
                    candidate.firstTopLayerAtMs,
                )
            }
        }
    }

    private fun isPlannedConsumerResetCandidateCurrent(
        candidate: PlannedConsumerResetCandidate,
        requiredRole: ConsumerGenerationLifecycleRole = ConsumerGenerationLifecycleRole.CURRENT,
    ): Boolean {
        val info = consumers[candidate.predecessor.consumerId] ?: return false
        return info.generation == candidate.predecessor.generation &&
            info.producerId == candidate.producerId &&
            info.lifecycleRole == requiredRole &&
            !info.isConsumerPaused &&
            !info.isProducerPaused &&
            !info.isAdaptivelyPaused &&
            remoteVideoReceiveEnabled &&
            !info.plannedResetCompleted &&
            normalizeConsumerResetRoomId(activeConsumerResetRoomId) == candidate.roomId &&
            activeConsumerResetLifecycleGeneration == candidate.meetingLifecycleGeneration &&
            configurationGeneration == candidate.configurationGeneration &&
            (remoteProducerClosureGenerations[candidate.producerId] ?: 0) ==
                candidate.producerClosureGeneration &&
            remoteConsumerPreferencePolicyRevision == candidate.adaptivePolicyRevision
    }

    private suspend fun performPlannedConsumerReset(
        candidate: PlannedConsumerResetCandidate,
    ) {
        var attempt = 0
        while (attempt < CONSUMER_RESET_MAX_ATTEMPTS) {
            attempt += 1
            val attemptStartedAt = consumerResetMonotonicMs()
            if (!canStartPlannedConsumerResetAttempt(
                    attemptStartedAt,
                    candidate.startupDeadlineMs,
                )
            ) {
                markPlannedConsumerResetCompleted(candidate.predecessor)
                emitPlannedConsumerResetOutcome(
                    PlannedWebcamConsumerResetOutcome.STARTUP_DEADLINE_EXPIRED,
                    candidate.producerId,
                    candidate.predecessor.consumerId,
                    null,
                    attempt,
                    candidate.firstTopLayerAtMs,
                )
                return
            }
            val predecessorInfo = consumers[candidate.predecessor.consumerId]
            if (
                predecessorInfo == null ||
                !isPlannedConsumerResetCandidateCurrent(candidate)
            ) {
                emitPlannedConsumerResetOutcome(
                    PlannedWebcamConsumerResetOutcome.CONTEXT_CHANGED,
                    candidate.producerId,
                    candidate.predecessor.consumerId,
                    null,
                    attempt,
                    attemptStartedAt,
                )
                return
            }

            predecessorInfo.lifecycleRole = ConsumerGenerationLifecycleRole.DISPLACED
            val attemptDeadline = minOf(
                candidate.startupDeadlineMs,
                attemptStartedAt + CONSUMER_RESET_PER_ATTEMPT_DEADLINE_MS,
            )
            var successorIdentity: ConsumerGenerationIdentity? = null
            val handoffRequestId = UUID.randomUUID().toString()
            var rollbackWasAlreadyAcknowledged = true
            var failureWasIneligibleSuccessor = false
            var failureWasContextChange = false

            try {
                val registeredSuccessor = registerConsumerGeneration(
                    producerId = candidate.producerId,
                    producerUserId = predecessorInfo.userId,
                    producerKind = predecessorInfo.kind,
                    producerType = predecessorInfo.type,
                    preferHighWebcamLayer = true,
                    initialReceiveConnectionQuality = ConnectionQuality.good,
                    roomId = candidate.roomId,
                    meetingLifecycleGeneration = candidate.meetingLifecycleGeneration,
                    visibility = ConsumerRegistrationVisibility.STAGED,
                    plannedResetCompleted = true,
                    plannedHandoffRequestId = handoffRequestId,
                    plannedHandoffPredecessorConsumerId =
                        candidate.predecessor.consumerId,
                    signalingTimeoutMilliseconds = CONSUMER_RESET_SIGNALING_ACK_TIMEOUT_MS,
                )
                successorIdentity = registeredSuccessor
                if (!isPlannedConsumerResetCandidateCurrent(
                        candidate,
                        ConsumerGenerationLifecycleRole.DISPLACED,
                    )
                ) {
                    failureWasContextChange = true
                    throw ErrorException("Planned consumer-reset context changed")
                }
                val successorInfo = consumers[registeredSuccessor.consumerId]
                if (
                    successorInfo == null ||
                    successorInfo.generation != registeredSuccessor.generation ||
                    successorInfo.isConsumerPaused ||
                    successorInfo.isProducerPaused ||
                    !isPlannedConsumerResetEligible(
                        kind = successorInfo.kind,
                        producerType = successorInfo.type,
                        consumerType = successorInfo.consumerType,
                        actualVideoCodecMimeType = successorInfo.actualVideoCodecMimeType,
                        maxSpatialLayer = successorInfo.maxSpatialLayer,
                    )
                ) {
                    failureWasIneligibleSuccessor = true
                    throw ErrorException("Planned consumer-reset successor was ineligible")
                }

                val remainingForFrame = attemptDeadline - consumerResetMonotonicMs() -
                    CONSUMER_RESET_CLOSE_ACK_TIMEOUT_MS - 100L
                if (remainingForFrame <= 0) {
                    throw ErrorException("Planned consumer-reset first-frame deadline expired")
                }
                val frameTimeout = minOf(
                    CONSUMER_RESET_FIRST_FRAME_TIMEOUT_MS,
                    remainingForFrame.toInt(),
                )
                val decoded = waitForFirstDecodedVideoFrame(
                    registeredSuccessor.consumerId,
                    frameTimeout,
                )
                if (!decoded) {
                    throw ErrorException("Planned consumer-reset first-frame timeout")
                }
                if (
                    consumerResetMonotonicMs() > attemptDeadline ||
                    !isPlannedConsumerResetCandidateCurrent(
                        candidate,
                        ConsumerGenerationLifecycleRole.DISPLACED,
                    ) ||
                    !promoteStagedConsumer(
                        successor = registeredSuccessor,
                        predecessor = candidate.predecessor,
                    )
                ) {
                    failureWasContextChange = true
                    throw ErrorException("Planned consumer-reset context changed")
                }

                cancelFirstDecodedVideoFrameObservation(registeredSuccessor)
                val predecessorCloseConfirmed = retirePromotedPredecessor(
                    candidate.predecessor
                )
                emitPlannedConsumerResetOutcome(
                    if (predecessorCloseConfirmed) {
                        PlannedWebcamConsumerResetOutcome.PROMOTED
                    } else {
                        PlannedWebcamConsumerResetOutcome.PROMOTED_PREDECESSOR_CLOSE_UNCONFIRMED
                    },
                    candidate.producerId,
                    candidate.predecessor.consumerId,
                    registeredSuccessor.consumerId,
                    attempt,
                    attemptStartedAt,
                )
                return
            } catch (error: Throwable) {
                if (error is ConsumerGenerationRegistrationException) {
                    rollbackWasAlreadyAcknowledged = error.rollbackAcknowledged
                } else {
                    val message = (error.message ?: error.toString()).lowercase()
                    if (
                        successorIdentity == null &&
                        (message.contains("timed out") || message.contains("timeout"))
                    ) {
                        rollbackWasAlreadyAcknowledged = false
                    }
                }
                if (error is CancellationException) {
                    failureWasContextChange = true
                }
            }

            val rollbackConfirmed = if (successorIdentity != null) {
                rollbackStagedConsumer(
                    successorIdentity,
                    candidate.predecessor,
                    candidate.producerId,
                    handoffRequestId,
                )
            } else {
                restoreDisplacedPredecessor(candidate.predecessor)
                rollbackWasAlreadyAcknowledged
            }

            val contextChanged = failureWasContextChange ||
                plannedConsumerResetCoordinatorJob?.isCancelled == true ||
                !isPlannedConsumerResetCandidateCurrent(candidate)
            if (contextChanged) {
                emitPlannedConsumerResetOutcome(
                    PlannedWebcamConsumerResetOutcome.CONTEXT_CHANGED,
                    candidate.producerId,
                    candidate.predecessor.consumerId,
                    successorIdentity?.consumerId,
                    attempt,
                    attemptStartedAt,
                )
                return
            }
            if (failureWasIneligibleSuccessor) {
                markPlannedConsumerResetCompleted(candidate.predecessor)
                emitPlannedConsumerResetOutcome(
                    PlannedWebcamConsumerResetOutcome.INELIGIBLE_SUCCESSOR,
                    candidate.producerId,
                    candidate.predecessor.consumerId,
                    successorIdentity?.consumerId,
                    attempt,
                    attemptStartedAt,
                )
                return
            }
            if (!PlannedConsumerHandoffAbortRetryPolicy.permitsConsumerResetRetry(
                    rollbackConfirmed = rollbackConfirmed,
                )
            ) {
                markPlannedConsumerResetCompleted(candidate.predecessor)
                emitPlannedConsumerResetOutcome(
                    PlannedWebcamConsumerResetOutcome.ROLLBACK_UNCONFIRMED,
                    candidate.producerId,
                    candidate.predecessor.consumerId,
                    successorIdentity?.consumerId,
                    attempt,
                    attemptStartedAt,
                )
                return
            }

            emitPlannedConsumerResetOutcome(
                PlannedWebcamConsumerResetOutcome.ROLLED_BACK,
                candidate.producerId,
                candidate.predecessor.consumerId,
                successorIdentity?.consumerId,
                attempt,
                attemptStartedAt,
            )
            if (attempt < CONSUMER_RESET_MAX_ATTEMPTS) {
                delay(CONSUMER_RESET_RETRY_DELAY_MS)
            }
        }

        markPlannedConsumerResetCompleted(candidate.predecessor)
        emitPlannedConsumerResetOutcome(
            PlannedWebcamConsumerResetOutcome.ATTEMPTS_EXHAUSTED,
            candidate.producerId,
            candidate.predecessor.consumerId,
            null,
            CONSUMER_RESET_MAX_ATTEMPTS,
            candidate.firstTopLayerAtMs,
        )
    }

    private fun promoteStagedConsumer(
        successor: ConsumerGenerationIdentity,
        predecessor: ConsumerGenerationIdentity,
    ): Boolean {
        val successorInfo = consumers[successor.consumerId] ?: return false
        val predecessorInfo = consumers[predecessor.consumerId] ?: return false
        if (
            successorInfo.generation != successor.generation ||
            successorInfo.lifecycleRole != ConsumerGenerationLifecycleRole.STAGED ||
            successorInfo.isConsumerPaused ||
            successorInfo.isProducerPaused ||
            successorInfo.isAdaptivelyPaused ||
            predecessorInfo.generation != predecessor.generation ||
            predecessorInfo.lifecycleRole != ConsumerGenerationLifecycleRole.DISPLACED ||
            predecessorInfo.isConsumerPaused ||
            predecessorInfo.isProducerPaused ||
            predecessorInfo.isAdaptivelyPaused ||
            successorInfo.producerId != predecessorInfo.producerId ||
            successorInfo.trackKey != predecessorInfo.trackKey
        ) return false
        val videoTrack = successorInfo.consumer.track as? VideoTrack ?: return false
        val visibleIdentity = remoteVideoTracks[predecessorInfo.trackKey]?.let {
            ConsumerGenerationIdentity(it.id, it.consumerGeneration)
        }
        if (visibleIdentity != predecessor) return false

        successorInfo.lifecycleRole = ConsumerGenerationLifecycleRole.CURRENT
        successorInfo.plannedResetCompleted = true
        predecessorInfo.lifecycleRole = ConsumerGenerationLifecycleRole.DISPLACED
        remoteVideoTracks[successorInfo.trackKey] = VideoTrackWrapper(
            id = successor.consumerId,
            userId = successorInfo.trackKey,
            isLocal = false,
            track = videoTrack,
            consumerGeneration = successor.generation,
        )
        return true
    }

    private suspend fun rollbackStagedConsumer(
        successor: ConsumerGenerationIdentity,
        predecessor: ConsumerGenerationIdentity,
        producerId: String,
        handoffRequestId: String,
    ): Boolean = withContext(NonCancellable) {
        consumers[successor.consumerId]?.let { info ->
            if (info.generation == successor.generation) {
                removeConsumer(
                    successor.consumerId,
                    info,
                    closeConsumer = true,
                    notifyServer = false,
                )
            }
        }
        val confirmed = socketManager?.let {
            abortServerConsumerHandoffAndConfirm(
                requestId = handoffRequestId,
                producerId = producerId,
                predecessorConsumerId = predecessor.consumerId,
                socket = it,
            )
        } ?: false
        restoreDisplacedPredecessor(predecessor)
        confirmed
    }

    private fun restoreDisplacedPredecessor(predecessor: ConsumerGenerationIdentity) {
        val info = consumers[predecessor.consumerId] ?: return
        if (info.generation == predecessor.generation) {
            info.lifecycleRole = ConsumerGenerationLifecycleRole.CURRENT
        }
    }

    private suspend fun retirePromotedPredecessor(
        predecessor: ConsumerGenerationIdentity,
    ): Boolean {
        val confirmed = socketManager?.let {
            closeServerConsumerGenerationAndConfirm(predecessor.consumerId, it)
        } ?: false
        consumers[predecessor.consumerId]?.let { info ->
            if (info.generation == predecessor.generation) {
                removeConsumer(
                    predecessor.consumerId,
                    info,
                    closeConsumer = true,
                    notifyServer = false,
                )
            }
        }
        return confirmed
    }

    private fun markPlannedConsumerResetCompleted(identity: ConsumerGenerationIdentity) {
        val info = consumers[identity.consumerId] ?: return
        if (info.generation == identity.generation) {
            info.plannedResetCompleted = true
        }
    }

    private fun emitPlannedConsumerResetOutcome(
        outcome: PlannedWebcamConsumerResetOutcome,
        producerId: String,
        predecessorId: String,
        successorId: String?,
        attempt: Int,
        startedAtMs: Long,
    ) {
        val elapsedMs = maxOf(0L, consumerResetMonotonicMs() - startedAtMs)
        debugLog(
            "[WebRTC][consumer-reset] outcome=${outcome.rawValue} " +
                "producerId=${producerId} predecessorId=${predecessorId} " +
                "successorId=${successorId ?: "-"} attempt=${attempt} " +
                "elapsedMs=${elapsedMs} visibleInterruptionMs=unmeasured"
        )
    }

    private fun removeConsumer(
        consumerId: String,
        info: ConsumerInfo,
        closeConsumer: Boolean,
        notifyServer: Boolean = true
    ) {
        val expectedIdentity = ConsumerGenerationIdentity(
            consumerId = consumerId,
            generation = info.generation,
        )
        val currentIdentity = consumers[consumerId]?.let {
            ConsumerGenerationIdentity(
                consumerId = consumerId,
                generation = it.generation,
            )
        }
        if (
            !ConsumerGenerationRemovalPolicy.ownsConsumerSlot(
                expected = expectedIdentity,
                current = currentIdentity,
            ) || consumers[consumerId]?.consumer !== info.consumer
        ) {
            return
        }

        VideoTrackLedger.recordClosed(info.consumer)
        if (closeConsumer) {
            info.consumer.close()
            if (notifyServer) {
                socketManager?.closeConsumer(consumerId)
            }
        }
        consumers.remove(consumerId)
        if (plannedConsumerResetCandidates.remove(consumerId) != null) {
            wakePlannedConsumerResetCoordinator()
        }
        videoFreezeStats.remove(consumerId)
        remoteConsumerPreferenceSignatures.remove(consumerId)
        remoteConsumerLayerPreferenceUnsupportedIds.remove(consumerId)
        remoteConsumerPreferenceInFlightIds.remove(consumerId)
        cancelFirstDecodedVideoFrameObservation(expectedIdentity)

        val key = if (info.trackKey.isEmpty()) info.userId else info.trackKey
        if (info.kind == "video" && key.isNotEmpty()) {
            val currentTrackIdentity = remoteVideoTracks[key]?.let {
                ConsumerGenerationIdentity(
                    consumerId = it.id,
                    generation = it.consumerGeneration,
                )
            }
            if (ConsumerGenerationRemovalPolicy.ownsTrackSlot(
                    expected = expectedIdentity,
                    current = currentTrackIdentity,
                )
            ) {
                remoteVideoTracks.removeValue(forKey = key)
            }
        }
    }

    private fun cancelFirstDecodedVideoFrameObservation(
        identity: ConsumerGenerationIdentity,
    ) {
        firstDecodedVideoFrameObservers.remove(identity)?.cancel()
        firstDecodedVideoFrameSignals.remove(identity)?.cancel()
    }

    internal suspend fun applyRemoteConsumerBandwidthPolicy(
        focusedUserIds: skip.lib.Set<String>,
        visibleUserIds: skip.lib.Set<String>,
        connectionQuality: ConnectionQuality,
        videoQuality: VideoQuality,
        receiveVideo: Boolean = true,
        pausesUnseen: Boolean = false,
        dataSaver: Boolean = false,
    ) = withContext(Dispatchers.Main.immediate) {
        remoteConsumerPreferenceRetryJob?.cancel()
        remoteConsumerPreferenceRetryJob = null
        remoteConsumerPreferencePolicyRevision += 1
        val policyRevision = remoteConsumerPreferencePolicyRevision
        remoteVideoReceiveEnabled = receiveVideo
        remoteReceiveDataSaver = dataSaver
        pausesUnseenWebcams = pausesUnseen
        wakePlannedConsumerResetCoordinator()
        val socket = socketManager ?: return@withContext

        val shouldReceiveVideo = receiveVideo
        val consumerSnapshot = consumers.toList().filter {
            it.second.lifecycleRole.acceptsPeriodicControls
        }
        val consumerTransitionInProgress = consumers.values.any {
            !it.lifecycleRole.acceptsPeriodicControls
        }
        val emergencyKeepWebcamUserId: String? =
            if (connectionQuality == ConnectionQuality.emergency) {
                val webcamInfos = consumers.values
                    .filter { it.kind == "video" && it.type == ProducerType.webcam.rawValue }
                    .sortedBy { it.userId }
                webcamInfos.firstOrNull { focusedUserIds.contains(it.userId) }?.userId
                    ?: webcamInfos.firstOrNull { visibleUserIds.contains(it.userId) }?.userId
            } else {
                null
            }
        for (info in consumers.values) {
            if (info.kind != "video" || info.type != ProducerType.webcam.rawValue) continue
            info.isAdaptivelyPaused = remoteConsumerPreference(
                info = info,
                focusedUserIds = focusedUserIds,
                visibleUserIds = visibleUserIds,
                emergencyKeepWebcamUserId = emergencyKeepWebcamUserId,
                connectionQuality = connectionQuality,
                videoQuality = videoQuality,
                receiveVideo = shouldReceiveVideo,
            )?.paused ?: false
        }
        val pendingUpdates = mutableListOf<PendingRemoteConsumerPreferenceUpdate>()
        var skippedInFlightConsumer = false
        for ((consumerId, info) in consumerSnapshot) {
            if (consumers[consumerId]?.lifecycleRole?.acceptsPeriodicControls != true) continue
            val preference = remoteConsumerPreference(
                info = info,
                focusedUserIds = focusedUserIds,
                visibleUserIds = visibleUserIds,
                emergencyKeepWebcamUserId = emergencyKeepWebcamUserId,
                connectionQuality = connectionQuality,
                videoQuality = videoQuality,
                receiveVideo = shouldReceiveVideo,
            ) ?: continue
            if (remoteConsumerPreferenceInFlightIds.contains(consumerId)) {
                skippedInFlightConsumer = true
                continue
            }

            val previousSignature = remoteConsumerPreferenceSignatures[consumerId]
            val effectivePreference =
                if (remoteConsumerLayerPreferenceUnsupportedIds.contains(consumerId)) {
                    preference.withoutLayerPreference
                } else {
                    preference
                }
            val signature = effectivePreference.signature
            if (previousSignature == signature) continue

            pendingUpdates.add(
                PendingRemoteConsumerPreferenceUpdate(
                    consumerId = consumerId,
                    consumerGeneration = info.generation,
                    policyRevision = policyRevision,
                    effectivePreference = effectivePreference,
                    previousSignature = previousSignature,
                    signature = signature,
                    urgency = remoteConsumerPreferenceUrgency(
                        info = info,
                        preference = effectivePreference,
                        focusedUserIds = focusedUserIds,
                        visibleUserIds = visibleUserIds,
                    ),
                ),
            )
        }

        val updatesToSend = pendingUpdates
            .sortedWith(
                compareByDescending<PendingRemoteConsumerPreferenceUpdate> { it.urgency }
                    .thenBy { it.consumerId },
            )
            .take(MAX_REMOTE_CONSUMER_PREFERENCE_UPDATES_PER_CYCLE)
        if (
            pendingUpdates.size > updatesToSend.size ||
            skippedInFlightConsumer ||
            consumerTransitionInProgress
        ) {
            scheduleRemoteConsumerPreferenceRetry(
                focusedUserIds = focusedUserIds,
                visibleUserIds = visibleUserIds,
                connectionQuality = connectionQuality,
                videoQuality = videoQuality,
                expectedPolicyRevision = policyRevision,
            )
        }

        for ((index, update) in updatesToSend.withIndex()) {
            if (index > 0) {
                delay(REMOTE_CONSUMER_PREFERENCE_EMIT_SPACING_MS)
            }
            if (remoteConsumerPreferencePolicyRevision != policyRevision) {
                return@withContext
            }

            val consumerId = update.consumerId
            val currentInfo = consumers[consumerId]
            if (
                currentInfo == null ||
                currentInfo.generation != update.consumerGeneration ||
                update.policyRevision != policyRevision ||
                !currentInfo.lifecycleRole.acceptsPeriodicControls
            ) continue
            remoteConsumerPreferenceInFlightIds.add(consumerId)
            try {
                socket.setConsumerPreferences(
                    consumerId = consumerId,
                    spatialLayer = update.effectivePreference.spatialLayer,
                    temporalLayer = update.effectivePreference.temporalLayer,
                    priority = update.effectivePreference.priority,
                    paused = update.effectivePreference.paused,
                    requestKeyFrame = update.previousSignature != null && !update.effectivePreference.paused,
                )
                recordAppliedRemoteConsumerPreference(
                    preference = update.effectivePreference,
                    signature = update.signature,
                    consumerId = consumerId,
                    consumerGeneration = update.consumerGeneration,
                    policyRevision = update.policyRevision,
                )
            } catch (error: Throwable) {
                if (isConsumerControlRateLimitError(error)) {
                    scheduleRemoteConsumerPreferenceRetry(
                        focusedUserIds = focusedUserIds,
                        visibleUserIds = visibleUserIds,
                        connectionQuality = connectionQuality,
                        videoQuality = videoQuality,
                        expectedPolicyRevision = policyRevision,
                    )
                    continue
                }

                if (update.effectivePreference.hasLayerPreference && isUnsupportedConsumerLayerPreferenceError(error)) {
                    val fallbackInfo = consumers[consumerId]
                    if (
                        remoteConsumerPreferencePolicyRevision != policyRevision ||
                        fallbackInfo == null ||
                        fallbackInfo.generation != update.consumerGeneration ||
                        !fallbackInfo.lifecycleRole.acceptsPeriodicControls
                    ) continue
                    remoteConsumerLayerPreferenceUnsupportedIds.add(consumerId)
                    val fallbackPreference = update.effectivePreference.withoutLayerPreference
                    try {
                        socket.setConsumerPreferences(
                            consumerId = consumerId,
                            spatialLayer = fallbackPreference.spatialLayer,
                            temporalLayer = fallbackPreference.temporalLayer,
                            priority = fallbackPreference.priority,
                            paused = fallbackPreference.paused,
                            requestKeyFrame = update.previousSignature != null && !fallbackPreference.paused,
                        )
                        recordAppliedRemoteConsumerPreference(
                            preference = fallbackPreference,
                            signature = fallbackPreference.signature,
                            consumerId = consumerId,
                            consumerGeneration = update.consumerGeneration,
                            policyRevision = update.policyRevision,
                        )
                    } catch (fallbackError: Throwable) {
                        if (isConsumerControlRateLimitError(fallbackError)) {
                            scheduleRemoteConsumerPreferenceRetry(
                                focusedUserIds = focusedUserIds,
                                visibleUserIds = visibleUserIds,
                                connectionQuality = connectionQuality,
                                videoQuality = videoQuality,
                                expectedPolicyRevision = policyRevision,
                            )
                            continue
                        }
                        debugLog("[WebRTC] Failed to apply fallback consumer bandwidth policy: ${fallbackError}")
                    }
                    continue
                }
                debugLog("[WebRTC] Failed to apply consumer bandwidth policy: ${error}")
            } finally {
                remoteConsumerPreferenceInFlightIds.remove(consumerId)
            }
        }
    }

    private fun remoteConsumerPreference(
        info: ConsumerInfo,
        focusedUserIds: skip.lib.Set<String>,
        visibleUserIds: skip.lib.Set<String>,
        emergencyKeepWebcamUserId: String?,
        connectionQuality: ConnectionQuality,
        videoQuality: VideoQuality,
        receiveVideo: Boolean,
    ): RemoteConsumerPreference? {
        if (info.kind == "audio") {
            return RemoteConsumerPreference(
                spatialLayer = null,
                temporalLayer = null,
                priority = 255,
                paused = false,
            )
        }

        if (info.kind != "video") return null

        if (!receiveVideo) {
            return RemoteConsumerPreference(
                spatialLayer = 0,
                temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                priority = 8,
                paused = true,
            )
        }

        if (info.type == ProducerType.screen.rawValue) {
            val temporalLayer = when (connectionQuality) {
                ConnectionQuality.emergency -> 1
                ConnectionQuality.poor -> 1
                else -> 2
            }
            return RemoteConsumerPreference(
                spatialLayer = 0,
                temporalLayer = temporalLayer,
                priority = 240,
                paused = false,
            )
        }

        if (info.type != ProducerType.webcam.rawValue) return null

        val isFocused = focusedUserIds.contains(info.userId)
        val isVisible = isFocused || visibleUserIds.contains(info.userId)
        val isEmergency = connectionQuality == ConnectionQuality.emergency
        val emergencyKeepVideo = isEmergency && emergencyKeepWebcamUserId == info.userId
        val isPoor = isEmergency || connectionQuality == ConnectionQuality.poor
        val isFair = connectionQuality == ConnectionQuality.fair

        val isReducedReceive = DataSaverPolicy.reducesReceive(
            isLowQuality = videoQuality == VideoQuality.low,
            dataSaverOn = remoteReceiveDataSaver,
        )
        val isConstrained = isPoor || isFair || isReducedReceive

        if (isEmergency && !emergencyKeepVideo) {
            return RemoteConsumerPreference(
                spatialLayer = 0,
                temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                priority = 8,
                paused = true,
            )
        }

        if (!isVisible && (isPoor || isReducedReceive || pausesUnseenWebcams)) {
            return RemoteConsumerPreference(
                spatialLayer = 0,
                temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                priority = 8,
                paused = true,
            )
        }

        if (isFocused) {
            return RemoteConsumerPreference(
                spatialLayer = if (isEmergency) 0 else if (isConstrained) 1 else 2,
                temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                priority = if (isEmergency) 145 else if (isConstrained) 150 else 180,
                paused = false,
            )
        }

        if (isVisible) {
            return RemoteConsumerPreference(
                spatialLayer = if (isConstrained) 0 else 1,
                temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
                priority = if (isEmergency) 70 else if (isConstrained) 80 else 105,
                paused = false,
            )
        }

        return RemoteConsumerPreference(
            spatialLayer = 0,
            temporalLayer = WebcamTemporalLayerPolicy.receiveTemporalLayer,
            priority = 35,
            paused = false,
        )
    }
    private var socketManager: SocketIOManager? = null

    private var peerConnectionFactory: PeerConnectionFactory? = null

    private val eglBase: EglBase = VideoRendererShared.eglBase
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var audioSource: AudioSource? = null
    private var videoCapturer: VideoCapturer? = null
    @Volatile private var cameraCapture: CaptureSession? = null
    private var isWebcamCaptureActive = false
    @Volatile private var activeWebcamCaptureProfile: WebcamCaptureProfile? = null
    internal val currentCameraFacing: LocalCameraFacing
        get() = if (localVideoEnabled) activeCameraFacing else requestedCameraFacing
    private var activeCameraFacing: LocalCameraFacing = LocalCameraFacing.front
    private var preferredCameraFacing: LocalCameraFacing? = null
    private val requestedCameraFacing: LocalCameraFacing
        get() = preferredCameraFacing ?: activeCameraFacing
    private var cachedCameraCapability: Pair<String, CameraCaptureCapability>? = null
    private var localVideoTrack: VideoTrack? = null
    private var localAudioTrack: AudioTrack? = null
    private var localAudioTrackSequence = 0
    private var localVideoTrackSequence = 0
    private var screenVideoTrackSequence = 0
    private var currentVideoQuality: VideoQuality = VideoQuality.standard
    private var currentLocalBandwidthQuality: ConnectionQuality = ConnectionQuality.unknown
    private var configuredCameraWidth = 1_280
    private var configuredCameraHeight = 720
    private var configuredCameraFrameRate = 30
    private var configuredCameraMaxBitrateBps = 1_650_000
    private var configuredCameraContentHint = "motion"
    private var configuredCameraDegradationPreference = "maintain-framerate"
    private var configuredScreenMaxWidth = 3_840
    private var configuredScreenMaxHeight = 2_160
    private var configuredScreenFrameRate = 24
    private var configuredScreenMaxBitrateBps = 2_500_000
    private var configuredScreenContentHint = "detail"
    private var configuredScreenDegradationPreference = "maintain-resolution"
    private var webcamProducerTopology: WebcamProducerTopology = WebcamProducerTopology.other
    private var webcamReceiverCapacityRoomId: String? = null
    private var webcamReceiverCapacityAuthorityAvailable = false
    private var webcamReceiverCapacityProofCache = WebcamReceiverCapacityProofCache()
    private var webcamTopologyTransitionState = WebcamTopologyTransitionState.initial()
    private var pendingWebcamTopologyCommand: WebcamTopologyReplacementCommand? = null
    private val webcamTopologyScope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    private var webcamTopologyCommandJob: Job? = null
    private var webcamTopologyWakeJob: Job? = null
    private var webcamTopologyControlGeneration = 0
    private val intentionalLocalVideoProducerCloseIds: MutableSet<String> = mutableSetOf()
    private val intentionalLocalAudioProducerCloseIds: MutableSet<String> = mutableSetOf()
    private val audioStartGate = SingleFlightGate()
    private val videoStartGate = SingleFlightGate()
    private val transportConnectScope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    @Volatile private var lastWebcamProducerSignalingError: Throwable? = null
    private val intentionalLocalScreenProducerCloseIds: MutableSet<String> = mutableSetOf()
    @Volatile private var lastScreenProducerSignalingError: Throwable? = null
    @Volatile private var screenProduceSignalCount = 0
    private var audioProducerBandwidthQuality: ConnectionQuality = ConnectionQuality.unknown
    private var videoProducerBandwidthQuality: ConnectionQuality = ConnectionQuality.unknown
    private var videoProducerBandwidthSignature: String? = null
    private var lastWebcamProduceUsedSingleLayerFallback = false
    private var screenProducerBandwidthQuality: ConnectionQuality = ConnectionQuality.unknown
    private var screenProducerBandwidthSignature: String? = null
    private var selectedAudioOutputDeviceId: String? = null
    private var selectedAudioInputDeviceId: String? = null
    private var audioDeviceCallback: AudioDeviceCallback? = null
    private var communicationDeviceChangedListener: AudioManager.OnCommunicationDeviceChangedListener? = null
    private var audioDeviceModule: JavaAudioDeviceModule? = null
    private var callAudioFocus: CallAudioFocus? = null
    private var isCallAudioModeActive = false
    private var localAudioTargetEnabled = false

    private var localAudioMuteIntentGeneration = 0

    private var localVideoOffIntentGeneration = 0
    private var cameraWaitsEnded: CompletableDeferred<Unit>? = null
    private val cameraReturnScope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    private var cameraReturnJob: Job? = null
    private var personCameBack = CompletableDeferred<Unit>()
    private var bluetoothConnectPermissionRequestToken: PermissionHelper.PermissionRequestToken? = null

    internal var routeOwnerOverride: AudioRouteOwner? = null
    private val routeOwner: AudioRouteOwner
        get() = routeOwnerOverride ?: AudioRouteOwner.shared
    private var routeOwnerAttached = false
    private var lastPublishedRouteId: String = ""
    private var lastRouteOptionIds: List<String> = emptyList()
    private var lastRouteDeviceIds: Set<String> = emptySet()
    private var pendingRouteChangeReason: AudioRouteChangeReason? = null
    private var pendingRouteChangePreviousId: String = ""
    private var ownCommunicationDeviceRequestAtMs = -1L
    private var bluetoothAccessDeniedOnce = false
    private var inFlightTokenSequence = 0L
    private var audioStartOrEnableOwner = 0L
    private val audioStartOrEnableInFlight: Boolean get() = audioStartOrEnableOwner != 0L
    private var audioRouteReapplyOwner = 0L
    private var delayedAudioRouteReapplyRunnable: Runnable? = null
    private var lastAudioRouteReapplyAtMs = 0L
    private var audioRouteChangeNotificationOwner = 0L
    private var audioCaptureRestartOwner = 0L
    private var audioCaptureReassertionGeneration = 0
    private var lastAppliedAudioRouteSignature: String? = null
    private var audioRouteMismatchSignature: String? = null
    private var audioRouteMismatchReapplyAttempts = 0
    private var audioBandwidthRefreshOwner = 0L
    private val audioBandwidthRefreshInFlight: Boolean get() = audioBandwidthRefreshOwner != 0L
    private var audioProducerRouteRecoveryOwner = 0L
    private val audioProducerRouteRecoveryInFlight: Boolean get() = audioProducerRouteRecoveryOwner != 0L
    private var requestedMicrophoneBandwidthQuality: ConnectionQuality = ConnectionQuality.unknown
    private var microphoneBandwidthRefreshPending = false
    private var audioNoiseSuppressionChangeOwner = 0L
    private val audioNoiseSuppressionChangeInFlight: Boolean get() = audioNoiseSuppressionChangeOwner != 0L
    private var pendingNoiseSuppression: Boolean? = null
    private var videoBandwidthRefreshOwner = 0L
    private val videoBandwidthRefreshInFlight: Boolean get() = videoBandwidthRefreshOwner != 0L
    private var screenBandwidthRefreshOwner = 0L
    private val screenBandwidthRefreshInFlight: Boolean get() = screenBandwidthRefreshOwner != 0L
    private var mediaPublishSettingsRevision = 0
    private var videoSettingsRefreshPending = false
    private var lastAppliedLocalBandwidthSignature: String? = null
    private val screenShareTemporalLayerCount: Int
        get() = if (configuredScreenContentHint == "motion") 3 else 2
    private val audioRouteRecoveryScope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())

    private val cameraFacings: CameraFacingCatalog by lazy {
        CameraFacingCatalog.system(ProcessInfo.processInfo.androidContext).also { catalog ->
            catalog.onChanged = { onCameraFacingsChanged?.invoke() }
        }
    }

    internal fun prewarmMediaStack() {
        cameraFacings
        if (mediaStackPrewarmStarted || peerConnectionFactory != null) return
        mediaStackPrewarmStarted = true
        Thread {
            val startedAt = System.nanoTime()
            try {
                ensureAndroidMediaStack(ProcessInfo.processInfo.androidContext)
                NativePerformanceDiagnostics.timingAlways(
                    "webrtc_media_stack_prewarm",
                    startedAt,
                    "configured=${peerConnectionFactory != null}"
                )
                NativePerformanceDiagnostics.memory("after_webrtc_prewarm")
            } catch (error: Throwable) {
                debugLog("[WebRTC] Media stack prewarm failed: ${error}")
            }
        }.apply {
            name = "ConclaveWebRTCPrewarm"
            isDaemon = true
            start()
        }
    }

    private data class WebcamCaptureProfile(
        val width: Int,
        val height: Int,
        val fps: Int,
    )

    private data class WebcamEncodingSpec(
        val rid: String,
        val scaleResolutionDownBy: Double,
        val maxBitrateBps: Int,
    )

    private data class ScreenShareEncodingCap(
        val maxBitrateBps: Int,
        val maxFramerate: Int,
        val maxWidth: Int,
        val maxHeight: Int,
    )

    private data class ScreenShareCaptureProfile(
        val width: Int,
        val height: Int,
        val maxFramerate: Int,
    )

    private var screenCapturer: VideoCapturer? = null
    @Volatile private var screenCapture: CaptureSession? = null
    private var screenVideoSource: VideoSource? = null
    private var screenSurfaceTextureHelper: SurfaceTextureHelper? = null
    private var screenVideoTrack: VideoTrack? = null

    internal fun configure(socketManager: SocketIOManager, rtpCapabilities: RtpCapabilities, iceServersJSON: String?) {
        val startedAt = System.nanoTime()
        configurationGeneration += 1
        endCameraWaits()
        releaseUnpublishedCaptures()
        plannedConsumerResetCoordinatorJob?.cancel()
        plannedConsumerResetCandidates.clear()
        activeConsumerResetRoomId = null
        activeConsumerResetLifecycleGeneration = null
        resetWebcamTopologyControl()
        this.socketManager = socketManager
        this.serverRtpCapabilities = rtpCapabilities
        this.runtimeIceServersJSON = iceServersJSON?.trim()?.takeIf { it.isNotEmpty() }
        disposeRetiredTransportsIfIdle()

        val context = ProcessInfo.processInfo.androidContext
        try {
            ensureAndroidMediaStack(context)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to initialize Android media stack: ${error}")
            this.device = null
            return
        }
        NativePerformanceDiagnostics.timingAlways("webrtc_configure_media_stack", startedAt)

        this.device = null
        deviceLoadJob?.cancel()
        deviceLoadJob = null

        val capabilities = socketManager.routerRtpCapabilitiesJson
        if (capabilities.isNullOrBlank()) {
            debugLog("[WebRTC] Router RTP capabilities JSON unavailable")
            return
        }

        val preferred = RouterCodecSendOrder.preferringVp8(capabilities)
        if (!retiredTransports.isWaitingOnLanes) {
            loadDevice(preferred)
            return
        }
        val generation = configurationGeneration
        deviceLoadJob = transportConnectScope.launch {
            if (!retiredTransports.awaitLanes()) reportTeardownStuck("transport")
            if (generation != configurationGeneration) return@launch
            disposeRetiredTransportsIfIdle()
            loadDevice(preferred)
        }
    }

    private fun loadDevice(capabilities: String) {
        try {
            val loadStartedAt = System.nanoTime()
            device = deviceLoader(capabilities)
            NativePerformanceDiagnostics.timingAlways("webrtc_device_load", loadStartedAt)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to load device capabilities: ${error}")
            device = null
        }
    }

    private suspend fun awaitDeviceLoad() {
        val load = deviceLoadJob ?: return
        val generation = configurationGeneration
        load.join()
        ensureCurrentConfiguration(generation)
    }

    internal suspend fun createTransports() {
        val startedAt = System.nanoTime()
        createSendTransportIfNeeded()
        createReceiveTransport()
        NativePerformanceDiagnostics.timingAlways("webrtc_create_transports_total", startedAt)
    }

    internal suspend fun createReceiveTransport() {
        createReceiveTransportIfNeeded()
    }

    private suspend fun createSendTransportIfNeeded() {
        val existing = sendTransport
        if (existing != null && !existing.isClosed && sendTransportId != null) {
            return
        }

        val startedAt = System.nanoTime()
        awaitDeviceLoad()
        val socket = socketManager ?: throw ErrorException("Socket not configured")
        val device = device ?: throw ErrorException("Device not configured")
        val generation = configurationGeneration

        val producerRequestStartedAt = System.nanoTime()
        val producerTransportParams = socket.createProducerTransport()
        NativePerformanceDiagnostics.timingAlways("webrtc_create_producer_transport_ack", producerRequestStartedAt)
        if (generation != configurationGeneration) {
            throw ErrorException("WebRTC session was replaced")
        }

        val localCreateStartedAt = System.nanoTime()
        val peerConnectionOptions = resolvePeerConnectionOptions()
        val producerIceParameters = encodeJSONString(producerTransportParams.iceParameters)
        val producerIceCandidates = encodeJSONString(producerTransportParams.iceCandidates)
        val producerDtlsParameters = encodeJSONString(producerTransportParams.dtlsParameters)

        val session = SendSessionListener(socket)
        val nextSendTransport = if (peerConnectionOptions != null) {
            device.createSendTransport(
                session,
                producerTransportParams.id,
                producerIceParameters,
                producerIceCandidates,
                producerDtlsParameters,
                null,
                peerConnectionOptions,
                null
            )
        } else {
            device.createSendTransport(
                session,
                producerTransportParams.id,
                producerIceParameters,
                producerIceCandidates,
                producerDtlsParameters
            )
        }

        if (generation != configurationGeneration) {
            session.ended.complete(Unit)
            retireTransport(nextSendTransport)
            throw ErrorException("WebRTC session was replaced")
        }

        retireSendTransport()
        sendTransportLaneSequence += 1
        sendSession = session
        sendTransportLane = SendTransportLane("ConclaveSendTransport-$sendTransportLaneSequence")
        sendTransportId = producerTransportParams.id
        sendTransport = nextSendTransport
        NativePerformanceDiagnostics.timingAlways("webrtc_create_send_transport_local", localCreateStartedAt)
        NativePerformanceDiagnostics.timingAlways("webrtc_create_send_transport_total", startedAt)
    }

    private suspend fun createReceiveTransportIfNeeded() {
        val existing = receiveTransport
        if (existing != null && !existing.isClosed && receiveTransportId != null) {
            return
        }

        val startedAt = System.nanoTime()
        awaitDeviceLoad()
        val socket = socketManager ?: throw ErrorException("Socket not configured")
        val device = device ?: throw ErrorException("Device not configured")
        val generation = configurationGeneration

        val consumerRequestStartedAt = System.nanoTime()
        val consumerTransportParams = socket.createConsumerTransport()
        NativePerformanceDiagnostics.timingAlways("webrtc_create_consumer_transport_ack", consumerRequestStartedAt)
        if (generation != configurationGeneration) {
            throw ErrorException("WebRTC session was replaced")
        }

        val localCreateStartedAt = System.nanoTime()
        val peerConnectionOptions = resolvePeerConnectionOptions()
        val consumerIceParameters = encodeJSONString(consumerTransportParams.iceParameters)
        val consumerIceCandidates = encodeJSONString(consumerTransportParams.iceCandidates)
        val consumerDtlsParameters = encodeJSONString(consumerTransportParams.dtlsParameters)

        val nextReceiveTransport = if (peerConnectionOptions != null) {
            device.createRecvTransport(
                this,
                consumerTransportParams.id,
                consumerIceParameters,
                consumerIceCandidates,
                consumerDtlsParameters,
                null,
                peerConnectionOptions,
                null
            )
        } else {
            device.createRecvTransport(
                this,
                consumerTransportParams.id,
                consumerIceParameters,
                consumerIceCandidates,
                consumerDtlsParameters
            )
        }

        if (generation != configurationGeneration) {
            retireTransport(nextReceiveTransport)
            throw ErrorException("WebRTC session was replaced")
        }

        retireTransport(receiveTransport)
        receiveTransportId = consumerTransportParams.id
        receiveTransport = nextReceiveTransport
        NativePerformanceDiagnostics.timingAlways("webrtc_create_receive_transport_local", localCreateStartedAt)
        NativePerformanceDiagnostics.timingAlways("webrtc_create_receive_transport_total", startedAt)
        NativePerformanceDiagnostics.memory("after_webrtc_create_transports")
    }

    /** Throws when the transport was replaced meanwhile, so no caller commits work for a closed session. */
    private suspend fun <T> onSendTransportLane(transport: SendTransport, operation: () -> T): T {
        val lane = sendTransportLane
        if (lane == null || transport !== sendTransport) throw ErrorException("WebRTC session was replaced")
        val result = lane.run(operation)
        if (lane !== sendTransportLane) throw ErrorException("WebRTC session was replaced")
        return result
    }

    /** A caller cancelled mid-ack still gets its producer closed on both ends, since the SFU already registered it. */
    private suspend fun produceOnSendTransportLane(transport: SendTransport, produce: () -> Producer): Producer {
        val lane = sendTransportLane
        val session = sendSession
        var created: Producer? = null
        try {
            val producer = withContext(NonCancellable) {
                onSendTransportLane(transport) {
                    session?.negotiateAudioFirst(transport)
                    produce()
                }.also { producer ->
                    if (lane != null) sendProducerLanes[producer] = lane
                    created = producer
                }
            }
            currentCoroutineContext().ensureActive()
            return producer
        } catch (cancelled: CancellationException) {
            created?.let { orphan ->
                withContext(NonCancellable) {
                    try {
                        socketManager?.closeProducer(orphan.id)
                    } catch (_: Throwable) {
                    }
                }
                closeSendProducer(orphan)
            }
            throw cancelled
        }
    }

    private fun closeSendProducer(producer: Producer?) {
        if (producer == null) return
        val lane = sendProducerLanes.remove(producer) ?: return
        lane.post { producer.close() }
    }

    private fun setSendProducerMaxSpatialLayer(producer: Producer, layers: Int) {
        val lane = sendProducerLanes[producer] ?: return
        lane.post { producer.setMaxSpatialLayer(layers) }
    }

    private fun pauseSendProducer(producer: Producer?) = changeSendProducer(producer) { it.pause() }

    private fun resumeSendProducer(producer: Producer?) = changeSendProducer(producer) { it.resume() }

    private fun changeSendProducer(producer: Producer?, change: (Producer) -> Unit) {
        val target = producer ?: return
        val lane = sendProducerLanes[target] ?: return
        lane.post { if (!target.isClosed) change(target) }
    }

    /** Stats read the send handler, so they skip a sample while the lane has work rather than race it. */
    private val isSendTransportQuiet: Boolean get() = sendTransportLane?.isIdle ?: true

    private fun retireSendTransport(device: Device? = null) {
        val transport = sendTransport
        val lane = sendTransportLane
        endSendSession()
        sendSession = null
        sendTransport = null
        sendTransportLane = null
        if (lane != null) sendProducerLanes.values.removeAll { it === lane }
        retiredTransports.retireAfter(lane, RetiredMediasoup(transport, device)) { transport?.close() }
    }

    /** A queued produce holds tracks and sources without a libwebrtc reference until it reaches the peer connection. */
    private fun releaseAfterSendTransportWork(release: () -> Unit) {
        val lane = sendTransportLane
        if (lane == null) {
            try {
                release()
            } catch (_: Throwable) {
            }
            return
        }
        lane.post(release)
    }

    internal suspend fun restartIce(): Boolean {
        val producerReady = sendTransport != null && sendTransportId != null
        val consumerReady = receiveTransport != null && receiveTransportId != null
        if (!producerReady && !consumerReady) return false

        val producerRestarted = if (producerReady) restartIce(transportKind = "producer") else true
        val consumerRestarted = if (consumerReady) restartIce(transportKind = "consumer") else true
        return producerRestarted && consumerRestarted
    }

    private class RetiredMediasoup(val transport: Transport?, val device: Device?)

    private val retiredTransports = RetiredTransportReaper<RetiredMediasoup>(
        idleDelayMs = RETIRED_TRANSPORT_DISPOSE_DELAY_MS,
        isIdle = { device == null && sendTransport == null && receiveTransport == null && sendTransportLane == null },
        dispose = { retired ->
            try {
                when (val transport = retired.transport) {
                    is SendTransport -> transport.dispose()
                    is RecvTransport -> transport.dispose()
                    else -> {}
                }
                retired.device?.dispose()
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to dispose retired transport: ${error}")
            }
        },
        handler = mainHandler,
    )

    private fun retireTransport(transport: Transport?) {
        if (transport == null) return
        try {
            transport.close()
        } catch (_: Throwable) {
        }
        retiredTransports.retire(RetiredMediasoup(transport, null))
    }

    private fun disposeRetiredTransportsIfIdle() {
        retiredTransports.disposeIfIdle()
    }

    internal suspend fun restartIce(transportKind: String): Boolean {
        val socket = socketManager ?: return false
        try {
            when (transportKind) {
                "producer" -> {
                    val transport = sendTransport ?: return false
                    val transportId = sendTransportId ?: return false
                    val response = socket.restartIce(transport = transportKind, transportId = transportId)
                    val iceParameters = encodeJSONString(response.iceParameters)
                    onSendTransportLane(transport) { transport.restartIce(iceParameters) }
                }
                "consumer" -> {
                    val transport = receiveTransport ?: return false
                    val transportId = receiveTransportId ?: return false
                    val response = socket.restartIce(transport = transportKind, transportId = transportId)
                    if (transport !== receiveTransport) return false
                    transport.restartIce(encodeJSONString(response.iceParameters))
                }
                else -> return false
            }
            debugLog("[WebRTC] ${transportKind} transport ICE restart succeeded")
            return true
        } catch (t: Throwable) {
            debugLog("[WebRTC] ${transportKind} transport ICE restart failed: ${t}")
            return false
        }
    }

    internal suspend fun startProducingAudio() {
        val muteIntentGeneration = localAudioMuteIntentGeneration
        val generation = configurationGeneration
        audioStartGate.run {
            ensureCurrentConfiguration(generation)
            if (localAudioMuteIntentGeneration != muteIntentGeneration) {
                debugLog("[WebRTC] Microphone start cancelled by a mute while joining an in-flight start")
                return@run
            }
            performStartProducingAudio(muteIntentGeneration, generation)
        }
    }

    private suspend fun performStartProducingAudio(muteIntentGeneration: Int, generation: Long) {
        createSendTransportIfNeeded()
        ensureCurrentConfiguration(generation)
        val sendTransport = sendTransport ?: throw ErrorException("Send transport not ready")
        if (hasLocalAudioProducer) {
            if (localAudioMuteIntentGeneration != muteIntentGeneration) return
            setAudioEnabled(true)
            return
        }
        if (audioProducer != null || localAudioTrack != null || audioSource != null) {
            closeSendProducer(audioProducer)
            audioProducer = null
            audioProducerBandwidthQuality = ConnectionQuality.unknown
            audioCaptureReassertionGeneration += 1
            clearLocalAudioCapture()
            localAudioEnabled = false
            localAudioTargetEnabled = false
        }

        ensurePeerConnectionFactory(ProcessInfo.processInfo.androidContext)

        if (!ensureRecordAudioPermission()) {
            throw ErrorException("Microphone permission not granted")
        }
        ensureCurrentConfiguration(generation)
        if (localAudioMuteIntentGeneration != muteIntentGeneration) {

            debugLog("[WebRTC] Microphone start cancelled by a mute before producing")
            return
        }
        localAudioTargetEnabled = true
        val startToken = takeInFlightToken()
        audioStartOrEnableOwner = startToken
        var pendingProducer: Producer? = null
        try {
            configureCallAudioMode(unmuted = true)
            ensureCurrentConfiguration(generation)

            if (audioSource == null) {
                audioSource = peerConnectionFactory?.createAudioSource(microphoneAudioConstraints())
            }

            localAudioTrack = peerConnectionFactory?.createAudioTrack(nextLocalAudioTrackId(), audioSource)
            val audioTrack = localAudioTrack ?: throw ErrorException("Audio track unavailable")
            forceUnmuteMicrophoneCapture()
            audioTrack.setEnabled(true)

            val producedQuality = currentLocalBandwidthQuality
            val producer = produceMicrophoneAudio(sendTransport, audioTrack, producedQuality)
            pendingProducer = producer
            ensureCurrentConfiguration(generation)
            if (
                localAudioMuteIntentGeneration != muteIntentGeneration ||
                audioProducer != null ||
                localAudioTrack !== audioTrack
            ) {
                pendingProducer = null
                audioTrack.setEnabled(false)
                socketManager?.let { socket ->
                    closeUncommittedReplacementProducer(producer, socket, "superseded audio start")
                } ?: closeSendProducer(producer)
                if (localAudioTrack === audioTrack) {
                    clearLocalAudioCapture()
                    audioDeviceModule?.setMicrophoneMute(true)
                    localAudioEnabled = false
                    localAudioTargetEnabled = false
                }
                debugLog("[WebRTC] Dropped microphone producer superseded during its acknowledgement: ${producer.id}")
                return
            }
            resumeSendProducer(producer)

            audioProducer = producer
            audioProducerBandwidthQuality = producedQuality
            localAudioEnabled = true
            localAudioTargetEnabled = true
            forceUnmuteMicrophoneCapture()
            audioManager()?.let { manager ->
                applyLocalAudioCaptureState(manager, true)
                scheduleLocalAudioCaptureReassertion(true)
            }
            markMicrophoneProducerUnmuted(producer.id, "audio start")

            if (localAudioMuteIntentGeneration == muteIntentGeneration && audioProducer === producer) {
                notifyLocalAudioEnabled(true)
            }
        } catch (t: Throwable) {
            closeSendProducer(pendingProducer)
            if (generation == configurationGeneration) {
                if (pendingProducer != null && audioProducer === pendingProducer) {
                    audioProducer = null
                }
                clearLocalAudioCapture()
                audioDeviceModule?.setMicrophoneMute(true)
                audioProducerBandwidthQuality = ConnectionQuality.unknown
                localAudioEnabled = false
                localAudioTargetEnabled = false
            }
            throw t
        } finally {
            if (generation == configurationGeneration) {
                if (audioStartOrEnableOwner == startToken) audioStartOrEnableOwner = 0L
                runPendingMicrophoneChanges()
            }
        }
    }

    internal suspend fun startProducingVideo() {
        val offIntentGeneration = localVideoOffIntentGeneration
        val generation = configurationGeneration
        videoStartGate.run {
            ensureCurrentConfiguration(generation)
            if (localVideoOffIntentGeneration != offIntentGeneration) {
                debugLog("[WebRTC] Camera start cancelled by a camera-off while joining an in-flight start")
                return@run
            }
            performStartProducingVideo(offIntentGeneration, generation)
        }
    }

    private suspend fun performStartProducingVideo(offIntentGeneration: Int, generation: Long) {
        createSendTransportIfNeeded()
        ensureCurrentConfiguration(generation)
        val sendTransport = sendTransport ?: throw ErrorException("Send transport not ready")
        if (hasLocalVideoProducer) {
            if (localVideoOffIntentGeneration != offIntentGeneration) return
            setVideoEnabled(true)
            return
        }
        if (
            videoProducer != null ||
            localVideoTrack != null ||
            localVideoTrackWrapper != null ||
            videoSource != null
        ) {
            clearLocalWebcamCaptureState(notifyLocalState = false)
        }
        ensurePeerConnectionFactory(ProcessInfo.processInfo.androidContext)

        if (!ensureCameraPermission()) {
            throw ErrorException("Camera permission not granted")
        }
        ensureCurrentConfiguration(generation)

        var pendingProducer: Producer? = null
        var ownedCapture: CaptureSession? = null
        var pendingHelper: SurfaceTextureHelper? = null
        val claim = cameraClaim(generation, offIntentGeneration)
        try {
            if (!holdsCapture(claim)) return
            releasePreJoinCameraPreview()
            if (!holdsCapture(claim)) {
                ensureCurrentConfiguration(generation)
                return
            }
            var camera = cameraToOpen()
            while (true) {
                val wait = awaitCaptureDeviceFree(claim, CaptureTeardown.camera, "camera", camera?.first)
                if (wait == CaptureDeviceWait.stale || !holdsCapture(claim)) {
                    ensureCurrentConfiguration(generation)
                    debugLog("[WebRTC] Camera start cancelled by a camera-off before producing")
                    return
                }
                if (wait == CaptureDeviceWait.free && pendingHelper == null && surfaceTextureHelper == null) {
                    pendingHelper = createCaptureHelper(CaptureTeardown.camera, "CaptureThread")
                    if (!holdsCapture(claim)) {
                        ensureCurrentConfiguration(generation)
                        debugLog("[WebRTC] Camera start cancelled by a camera-off while its texture helper was created")
                        return
                    }
                }
                val desired = cameraToOpen()
                if (desired == camera) {
                    if (wait == CaptureDeviceWait.busy) failCaptureDeviceBusy(CaptureTeardown.camera, "camera")
                    break
                }
                camera = desired
            }

            if (videoCapturer == null && camera != null) {
                val opening = CaptureSession()
                cameraCapture = opening
                ownedCapture = opening
                val opened = openCameraCapturer(ProcessInfo.processInfo.androidContext, camera.first, cameraEvents(opening))
                opening.capturer = opened
                videoCapturer = opened
                if (opened != null) {
                    opening.cameraName = camera.first
                    activeCameraFacing = camera.second
                    preferredCameraFacing = null
                }
            } else {
                ownedCapture = cameraCapture
            }
            val capture = ownedCapture
            pendingHelper?.let {
                surfaceTextureHelper = it
                pendingHelper = null
            }
            val capturer = videoCapturer ?: throw ErrorException("No camera capturer")
            val textureHelper = surfaceTextureHelper ?: throw ErrorException("Camera texture helper unavailable")
            videoSource = peerConnectionFactory?.createVideoSource(false)
            val source = videoSource ?: throw ErrorException("Video source unavailable")
            capturer.initialize(
                textureHelper,
                ProcessInfo.processInfo.androidContext,
                SessionCapturerObserver(source.capturerObserver) { capture != null && cameraCapture === capture },
            )
            startWebcamCapture(capturer, "start")

            localVideoTrack = peerConnectionFactory?.createVideoTrack(nextLocalVideoTrackId(), source)
            val videoTrack = localVideoTrack ?: throw ErrorException("Video track unavailable")
            videoTrack.setEnabled(true)

            val appData = encodeJSONString(ProducerAppData(type = ProducerType.webcam.rawValue, paused = false))
            val producedQuality = currentLocalBandwidthQuality
            val producedSignature = localVideoBandwidthSignature(currentVideoQuality, producedQuality)
            val settingsRevision = mediaPublishSettingsRevision
            val producer = produceWebcamVideo(
                sendTransport,
                videoTrack,
                appData,
                producedQuality
            )
            pendingProducer = producer
            ensureCurrentConfiguration(generation)
            if (
                localVideoOffIntentGeneration != offIntentGeneration ||
                videoCapturer !== capturer ||
                videoProducer != null
            ) {
                pendingProducer = null
                closeSendProducer(producer)
                if (cameraCapture === capture) {
                    clearLocalWebcamCaptureState(notifyLocalState = false)
                }
                try {
                    socketManager?.closeProducer(producer.id)
                } catch (error: Throwable) {
                    debugLog("[WebRTC] Failed to notify SFU of a superseded camera producer: ${error}")
                }
                debugLog("[WebRTC] Dropped camera producer superseded during its acknowledgement: ${producer.id}")
                return
            }
            resumeSendProducer(producer)
            setSendProducerMaxSpatialLayer(
                producer,
                WebcamSpatialLayerPolicy.activeLayerCount(webcamMaxSpatialLayer(currentVideoQuality, currentLocalBandwidthQuality)),
            )

            videoProducer = producer
            capture?.published = true
            webcamProducerTopology = if (lastWebcamProduceUsedSingleLayerFallback) {
                WebcamProducerTopology.vp8SingleLayer
            } else {
                WebcamProducerTopology.vp8Simulcast
            }
            videoProducerBandwidthQuality = producedQuality
            videoProducerBandwidthSignature = producedSignature
            val wrapper = VideoTrackWrapper(id = producer.id, userId = "local", isLocal = true, track = videoTrack)
            localVideoTrackWrapper = wrapper
            localVideoEnabled = true
            onLocalVideoEnabledChanged?.invoke(true)
            replayVideoSettingsRefreshIfChangedSince(settingsRevision)
        } catch (t: Throwable) {
            closeSendProducer(pendingProducer)
            if (ownedCapture != null && cameraCapture === ownedCapture) {
                clearLocalWebcamCaptureState(notifyLocalState = false)
            }
            throw t
        } finally {
            pendingHelper?.let { CaptureTeardown.camera.release(null, it) {} }
        }
        if (holdsCapture(claim)) applyCameraFacingChosenDuringStart()
        bringCameraBack()
    }

    internal suspend fun startScreenSharing(consentGrant: Int) {
        val grant = ScreenCaptureManager.grant(consentGrant) ?: throw ErrorException("No screen capture permission")
        if (screenCapture != null) throw ErrorException("Screen capture is already starting or active")
        val data = grant.intent
        val generation = configurationGeneration
        val capture = CaptureSession(screenGrant = grant)
        screenCapture = capture
        val claim = CaptureClaim(generation, null, capture, capture.ended)
        lastScreenProducerSignalingError = null
        var pendingHelper: SurfaceTextureHelper? = null
        var pendingProducer: Producer? = null
        try {
            createSendTransportIfNeeded()
            ensureScreenCaptureHeld(claim)
            val sendTransport = sendTransport ?: throw ErrorException("Send transport not ready")
            val context = ProcessInfo.processInfo.androidContext
            ensurePeerConnectionFactory(context)
            val availability = awaitCaptureDeviceFree(claim, CaptureTeardown.screen, "screen", null)
            ensureScreenCaptureHeld(claim)
            if (availability == CaptureDeviceWait.busy) failCaptureDeviceBusy(CaptureTeardown.screen, "screen")
            pendingHelper = createCaptureHelper(CaptureTeardown.screen, "ScreenCaptureThread")
            ensureScreenCaptureHeld(claim)

            val capturer = openScreenCapturer(data, object : MediaProjection.Callback() {
                override fun onStop() {
                    applyCaptureCallback(capture, effect = { ScreenCaptureManager.onProjectionStoppedExternally(grant.id) })
                }
            })
            capture.capturer = capturer
            screenCapturer = capturer
            screenSurfaceTextureHelper = pendingHelper
            pendingHelper = null
            screenVideoSource = peerConnectionFactory?.createVideoSource(true)
            val source = screenVideoSource ?: throw ErrorException("Screen source unavailable")
            capturer.initialize(
                screenSurfaceTextureHelper,
                context,
                SessionCapturerObserver(source.capturerObserver) { screenCapture === capture },
            )
            val metrics = context.resources.displayMetrics
            val profile = screenShareCaptureProfile(
                metrics.widthPixels,
                metrics.heightPixels,
                ConnectionQuality.good,
            )

            capturer.startCapture(
                profile.width,
                profile.height,
                profile.maxFramerate,
            )
            applyScreenOutputFormat(currentLocalBandwidthQuality)

            val track = peerConnectionFactory?.createVideoTrack(nextScreenVideoTrackId(), source)
                ?: throw ErrorException("Screen track unavailable")
            track.setEnabled(true)
            screenVideoTrack = track

            val appData = encodeJSONString(ProducerAppData(type = ProducerType.screen.rawValue, paused = false))
            val producedQuality = currentLocalBandwidthQuality
            val producedSignature = localScreenBandwidthSignature(producedQuality)
            val settingsRevision = mediaPublishSettingsRevision
            val producer = produceScreenVideo(sendTransport, track, appData, producedQuality)
            pendingProducer = producer
            ensureCurrentConfiguration(generation)
            if (!holdsCapture(claim)) {
                throw ErrorException("Screen sharing stopped before the SFU acknowledged it")
            }
            resumeSendProducer(producer)
            screenProducer = producer
            capture.published = true
            screenProducerBandwidthQuality = producedQuality
            screenProducerBandwidthSignature = producedSignature
            evaluateWebcamTopologyTransition()
            replayVideoSettingsRefreshIfChangedSince(settingsRevision)
            debugLog("[WebRTC] Screen sharing producer created: ${producer.id}")
        } catch (t: Throwable) {
            val reported = if (holdsCapture(claim)) lastScreenProducerSignalingError ?: t else t
            closeSendProducer(pendingProducer)
            if (screenCapture === capture) releaseScreenCapture()
            if (pendingProducer != null && generation == configurationGeneration) {
                try {
                    socketManager?.closeProducer(pendingProducer.id)
                } catch (error: Throwable) {
                    ScreenShareAndroidLog.warn("produceFence", error)
                }
            }
            if (t is CancellationException) throw t
            ScreenShareAndroidLog.warn("produce", reported)
            throw ErrorException("Screen sharing failed to start: ${reported}", reported)
        } finally {
            pendingHelper?.let { CaptureTeardown.screen.release(null, it) {} }
        }
    }

    private fun ensureScreenCaptureHeld(claim: CaptureClaim) {
        ensureCurrentConfiguration(claim.generation)
        if (!holdsCapture(claim)) throw ErrorException("Screen sharing stopped before capture started")
    }

    private suspend fun produceScreenVideo(
        transport: SendTransport,
        track: VideoTrack,
        appData: String,
        connectionQuality: ConnectionQuality,
    ): Producer {
        val encodings = screenShareEncodings(connectionQuality)
        val producer = produceOnSendTransportLane(transport) {
            val signalsBefore = screenProduceSignalCount
            try {
                transport.produce(
                    this,
                    track as MediaStreamTrack,
                    encodings,
                    null,
                    null,
                    appData,
                )
            } catch (t: Throwable) {
                if (screenProduceSignalCount != signalsBefore) throw t
                ScreenShareAndroidLog.warn("produceRetry", t)
                transport.produce(
                    this,
                    track as MediaStreamTrack,
                    null,
                    null,
                    null,
                    appData,
                )
            }
        }
        return requireRegisteredProducer(producer, "screen")
    }

    private fun applyScreenOutputFormat(connectionQuality: ConnectionQuality) {
        val source = screenVideoSource ?: return
        val metrics = ProcessInfo.processInfo.androidContext.resources.displayMetrics
        try {
            val capture = screenShareCaptureProfile(
                metrics.widthPixels,
                metrics.heightPixels,
                connectionQuality,
            )
            source.adaptOutputFormat(capture.width, capture.height, capture.maxFramerate)
        } catch (t: Throwable) {
            ScreenShareAndroidLog.warn("adaptOutputFormat", t)
        }
    }

    internal suspend fun stopScreenSharing() {
        closeSendProducer(screenProducer)
        screenProducer = null
        screenProducerBandwidthQuality = ConnectionQuality.unknown
        screenProducerBandwidthSignature = null
        evaluateWebcamTopologyTransition()
        releaseScreenCapture()
    }

    private enum class ConsumerRegistrationVisibility {
        CURRENT_VISIBLE,
        STAGED,
    }

    private class ConsumerGenerationRegistrationException(
        cause: Throwable,
        val rollbackAcknowledged: Boolean,
    ) : RuntimeException(cause.message ?: cause.toString(), cause)

    internal suspend fun consumeProducer(
        producerId: String,
        producerUserId: String,
        producerKind: String? = null,
        producerType: String = "webcam",
        preferHighWebcamLayer: Boolean = false,
        initialReceiveConnectionQuality: ConnectionQuality = ConnectionQuality.unknown,
        roomId: String? = null,
        meetingLifecycleGeneration: Int = 0,
    ): Unit = withContext(Dispatchers.Main.immediate) {
        val normalizedRoomId = normalizeConsumerResetRoomId(roomId) ?: ""
        updatePlannedConsumerResetContext(normalizedRoomId, meetingLifecycleGeneration)
        registerConsumerGeneration(
            producerId = producerId,
            producerUserId = producerUserId,
            producerKind = producerKind,
            producerType = producerType,
            preferHighWebcamLayer = preferHighWebcamLayer,
            initialReceiveConnectionQuality = initialReceiveConnectionQuality,
            roomId = normalizedRoomId,
            meetingLifecycleGeneration = meetingLifecycleGeneration,
            visibility = ConsumerRegistrationVisibility.CURRENT_VISIBLE,
            plannedResetCompleted = false,
        )
        Unit
    }

    private suspend fun registerConsumerGeneration(
        producerId: String,
        producerUserId: String,
        producerKind: String?,
        producerType: String,
        preferHighWebcamLayer: Boolean,
        initialReceiveConnectionQuality: ConnectionQuality,
        roomId: String,
        meetingLifecycleGeneration: Int,
        visibility: ConsumerRegistrationVisibility,
        plannedResetCompleted: Boolean,
        plannedHandoffRequestId: String? = null,
        plannedHandoffPredecessorConsumerId: String? = null,
        signalingTimeoutMilliseconds: Int? = null,
    ): ConsumerGenerationIdentity {
        val consumeConfigurationGeneration = configurationGeneration
        val producerClosureGeneration = remoteProducerClosureGenerations[producerId] ?: 0
        createReceiveTransportIfNeeded()
        if (
            configurationGeneration != consumeConfigurationGeneration ||
            (remoteProducerClosureGenerations[producerId] ?: 0) != producerClosureGeneration
        ) {
            throw ErrorException("WebRTC session or remote producer changed while opening the receive transport")
        }
        val socket = socketManager ?: throw ErrorException("Socket not configured")
        val loadedDevice = device ?: throw ErrorException("Device not configured")
        val rtpCapsJson = loadedDevice.getRtpCapabilities().takeIf { it.isNotBlank() }
            ?: throw ErrorException("Receive RTP caps missing")
        val receiveTransport = receiveTransport ?: throw ErrorException("Receive transport missing")
        val receiveTransportId = receiveTransportId ?: throw ErrorException("Receive transport ID missing")

        val initialPreference = initialConsumerPreference(
            producerKind = producerKind,
            producerType = producerType,
            preferHighWebcamLayer = preferHighWebcamLayer,
            initialReceiveConnectionQuality = initialReceiveConnectionQuality,
        )
        val response = try {
            socket.consumeRaw(
                producerId,
                rtpCapsJson,
                receiveTransportId,
                preferredSpatialLayer = initialPreference.spatialLayer,
                preferredTemporalLayer = initialPreference.temporalLayer,
                priority = initialPreference.priority,
                plannedHandoffRequestId = plannedHandoffRequestId,
                plannedHandoffPredecessorConsumerId =
                    plannedHandoffPredecessorConsumerId,
                timeoutMilliseconds = signalingTimeoutMilliseconds,
            )
        } catch (error: Throwable) {
            val rollbackAcknowledged = abortPlannedHandoffIfNeeded(
                requestId = plannedHandoffRequestId,
                producerId = producerId,
                predecessorConsumerId = plannedHandoffPredecessorConsumerId,
                socket = socket,
            )
            throw ConsumerGenerationRegistrationException(
                error,
                rollbackAcknowledged,
            )
        }
        if (
            plannedHandoffRequestId != null &&
            !response.plannedConsumerHandoffRequestId.equals(
                plannedHandoffRequestId,
                ignoreCase = true,
            )
        ) {
            val rollbackAcknowledged = abortPlannedHandoffIfNeeded(
                requestId = plannedHandoffRequestId,
                producerId = producerId,
                predecessorConsumerId = plannedHandoffPredecessorConsumerId,
                socket = socket,
            )
            throw ConsumerGenerationRegistrationException(
                ErrorException("Planned consumer handoff acknowledgement mismatch"),
                rollbackAcknowledged,
            )
        }
        val consumer = try {
            if (
                configurationGeneration != consumeConfigurationGeneration ||
                (remoteProducerClosureGenerations[producerId] ?: 0) != producerClosureGeneration
            ) {
                throw ErrorException("WebRTC session or remote producer changed before creating the consumer")
            }
            receiveTransport.consume(
                this,
                response.id,
                response.producerId,
                response.kind,
                response.rtpParametersJson
            )
        } catch (error: Throwable) {
            val rollbackAcknowledged = rollbackServerConsumerGenerationAndConfirm(
                consumerId = response.id,
                producerId = producerId,
                plannedHandoffRequestId = plannedHandoffRequestId,
                plannedHandoffPredecessorConsumerId =
                    plannedHandoffPredecessorConsumerId,
                socket = socket,
            )
            throw ConsumerGenerationRegistrationException(error, rollbackAcknowledged)
        }
        if (response.kind == "audio") {
            (consumer.track as? AudioTrack)?.setVolume(participantAudioGain(producerUserId))
        }
        val isScreenVideo = producerType == "screen" && response.kind == "video"
        val trackKey = if (isScreenVideo) "${producerUserId}-screen" else producerUserId
        nextConsumerGeneration += 1
        val consumerGeneration = nextConsumerGeneration
        val consumerIdentity = ConsumerGenerationIdentity(
            consumerId = response.id,
            generation = consumerGeneration,
        )
        val videoTrack = if (response.kind == "video") consumer.track as? VideoTrack else null
        val firstFrameSignal = videoTrack?.let { CompletableDeferred<Unit>() }
        val firstFrameObserver = if (videoTrack != null && firstFrameSignal != null) {
            FirstDecodedVideoFrameObserver(videoTrack, firstFrameSignal).also {
                videoTrack.addSink(it)
            }
        } else {
            null
        }
        val isResetEligible = isPlannedConsumerResetEligible(
            kind = response.kind,
            producerType = producerType,
            consumerType = response.consumerType,
            actualVideoCodecMimeType = response.actualVideoCodecMimeType,
            maxSpatialLayer = response.maxSpatialLayer,
        )
        consumers[response.id] = ConsumerInfo(
            consumer = consumer,
            producerId = response.producerId,
            userId = producerUserId,
            kind = response.kind,
            type = producerType,
            generation = consumerGeneration,
            roomId = roomId,
            meetingLifecycleGeneration = meetingLifecycleGeneration,
            createdAtMonotonicMs = consumerResetMonotonicMs(),
            consumerType = response.consumerType,
            actualVideoCodecMimeType = response.actualVideoCodecMimeType,
            maxSpatialLayer = response.maxSpatialLayer,
            isConsumerPaused = response.paused ?: false,
            isProducerPaused = response.producerPaused ?: false,
            isAdaptivelyPaused = false,
            lifecycleRole = if (visibility == ConsumerRegistrationVisibility.CURRENT_VISIBLE) {
                ConsumerGenerationLifecycleRole.CURRENT
            } else {
                ConsumerGenerationLifecycleRole.STAGED
            },
            plannedResetCompleted = plannedResetCompleted || !isResetEligible,
            trackKey = trackKey,
        )

        if (firstFrameSignal != null && firstFrameObserver != null) {
            firstDecodedVideoFrameSignals[consumerIdentity] = firstFrameSignal
            firstDecodedVideoFrameObservers[consumerIdentity] = firstFrameObserver
        }

        if (
            visibility == ConsumerRegistrationVisibility.CURRENT_VISIBLE &&
            response.kind == "video" &&
            producerType == ProducerType.webcam.rawValue
        ) {
            val initialPreference = initialWebcamConsumerPreference(
                preferHighWebcamLayer = preferHighWebcamLayer,
            )
            try {
                socket.setConsumerPreferences(
                    consumerId = response.id,
                    spatialLayer = initialPreference.spatialLayer,
                    temporalLayer = initialPreference.temporalLayer,
                    requestKeyFrame = false
                )
            } catch (_: Throwable) {
            }
        }
        try {
            if (
                configurationGeneration != consumeConfigurationGeneration ||
                (remoteProducerClosureGenerations[producerId] ?: 0) != producerClosureGeneration
            ) {
                throw ErrorException("WebRTC session or remote producer changed before resuming the consumer")
            }
            consumer.resume()
            socket.resumeConsumer(
                response.id,
                response.kind == "video",
                timeoutMilliseconds = signalingTimeoutMilliseconds,
            )
            consumers[response.id]?.let { resumedInfo ->
                if (resumedInfo.generation == consumerGeneration) {
                    resumedInfo.isConsumerPaused = false
                }
            }
        } catch (error: Throwable) {

            consumers[response.id]?.let {
                removeConsumer(response.id, it, closeConsumer = true, notifyServer = false)
            }
            val rollbackAcknowledged = rollbackServerConsumerGenerationAndConfirm(
                consumerId = response.id,
                producerId = producerId,
                plannedHandoffRequestId = plannedHandoffRequestId,
                plannedHandoffPredecessorConsumerId =
                    plannedHandoffPredecessorConsumerId,
                socket = socket,
            )
            throw ConsumerGenerationRegistrationException(error, rollbackAcknowledged)
        }

        if (
            configurationGeneration != consumeConfigurationGeneration ||
            (remoteProducerClosureGenerations[producerId] ?: 0) != producerClosureGeneration
        ) {
            consumers[response.id]?.let {
                removeConsumer(response.id, it, closeConsumer = true, notifyServer = false)
            }
            val error = ErrorException(
                "WebRTC session or remote producer changed while consumer was starting"
            )
            val rollbackAcknowledged = rollbackServerConsumerGenerationAndConfirm(
                consumerId = response.id,
                producerId = producerId,
                plannedHandoffRequestId = plannedHandoffRequestId,
                plannedHandoffPredecessorConsumerId =
                    plannedHandoffPredecessorConsumerId,
                socket = socket,
            )
            throw ConsumerGenerationRegistrationException(error, rollbackAcknowledged)
        }

        if (
            visibility == ConsumerRegistrationVisibility.CURRENT_VISIBLE &&
            response.kind == "video"
        ) {
            val wrapper = VideoTrackWrapper(
                id = response.id,
                userId = trackKey,
                isLocal = false,
                track = videoTrack,
                consumerGeneration = consumerGeneration,
            )
            remoteVideoTracks[trackKey] = wrapper
        }
        if (
            visibility == ConsumerRegistrationVisibility.CURRENT_VISIBLE &&
            response.currentSpatialLayer != null
        ) {
            observePlannedConsumerResetLayer(
                consumerId = response.id,
                roomId = roomId,
                currentSpatialLayer = response.currentSpatialLayer,
            )
        }
        return consumerIdentity
    }

    private suspend fun abortPlannedHandoffIfNeeded(
        requestId: String?,
        producerId: String,
        predecessorConsumerId: String?,
        socket: SocketIOManager,
    ): Boolean = withContext(NonCancellable) {
        if (requestId == null) return@withContext true
        if (predecessorConsumerId == null) return@withContext false
        abortServerConsumerHandoffAndConfirm(
            requestId = requestId,
            producerId = producerId,
            predecessorConsumerId = predecessorConsumerId,
            socket = socket,
        )
    }

    private suspend fun rollbackServerConsumerGenerationAndConfirm(
        consumerId: String,
        producerId: String,
        plannedHandoffRequestId: String?,
        plannedHandoffPredecessorConsumerId: String?,
        socket: SocketIOManager,
    ): Boolean = withContext(NonCancellable) {
        if (
            plannedHandoffRequestId != null &&
            plannedHandoffPredecessorConsumerId != null
        ) {
            return@withContext abortServerConsumerHandoffAndConfirm(
                requestId = plannedHandoffRequestId,
                producerId = producerId,
                predecessorConsumerId =
                    plannedHandoffPredecessorConsumerId,
                socket = socket,
            )
        }
        closeServerConsumerGenerationAndConfirm(consumerId, socket)
    }

    private suspend fun abortServerConsumerHandoffAndConfirm(
        requestId: String,
        producerId: String,
        predecessorConsumerId: String,
        socket: SocketIOManager,
    ): Boolean = withContext(NonCancellable) {
        val identity = PlannedConsumerHandoffAbortIdentity(
            requestId = requestId,
            producerId = producerId,
            predecessorConsumerId = predecessorConsumerId,
        )
        for (attempt in 1..PlannedConsumerHandoffAbortRetryPolicy.maximumAttempts) {
            try {
                socket.abortConsumerHandoffAndWait(
                    requestId = identity.requestId,
                    producerId = identity.producerId,
                    predecessorConsumerId = identity.predecessorConsumerId,
                    timeoutMilliseconds = CONSUMER_RESET_CLOSE_ACK_TIMEOUT_MS,
                )
                return@withContext true
            } catch (_: Throwable) {
                val backoffMs = PlannedConsumerHandoffAbortRetryPolicy
                    .backoffMilliseconds(afterFailedAttempt = attempt)
                    ?: return@withContext false
                delay(backoffMs)
            }
        }
        false
    }

    private suspend fun closeServerConsumerGenerationAndConfirm(
        consumerId: String,
        socket: SocketIOManager,
    ): Boolean = withContext(NonCancellable) {
        try {
            socket.closeConsumerAndWait(
                consumerId,
                timeoutMilliseconds = CONSUMER_RESET_CLOSE_ACK_TIMEOUT_MS,
            )
            true
        } catch (_: Throwable) {
            socket.closeConsumer(consumerId)
            false
        }
    }

    internal fun closeConsumer(producerId: String, userId: String) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { closeConsumer(producerId, userId) }
            return
        }
        if (producerId.isNotEmpty()) {
            remoteProducerClosureGenerations[producerId] =
                (remoteProducerClosureGenerations[producerId] ?: 0) + 1
            invalidatePlannedConsumerResets(producerId)
        }
        if (producerId.isEmpty()) {
            val ids = consumers
                .filterValues { consumerMatchesUser(it, userId) }
                .keys
                .toList()
            ids.forEach { id ->
                val info = consumers[id]
                if (info != null) {
                    removeConsumer(id, info, closeConsumer = true)
                }
            }
        } else {
            val matchingConsumers = consumers
                .filterValues { it.producerId == producerId }
            for ((consumerId, info) in matchingConsumers) {
                removeConsumer(
                    consumerId = consumerId,
                    info = info,
                    closeConsumer = true,
                )
            }
        }

        if (producerId.isEmpty() && userId.isNotEmpty()) {
            remoteVideoTracks.keys
                .filter { trackKeyMatchesUser(it, userId) }
                .toList()
                .forEach { remoteVideoTracks.removeValue(forKey = it) }
        }
    }

    internal fun closeConsumer(consumerId: String) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { closeConsumer(consumerId) }
            return
        }
        val info = consumers[consumerId] ?: return
        removeConsumer(
            consumerId = consumerId,
            info = info,
            closeConsumer = true,
        )
    }

    private fun consumerMatchesUser(info: ConsumerInfo, userId: String): Boolean {
        return trackKeyMatchesUser(info.userId, userId) ||
            trackKeyMatchesUser(info.trackKey, userId)
    }

    private fun trackKeyMatchesUser(trackKey: String, userId: String): Boolean {
        val normalizedTarget = userId.trim()
        val normalizedTrackKey = trackKey.trim()
        if (normalizedTarget.isEmpty() || normalizedTrackKey.isEmpty()) return false
        if (normalizedTarget == normalizedTrackKey) return true

        val screenSuffix = "-${ProducerType.screen.rawValue}"
        val targetIdentity = if (normalizedTarget.endsWith(screenSuffix)) {
            normalizedTarget.dropLast(screenSuffix.length)
        } else {
            normalizedTarget
        }
        val trackIdentity = if (normalizedTrackKey.endsWith(screenSuffix)) {
            normalizedTrackKey.dropLast(screenSuffix.length)
        } else {
            normalizedTrackKey
        }
        if (targetIdentity == trackIdentity) return true

        val targetKey = stableRemoteTrackUserKey(targetIdentity)
        val trackUserKey = stableRemoteTrackUserKey(trackIdentity)
        if (targetKey.isEmpty() || targetKey != trackUserKey) return false
        val targetHasSessionSuffix = targetIdentity.contains("#")
        val trackHasSessionSuffix = trackIdentity.contains("#")
        return !targetHasSessionSuffix || !trackHasSessionSuffix
    }

    internal fun hasAudioConsumer(userIdPrefix: String): Boolean {
        return consumers.values.any { it.kind == "audio" && it.userId.startsWith(userIdPrefix) }
    }

    private val participantAudioGains = mutableMapOf<String, Double>()

    private fun participantAudioGain(userId: String): Double {
        participantAudioGains[userId]?.let { return it }
        return participantAudioGains.entries.firstOrNull { trackKeyMatchesUser(userId, it.key) }?.value ?: 1.0
    }

    internal fun setParticipantAudioGain(userId: String, gain: Double) {
        val clamped = if (gain.isNaN()) 1.0 else gain.coerceIn(0.0, 1.0)
        participantAudioGains[userId] = clamped
        for (info in consumers.values) {
            if (info.kind == "audio" && consumerMatchesUser(info, userId)) {
                (info.consumer.track as? AudioTrack)?.setVolume(clamped)
            }
        }
    }

    internal fun resetParticipantAudioGains() {
        participantAudioGains.clear()
        for (info in consumers.values) {
            if (info.kind == "audio") (info.consumer.track as? AudioTrack)?.setVolume(1.0)
        }
    }

    internal fun setAudioConsumersEnabled(userIdPrefix: String, enabled: Boolean) {
        for (info in consumers.values) {
            if (info.kind != "audio" || !info.userId.startsWith(userIdPrefix)) {
                continue
            }
            (info.consumer.track as? AudioTrack)?.setEnabled(enabled)
        }
    }

    internal suspend fun setAudioEnabled(enabled: Boolean) {
        val previous = localAudioEnabled
        localAudioTargetEnabled = enabled
        if (!enabled) {
            localAudioMuteIntentGeneration += 1
            audioCaptureReassertionGeneration += 1
            audioStartOrEnableOwner = 0L
            pauseSendProducer(audioProducer)
            audioDeviceModule?.setMicrophoneMute(true)
            localAudioTrack?.setEnabled(false)
            localAudioEnabled = false
            notifyLocalAudioEnabled(false)
        }
        val socket = socketManager ?: throw ErrorException("Socket not configured")
        val producer = audioProducer ?: throw ErrorException("Audio producer not ready")
        val generation = configurationGeneration
        val muteIntentGeneration = localAudioMuteIntentGeneration
        val enableToken = if (enabled) takeInFlightToken() else 0L

        try {
            if (enabled) {
                audioStartOrEnableOwner = enableToken
                if (!ensureRecordAudioPermission()) {
                    throw ErrorException("Microphone permission not granted")
                }
                ensureCurrentConfiguration(generation)
                if (localAudioMuteIntentGeneration != muteIntentGeneration ||
                    audioProducer !== producer || !hasUsableProducer(producer)) return
                configureCallAudioMode(unmuted = true)
                forceUnmuteMicrophoneCapture()
                resumeSendProducer(producer)
            } else {
                pauseSendProducer(producer)
                audioDeviceModule?.setMicrophoneMute(true)
            }

            socket.toggleMute(producer.id, paused = !enabled)
            ensureCurrentConfiguration(generation)
            if (localAudioMuteIntentGeneration != muteIntentGeneration ||
                audioProducer !== producer || !hasUsableProducer(producer)) return
            localAudioTrack?.setEnabled(enabled)
            localAudioEnabled = enabled
            localAudioTargetEnabled = enabled
            if (enabled) {
                audioManager()?.let { manager ->
                    applyLocalAudioCaptureState(manager, true)
                    scheduleLocalAudioCaptureReassertion(true)
                }
            }
            notifyLocalAudioEnabled(enabled)
        } catch (error: Throwable) {
            if (generation != configurationGeneration) {
                throw error
            }
            if (localAudioMuteIntentGeneration != muteIntentGeneration ||
                audioProducer !== producer || !hasUsableProducer(producer)) return
            if (!enabled) {

                localAudioTargetEnabled = false
                audioDeviceModule?.setMicrophoneMute(true)
                localAudioTrack?.setEnabled(false)
                localAudioEnabled = false
                notifyLocalAudioEnabled(false)
                debugLog("[WebRTC] Failed to signal audio mute; kept the local mute: ${error}")
                throw error
            }
            if (previous) {
                localAudioTargetEnabled = true
                resumeSendProducer(producer)
                localAudioTrack?.setEnabled(true)
                forceUnmuteMicrophoneCapture()
                configureCallAudioMode(unmuted = true)
            } else {
                localAudioTargetEnabled = false
                pauseSendProducer(producer)
                audioDeviceModule?.setMicrophoneMute(true)
            }
            localAudioTrack?.setEnabled(previous)
            localAudioEnabled = previous
            localAudioTargetEnabled = previous
            notifyLocalAudioEnabled(previous)
            debugLog("[WebRTC] Failed to toggle audio: ${error}")
            throw error
        } finally {
            if (enabled && generation == configurationGeneration) {
                if (audioStartOrEnableOwner == enableToken) audioStartOrEnableOwner = 0L
                runPendingMicrophoneChanges()
            }
        }
    }

    internal fun suspendLocalAudioForRecovery() {
        localAudioMuteIntentGeneration += 1
        localAudioTargetEnabled = false
        audioStartOrEnableOwner = 0L
        audioCaptureReassertionGeneration += 1
        pauseSendProducer(audioProducer)
        audioDeviceModule?.setMicrophoneMute(true)
        localAudioTrack?.setEnabled(false)
        localAudioEnabled = false
        notifyLocalAudioEnabled(false)
    }

    internal suspend fun reassertLocalAudioProducerUnmuted() {
        val socket = socketManager ?: throw ErrorException("Socket not configured")
        val producer = audioProducer ?: throw ErrorException("Audio producer not ready")
        if (!hasLocalAudioProducer || !localAudioEnabled || !localAudioTargetEnabled) return

        val generation = configurationGeneration
        val muteIntentGeneration = localAudioMuteIntentGeneration
        localAudioTargetEnabled = true
        configureCallAudioMode(unmuted = true)
        forceUnmuteMicrophoneCapture()
        localAudioTrack?.setEnabled(true)
        resumeSendProducer(producer)
        socket.toggleMute(producer.id, paused = false)

        ensureCurrentConfiguration(generation)
        if (localAudioMuteIntentGeneration != muteIntentGeneration ||
            audioProducer !== producer || !hasUsableProducer(producer) ||
            !localAudioTargetEnabled) return
        audioManager()?.let { manager ->
            applyLocalAudioCaptureState(manager, true)
            scheduleLocalAudioCaptureReassertion(true)
        }
    }

    internal suspend fun setVideoEnabled(enabled: Boolean) {
        if (!enabled) {
            recordCameraOffIntent()
        }
        val socket = socketManager ?: throw ErrorException("Socket not configured")
        val producer = videoProducer ?: throw ErrorException("Video producer not ready")
        val generation = configurationGeneration
        val offIntentGeneration = localVideoOffIntentGeneration
        val previous = localVideoEnabled

        try {
            if (enabled) {
                if (!ensureCameraPermission()) {
                    throw ErrorException("Camera permission not granted")
                }
                ensureCurrentConfiguration(generation)
                releasePreJoinCameraPreview()

                ensureCurrentConfiguration(generation)
                if (localVideoOffIntentGeneration != offIntentGeneration) return
                if (videoProducer != null && videoProducer !== producer) return
                if (
                    localVideoTrack == null ||
                    localVideoTrackWrapper == null ||
                    videoSource == null ||
                    videoCapturer == null
                ) {
                    throw ErrorException("Video track unavailable")
                }
                if (!localVideoEnabled && cameraCapture?.interrupted != true) {
                    startWebcamCapture(videoCapturer, "restart")
                }
                resumeSendProducer(producer)
            } else {
                pauseSendProducer(producer)
            }

            socket.toggleCamera(producer.id, paused = !enabled)

            ensureCurrentConfiguration(generation)
            if (localVideoOffIntentGeneration != offIntentGeneration ||
                videoProducer !== producer || !hasUsableProducer(producer)) return
            localVideoTrack?.setEnabled(enabled)
            localVideoEnabled = enabled
            localVideoTrackWrapper?.isEnabled = enabled
            evaluateWebcamTopologyTransition()

            if (!enabled) {
                stopWebcamCapture()
            }

            onLocalVideoEnabledChanged?.invoke(enabled)
        } catch (error: Throwable) {

            if (generation != configurationGeneration) throw error
            if (localVideoOffIntentGeneration != offIntentGeneration) return
            if (videoProducer !== producer) {
                if (videoProducer == null) {

                    if (enabled && !previous) stopWebcamCapture()
                    throw error
                }
                return
            }
            if (previous) {
                resumeSendProducer(producer)
            } else {
                pauseSendProducer(producer)
            }
            if (!previous) {
                stopWebcamCapture()
            }
            localVideoTrack?.setEnabled(previous)
            localVideoTrackWrapper?.isEnabled = previous
            localVideoEnabled = previous
            onLocalVideoEnabledChanged?.invoke(previous)
            debugLog("[WebRTC] Failed to toggle video: ${error}")
            throw error
        }
        if (enabled) applyCameraFacingChosenDuringStart()
        if (enabled && !previous) retryPausedCamera()
    }

    internal fun fenceLocalVideoForHold() {
        recordCameraOffIntent()
        localVideoTrack?.setEnabled(false)
        localVideoTrackWrapper?.isEnabled = false
        localVideoEnabled = false
    }

    internal suspend fun suspendLocalVideoForRecovery() {
        recordCameraOffIntent()
        invalidateWebcamReceiverCapacityAuthority()
        pauseSendProducer(videoProducer)
        localVideoTrack?.setEnabled(false)
        localVideoTrackWrapper?.isEnabled = false
        localVideoEnabled = false
        stopWebcamCapture()
        onLocalVideoEnabledChanged?.invoke(false)
    }

    internal suspend fun closeLocalAudioProducer() {
        val socket = socketManager
        val producerId = audioProducer?.id ?: return

        closeLocalMedia(
            kind = "audio",
            type = ProducerType.webcam.rawValue,
            producerId = producerId
        )

        try {
            socket?.closeProducer(producerId)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to notify SFU of closed audio producer: ${error}")
        }
    }

    internal suspend fun closeLocalVideoProducer() {

        recordCameraOffIntent()
        val socket = socketManager
        val producerId = videoProducer?.id
        if (producerId == null) {
            clearLocalWebcamCaptureState()
            return
        }

        resetWebcamTopologyControl()

        closeLocalMedia(
            kind = "video",
            type = ProducerType.webcam.rawValue,
            producerId = producerId
        )

        try {
            socket?.closeProducer(producerId)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to notify SFU of closed video producer: ${error}")
        }
    }

    internal suspend fun closeLocalScreenProducer(consentGrant: Int) {
        if (screenCapture?.screenGrant?.id != consentGrant) return
        closeLocalScreenProducer()
    }

    internal suspend fun closeLocalScreenProducer() {
        val socket = socketManager
        val producerId = screenProducer?.id

        stopScreenSharing()

        if (producerId == null) return

        try {
            socket?.closeProducer(producerId)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to notify SFU of closed screen producer: ${error}")
        }
    }

    internal suspend fun closeLocalMedia(kind: String, type: String, producerId: String? = null): Boolean {
        val isWebcam = type == ProducerType.webcam.rawValue
        val isScreen = type == ProducerType.screen.rawValue

        if (kind == "video" && isWebcam && producerId == null) {
            recordCameraOffIntent()
        }

        if (kind == "audio" && isWebcam && matchesProducer(audioProducer, producerId)) {
            closeSendProducer(audioProducer)
            audioProducer = null
            audioProducerBandwidthQuality = ConnectionQuality.unknown
            clearLocalAudioCapture()
            audioDeviceModule?.setMicrophoneMute(true)
            localAudioEnabled = false
            localAudioTargetEnabled = false
            notifyLocalAudioEnabled(false)
            return true
        }

        if (kind == "video" && isWebcam && matchesProducer(videoProducer, producerId)) {
            resetWebcamTopologyControl()
            closeSendProducer(videoProducer)
            videoProducer = null
            videoProducerBandwidthQuality = ConnectionQuality.unknown
            videoProducerBandwidthSignature = null
            localVideoTrackWrapper?.isEnabled = false
            localVideoTrackWrapper?.setTrack(null)
            localVideoTrackWrapper = null
            releaseLocalCameraCapture()
            localVideoEnabled = false
            onLocalVideoEnabledChanged?.invoke(false)
            return true
        }

        if (kind == "video" && isScreen && producerId != null && intentionalLocalScreenProducerCloseIds.remove(producerId)) {
            return false
        }

        if (kind == "video" && isScreen && matchesProducer(screenProducer, producerId)) {
            stopScreenSharing()
            screenProducerBandwidthQuality = ConnectionQuality.unknown
            return true
        }

        return false
    }

    private fun clearLocalWebcamCaptureState(notifyLocalState: Boolean = true) {
        resetWebcamTopologyControl()
        closeSendProducer(videoProducer)
        videoProducer = null
        videoProducerBandwidthQuality = ConnectionQuality.unknown
        videoProducerBandwidthSignature = null
        localVideoTrackWrapper?.setTrack(null)
        localVideoTrackWrapper = null
        releaseLocalCameraCapture()
        localVideoEnabled = false
        if (notifyLocalState) {
            onLocalVideoEnabledChanged?.invoke(false)
        }
    }

    private suspend fun ensureRecordAudioPermission(): Boolean {
        if (PermissionHelper.hasRecordAudioPermission()) return true

        return suspendCancellableCoroutine { cont ->
            val callback: (Boolean) -> Unit = { granted ->
                if (cont.isActive) {
                    cont.resume(granted)
                }
            }
            val token = PermissionHelper.requestRecordAudioPermission(callback)
            cont.invokeOnCancellation { token.cancel() }
        }
    }

    private suspend fun ensureCameraPermission(): Boolean {
        if (PermissionHelper.hasCameraPermission()) return true

        return suspendCancellableCoroutine { cont ->
            val callback: (Boolean) -> Unit = { granted ->
                if (cont.isActive) {
                    cont.resume(granted)
                }
            }
            val token = PermissionHelper.requestCameraPermission(callback)
            cont.invokeOnCancellation { token.cancel() }
        }
    }

    private fun disposeAudioTrack(track: AudioTrack?) {
        if (track == null) return
        try {
            track.setEnabled(false)
        } catch (_: Throwable) {
        }
        releaseAfterSendTransportWork { track.dispose() }
    }

    private fun disposeAudioSource(source: AudioSource?) {
        if (source == null) return
        releaseAfterSendTransportWork { source.dispose() }
    }

    private fun clearLocalAudioTrack() {
        disposeAudioTrack(localAudioTrack)
        localAudioTrack = null
    }

    private fun clearAudioSource() {
        disposeAudioSource(audioSource)
        audioSource = null
    }

    private fun clearLocalAudioCapture() {
        clearLocalAudioTrack()
        clearAudioSource()
    }

    private fun microphoneAudioConstraints(noiseSuppression: Boolean = SettingsPreferences.noiseSuppression(defaults = skip.foundation.UserDefaults.standard)): MediaConstraints {
        return MediaConstraints().apply {
            optional.add(MediaConstraints.KeyValuePair("googEchoCancellation", "true"))
            optional.add(MediaConstraints.KeyValuePair("googAutoGainControl", "true"))
            optional.add(MediaConstraints.KeyValuePair("googNoiseSuppression", if (noiseSuppression) "true" else "false"))
            optional.add(MediaConstraints.KeyValuePair("googHighpassFilter", "true"))
        }
    }

    private fun nextLocalAudioTrackId(): String {
        localAudioTrackSequence += 1
        return "audio$localAudioTrackSequence"
    }

    private fun nextLocalVideoTrackId(): String {
        localVideoTrackSequence += 1
        return "video$localVideoTrackSequence"
    }

    private fun nextScreenVideoTrackId(): String {
        screenVideoTrackSequence += 1
        return "screen$screenVideoTrackSequence"
    }

    private fun recordCameraOffIntent() {
        localVideoOffIntentGeneration += 1
        cancelCameraReturn()
        endCameraWaits()
    }

    private fun endCameraWaits() {
        val ended = cameraWaitsEnded
        cameraWaitsEnded = null
        ended?.complete(Unit)
    }

    private fun cameraClaim(generation: Long, offIntent: Int, capture: CaptureSession? = null): CaptureClaim {
        val ended = cameraWaitsEnded ?: CompletableDeferred<Unit>().also { cameraWaitsEnded = it }
        return CaptureClaim(generation, offIntent, capture, ended)
    }

    private fun holdsCapture(claim: CaptureClaim): Boolean {
        if (claim.generation != configurationGeneration) return false
        val offIntent = claim.cameraOffIntentGeneration
        if (offIntent != null && offIntent != localVideoOffIntentGeneration) return false
        return claim.capture?.let { isCurrentCapture(it) } ?: true
    }

    private fun isCurrentCapture(capture: CaptureSession): Boolean {
        if (screenCapture === capture) {
            val grant = capture.screenGrant ?: return false
            return screenCapturer === capture.capturer && ScreenCaptureManager.grant(grant.id) === grant
        }
        return cameraCapture === capture && capture.capturer != null && videoCapturer === capture.capturer
    }

    private fun applyCaptureCallback(capture: CaptureSession, effect: () -> Unit) {
        mainHandler.post { if (isCurrentCapture(capture)) effect() }
    }

    private fun releaseUnpublishedCaptures() {
        if (screenCapture?.published == false) releaseScreenCapture()
        if (cameraCapture?.published == false) releaseLocalCameraCapture()
    }

    private suspend fun awaitCaptureDeviceFree(
        claim: CaptureClaim,
        teardown: CaptureTeardown,
        kind: String,
        cameraName: String?,
    ): CaptureDeviceWait = coroutineScope {
        if (!holdsCapture(claim)) return@coroutineScope CaptureDeviceWait.stale
        val wait = async(start = CoroutineStart.UNDISPATCHED) {
            val released = teardown.awaitReleased()
            if (!holdsCapture(claim)) return@async CaptureDeviceWait.stale
            if (released) return@async CaptureDeviceWait.free
            reportTeardownStuck(kind)
            if (!holdsCapture(claim)) return@async CaptureDeviceWait.stale
            val available = awaitDeviceFreed(claim, teardown, cameraName)
            when {
                !holdsCapture(claim) -> CaptureDeviceWait.stale
                available -> CaptureDeviceWait.free
                else -> CaptureDeviceWait.busy
            }
        }
        select {
            claim.ended?.onAwait {
                wait.cancel()
                CaptureDeviceWait.stale
            }
            claim.capture?.ended?.takeUnless { it === claim.ended }?.onAwait {
                wait.cancel()
                CaptureDeviceWait.stale
            }
            wait.onAwait { it }
        }
    }

    private fun failCaptureDeviceBusy(teardown: CaptureTeardown, kind: String): Nothing {
        debugLog("[WebRTC] The $kind is still held by a stuck teardown; not opening it again")
        NativePerformanceDiagnostics.event("capture_device_busy", "kind=$kind")
        if (teardown === CaptureTeardown.camera) {
            LocalPreviewController.shared.noteCallCameraInterruption(PreviewInterruption.inUseByAnotherClient)
            throw ErrorException("Camera device busy: the previous camera has not released it yet")
        }
        throw ErrorException("Screen capture is still stopping")
    }

    private suspend fun applyCameraFacingChosenDuringStart() {
        try {
            applyRequestedCameraFacing()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            debugLog("[WebRTC] Camera flip chosen during the start failed: ${error}")
        }
    }

    private suspend fun awaitDeviceFreed(
        claim: CaptureClaim,
        teardown: CaptureTeardown,
        cameraName: String?,
    ): Boolean = coroutineScope {
        val freed = CompletableDeferred<Boolean>()
        val waits = listOfNotNull(
            launch {
                if (holdsCapture(claim) && teardown.awaitReleased(CaptureTeardown.DEVICE_WAIT_MILLIS)) freed.complete(true)
            },
            cameraName?.let { name ->
                launch {
                    if (holdsCapture(claim) && awaitCameraAvailable(name, CaptureTeardown.DEVICE_WAIT_MILLIS)) freed.complete(true)
                }
            },
        )
        launch {
            waits.joinAll()
            freed.complete(false)
        }
        freed.await().also { coroutineContext.cancelChildren() }
    }

    private suspend fun createCaptureHelper(teardown: CaptureTeardown, threadName: String): SurfaceTextureHelper {
        val make = createTextureHelper
        return teardown.createHelper({ make(threadName) }) ?: throw ErrorException("Capture texture helper unavailable")
    }

    private fun reportTeardownStuck(kind: String) {
        debugLog("[WebRTC] A $kind teardown is stuck")
        NativePerformanceDiagnostics.event("teardown_stuck", "kind=$kind")
        onTeardownStuck?.invoke(kind)
    }

    private fun releaseLocalCameraCapture() {
        cancelCameraReturn()
        val capture = cameraCapture
        cameraCapture = null
        localVideoTrackWrapper?.setTrack(null)
        val capturer = videoCapturer
        val helper = surfaceTextureHelper
        val source = videoSource
        val track = localVideoTrack
        videoCapturer = null
        surfaceTextureHelper = null
        videoSource = null
        localVideoTrack = null
        isWebcamCaptureActive = false
        activeWebcamCaptureProfile = null
        releaseVideoCapture(CaptureTeardown.camera, capturer, helper, source, track)
        capture?.ended?.complete(Unit)
    }

    private fun releaseScreenCapture() {
        val capture = screenCapture
        screenCapture = null
        val capturer = screenCapturer
        val helper = screenSurfaceTextureHelper
        val source = screenVideoSource
        val track = screenVideoTrack
        screenCapturer = null
        screenSurfaceTextureHelper = null
        screenVideoSource = null
        screenVideoTrack = null
        releaseVideoCapture(CaptureTeardown.screen, capturer, helper, source, track)
        capture?.ended?.complete(Unit)
        capture?.screenGrant?.let { ScreenCaptureManager.releaseConsent(it.id) }
    }

    private fun releaseVideoCapture(
        teardown: CaptureTeardown,
        capturer: VideoCapturer?,
        helper: SurfaceTextureHelper?,
        source: VideoSource?,
        track: VideoTrack?,
    ) {
        if (capturer == null && helper == null && source == null && track == null) return
        try {
            track?.setEnabled(false)
        } catch (_: Throwable) {
        }
        val remaining = AtomicInteger(2)
        val disposeOnceStopped: () -> Unit = {
            if (remaining.decrementAndGet() == 0) {
                mainHandler.post {
                    try {
                        track?.let { VideoTrackLedger.dispose(it) }
                    } catch (_: Throwable) {
                    }
                    try {
                        source?.dispose()
                    } catch (_: Throwable) {
                    }
                }
            }
        }
        teardown.release(capturer, helper, disposeOnceStopped)
        releaseAfterSendTransportWork(disposeOnceStopped)
    }

    private fun matchesProducer(producer: Producer?, producerId: String?): Boolean {
        return producer != null && (producerId == null || producer.id == producerId)
    }

    private fun hasUsableProducer(producer: Producer?): Boolean {
        return producer != null && !producer.isClosed && producer.id.isNotBlank()
    }

    private fun preferredVideoCodecJson(mimeType: String = "video/VP8"): String? {
        val loadedDevice = device ?: return null
        return try {
            val codecs = JSONObject(loadedDevice.getRtpCapabilities())
                .optJSONArray("codecs")
                ?: return null
            for (index in 0 until codecs.length()) {
                val codec = codecs.optJSONObject(index) ?: continue
                val kind = codec.optString("kind")
                val codecMimeType = codec.optString("mimeType")
                if (
                    (kind.isEmpty() || kind.equals("video", ignoreCase = true)) &&
                    codecMimeType.equals(mimeType, ignoreCase = true)
                ) {
                    return codec.toString()
                }
            }
            null
        } catch (_: Throwable) {
            null
        }
    }

    private suspend fun produceWebcamVideo(
        transport: SendTransport,
        track: VideoTrack,
        appData: String,
        connectionQuality: ConnectionQuality,
    ): Producer {
        val mediaTrack = track as MediaStreamTrack
        val preferredCodec = preferredVideoCodecJson()
        val codecOptions = webcamVideoCodecOptionsJson(
            currentVideoQuality,
            connectionQuality,
        )
        val simulcastEncodings = webcamEncodings(currentVideoQuality, connectionQuality)
        val singleLayerEncodings = webcamFallbackSingleLayerEncodings(currentVideoQuality, connectionQuality)
        val session = sendSession
        var usedSingleLayerFallback = false
        lastWebcamProduceUsedSingleLayerFallback = false
        val producer = produceOnSendTransportLane(transport) {
            fun produceSingleLayer(): Producer {
                usedSingleLayerFallback = true
                return transport.produce(
                    this,
                    mediaTrack,
                    singleLayerEncodings,
                    codecOptions,
                    preferredCodec,
                    appData
                )
            }
            if (session?.canSendLayers == false) return@produceOnSendTransportLane produceSingleLayer()
            try {
                transport.produce(
                    this,
                    mediaTrack,
                    simulcastEncodings,
                    codecOptions,
                    preferredCodec,
                    appData
                )
            } catch (error: Throwable) {
                debugLog("[WebRTC] Webcam simulcast produce failed; retrying single-layer: ${error}")
                mainHandler.post { CallDiagnostics.shared.record(code = "media.webcamSimulcastFallback") }
                produceSingleLayer()
            }
        }
        lastWebcamProduceUsedSingleLayerFallback = usedSingleLayerFallback
        return requireRegisteredProducer(producer, "webcam")
    }

    /** Encodes for [bandwidthQuality]; the caller records that same quality on the producer it commits. */
    private suspend fun produceMicrophoneAudio(
        transport: SendTransport,
        track: AudioTrack,
        bandwidthQuality: ConnectionQuality,
    ): Producer {
        val appData = encodeJSONString(ProducerAppData(type = ProducerType.webcam.rawValue, paused = false))
        val codecOptions = microphoneOpusCodecOptionsJson(bandwidthQuality)

        val producer = produceOnSendTransportLane(transport) {
            transport.produce(
                this,
                track as MediaStreamTrack,
                null,
                codecOptions,
                null,
                appData
            )
        }
        return requireRegisteredProducer(producer, "microphone")
    }

    private suspend fun markMicrophoneProducerMuted(producerId: String, reason: String) {
        try {
            socketManager?.toggleMute(producerId, paused = true)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to mute microphone producer after ${reason}: ${error}")
        }
    }

    /**
     * The SFU closes [oldProducer] before it acknowledges the replacement, and the view model drops that close
     * while the mark is set. If the replacement then fails after the close arrived, nothing else will recover
     * the microphone, so discard the dead producer and ask for a restart, as the close would have.
     */
    internal fun settleFailedMicrophoneReplacement(oldProducer: Producer, generation: Long): Boolean {
        val closeAlreadyArrived = !intentionalLocalAudioProducerCloseIds.remove(oldProducer.id)
        if (!closeAlreadyArrived || generation != configurationGeneration || audioProducer !== oldProducer) return false
        closeSendProducer(oldProducer)
        audioProducer = null
        audioProducerBandwidthQuality = ConnectionQuality.unknown
        audioCaptureReassertionGeneration += 1
        clearLocalAudioCapture()
        audioDeviceModule?.setMicrophoneMute(true)
        localAudioEnabled = false
        localAudioTargetEnabled = false
        onLocalAudioProducerLost?.invoke()
        return true
    }

    /** One microphone change at a time: a start, an enable, a bandwidth refresh, a route recovery or a noise change. */
    private val isMicrophoneChangeInFlight: Boolean
        get() = audioStartOrEnableInFlight || audioBandwidthRefreshInFlight || audioProducerRouteRecoveryInFlight ||
            audioNoiseSuppressionChangeInFlight

    /**
     * Microphone changes skipped while another one was in flight: a noise-suppression change and a bandwidth refresh
     * (whose in-flight predecessor had encoded for an older quality). The replay reads the newest request of each when
     * it runs, so a change that ran in between is never undone by an older one.
     */
    private fun runPendingMicrophoneChanges() {
        if (isMicrophoneChangeInFlight) return
        if (pendingNoiseSuppression == null && !microphoneBandwidthRefreshPending) return
        val generation = configurationGeneration
        audioRouteRecoveryScope.launch(Dispatchers.Main) {
            if (generation != configurationGeneration) return@launch
            applyPendingNoiseSuppression()
            if (microphoneBandwidthRefreshPending && !isMicrophoneChangeInFlight) {
                microphoneBandwidthRefreshPending = false
                refreshMicrophoneForRequestedBandwidth()
            }
        }
    }

    private fun markIntentionalLocalAudioProducerClose(producerId: String) {
        if (intentionalLocalAudioProducerCloseIds.size >= 32) {
            intentionalLocalAudioProducerCloseIds.clear()
        }
        intentionalLocalAudioProducerCloseIds.add(producerId)
    }

    /** The SFU closed [oldProducer] when it acknowledged [nextProducer], so the replacement takes the user's newest mute intent instead of falling back. */
    private fun commitMicrophoneReplacement(
        nextProducer: Producer,
        oldProducer: Producer,
        bandwidthQuality: ConnectionQuality,
        muted: Boolean,
    ) {
        intentionalLocalAudioProducerCloseIds.remove(oldProducer.id)
        audioProducer = nextProducer
        audioProducerBandwidthQuality = bandwidthQuality
        if (muted) {
            pauseSendProducer(nextProducer)
            localAudioTrack?.setEnabled(false)
            audioDeviceModule?.setMicrophoneMute(true)
            localAudioEnabled = false
        } else {
            resumeSendProducer(nextProducer)
            localAudioEnabled = true
        }
    }

    private suspend fun closeUncommittedSendProducer(producer: Producer, socket: SocketIOManager, reason: String) {
        try {
            socket.closeProducer(producer.id)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to notify SFU of an uncommitted producer close after ${reason}: ${error}")
        }
        closeSendProducer(producer)
    }

    private suspend fun markMicrophoneProducerUnmuted(producerId: String, reason: String) {
        try {
            socketManager?.toggleMute(producerId, paused = false)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to confirm microphone producer unmuted after ${reason}: ${error}")
        }
    }

    private fun requireRegisteredProducer(producer: Producer, label: String): Producer {
        if (producer.id.isBlank() || producer.isClosed) {
            closeSendProducer(producer)
            throw ErrorException("SFU did not acknowledge $label producer")
        }
        return producer
    }

    internal fun updateMediaPublishConfiguration(
        cameraWidth: Int,
        cameraHeight: Int,
        cameraFrameRate: Int,
        cameraMaxBitrateBps: Int,
        cameraContentHint: String,
        cameraDegradationPreference: String,
        screenMaxWidth: Int,
        screenMaxHeight: Int,
        screenFrameRate: Int,
        screenMaxBitrateBps: Int,
        screenContentHint: String,
        screenDegradationPreference: String,
    ) {
        configuredCameraWidth = cameraWidth.coerceIn(160, 3_840)
        configuredCameraHeight = cameraHeight.coerceIn(90, 2_160)
        configuredCameraFrameRate = cameraFrameRate.coerceIn(5, 60)
        configuredCameraMaxBitrateBps = cameraMaxBitrateBps.coerceIn(100_000, 12_000_000)
        configuredCameraContentHint = cameraContentHint
        configuredCameraDegradationPreference = cameraDegradationPreference
        configuredScreenMaxWidth = screenMaxWidth.coerceIn(320, 3_840)
        configuredScreenMaxHeight = screenMaxHeight.coerceIn(180, 2_160)
        configuredScreenFrameRate = screenFrameRate.coerceIn(1, 60)
        configuredScreenMaxBitrateBps = screenMaxBitrateBps.coerceIn(150_000, 15_000_000)
        configuredScreenContentHint = screenContentHint
        configuredScreenDegradationPreference = screenDegradationPreference
        videoProducerBandwidthSignature = null
        screenProducerBandwidthSignature = null
        publishSettingsChanged()
    }

    private fun takeInFlightToken(): Long {
        inFlightTokenSequence += 1
        return inFlightTokenSequence
    }

    private fun notifyLocalAudioEnabled(enabled: Boolean) {
        if (audioBandwidthRefreshInFlight) return
        onLocalAudioEnabledChanged?.invoke(enabled)
    }

    private fun publishSettingsChanged() {
        mediaPublishSettingsRevision += 1
        lastAppliedLocalBandwidthSignature = null
        applyLocalBandwidthProfile(currentLocalBandwidthQuality)
    }

    private fun replayVideoSettingsRefreshIfChangedSince(settingsRevision: Int) {
        if (settingsRevision != mediaPublishSettingsRevision) videoSettingsRefreshPending = true
        replayPendingVideoSettingsRefresh()
    }

    private fun replayPendingVideoSettingsRefresh() {
        if (!videoSettingsRefreshPending || videoBandwidthRefreshInFlight || screenBandwidthRefreshInFlight) return
        if (webcamTopologyCommandJob?.isActive == true) return
        videoSettingsRefreshPending = false
        val generation = configurationGeneration
        webcamTopologyScope.launch(Dispatchers.Main) {
            if (generation == configurationGeneration) refreshLocalMediaForQualitySettings()
        }
    }

    internal suspend fun refreshLocalMediaForQualitySettings() {
        refreshLocalVideoProducerForBandwidthProfile(currentLocalBandwidthQuality)
        refreshLocalScreenProducerForBandwidthProfile(currentLocalBandwidthQuality)
    }

    internal fun updateVideoQuality(quality: VideoQuality) {
        currentVideoQuality = quality
        evaluateWebcamTopologyTransition()
        publishSettingsChanged()
        if (webcamProducerTopology == WebcamProducerTopology.vp8SingleLayer) return
        val producer = videoProducer ?: return
        setSendProducerMaxSpatialLayer(
            producer,
            WebcamSpatialLayerPolicy.activeLayerCount(webcamMaxSpatialLayer(quality, currentLocalBandwidthQuality)),
        )
    }

    internal fun applyLocalBandwidthProfile(connectionQuality: ConnectionQuality) {
        val signature = listOf(
            currentVideoQuality,
            connectionQuality,
            "${configuredCameraWidth}x${configuredCameraHeight}@${configuredCameraFrameRate}",
            configuredCameraMaxBitrateBps,
            configuredCameraContentHint,
            configuredCameraDegradationPreference,
            "${configuredScreenMaxWidth}x${configuredScreenMaxHeight}@${configuredScreenFrameRate}",
            configuredScreenMaxBitrateBps,
            configuredScreenContentHint,
            configuredScreenDegradationPreference,
        ).joinToString(":")
        if (lastAppliedLocalBandwidthSignature == signature) return
        currentLocalBandwidthQuality = connectionQuality
        lastAppliedLocalBandwidthSignature = signature
        evaluateWebcamTopologyTransition()

        if (webcamProducerTopology != WebcamProducerTopology.vp8SingleLayer) {
            videoProducer?.let { producer ->
                setSendProducerMaxSpatialLayer(
                    producer,
                    WebcamSpatialLayerPolicy.activeLayerCount(webcamMaxSpatialLayer(currentVideoQuality, connectionQuality)),
                )
            }

            val capturer = videoCapturer
            if (localVideoEnabled && isWebcamCaptureActive && capturer != null) {
                try {
                    startWebcamCapture(capturer, "update")
                } catch (_: Throwable) {
                }
            }
        }

        if (screenProducer != null && screenCapturer != null) {
            applyScreenOutputFormat(
                ScreenSharePublishProfilePolicy.mostConstrained(connectionQuality, screenProducerBandwidthQuality)
            )
        }
    }

    internal suspend fun refreshLocalVideoProducerForBandwidthProfile(
        connectionQuality: ConnectionQuality,
    ) {
        if (videoBandwidthRefreshInFlight) return
        if (webcamTopologyTransitionState.phase != WebcamTopologyTransitionPhase.adaptive) return
        if (webcamTopologyCommandJob?.isActive == true) return
        if (webcamProducerTopology != WebcamProducerTopology.vp8Simulcast) return
        if (!shouldRefreshVideoProducerForBandwidthProfile(connectionQuality)) return

        val socket = socketManager ?: return
        val transport = sendTransport ?: return
        val oldProducer = videoProducer ?: return
        val track = localVideoTrack ?: return
        val generation = configurationGeneration
        val offIntentGeneration = localVideoOffIntentGeneration
        val settingsRevision = mediaPublishSettingsRevision
        val refreshToken = takeInFlightToken()
        videoBandwidthRefreshOwner = refreshToken
        try {
            val appData = encodeJSONString(ProducerAppData(type = ProducerType.webcam.rawValue, paused = false))
            intentionalLocalVideoProducerCloseIds.add(oldProducer.id)
            val producedSignature = localVideoBandwidthSignature(currentVideoQuality, connectionQuality)
            val nextProducer = produceWebcamVideo(transport, track, appData, connectionQuality)
            if (generation != configurationGeneration) {
                closeSendProducer(nextProducer)
                return
            }
            if (videoProducer !== oldProducer || localVideoTrack !== track) {
                intentionalLocalVideoProducerCloseIds.remove(oldProducer.id)
                closeUncommittedSendProducer(nextProducer, socket, "superseded webcam refresh")
                return
            }
            if (localVideoOffIntentGeneration != offIntentGeneration || !localVideoEnabled) {
                closeLocalMedia(kind = "video", type = ProducerType.webcam.rawValue, producerId = oldProducer.id)
                closeUncommittedSendProducer(nextProducer, socket, "webcam refresh after a camera-off")
                debugLog("[WebRTC] Camera-off landed during a webcam refresh; closed the camera")
                return
            }
            resumeSendProducer(nextProducer)
            setSendProducerMaxSpatialLayer(
                nextProducer,
                WebcamSpatialLayerPolicy.activeLayerCount(webcamMaxSpatialLayer(currentVideoQuality, connectionQuality)),
            )
            videoProducer = nextProducer
            webcamProducerTopology = if (lastWebcamProduceUsedSingleLayerFallback) {
                WebcamProducerTopology.vp8SingleLayer
            } else {
                WebcamProducerTopology.vp8Simulcast
            }
            videoProducerBandwidthQuality = connectionQuality
            videoProducerBandwidthSignature = producedSignature
            localVideoEnabled = true
            localVideoTrackWrapper = VideoTrackWrapper(
                id = nextProducer.id,
                userId = "local",
                isLocal = true,
                track = track,
            )

            try {
                socket.closeProducer(oldProducer.id)
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to notify SFU of refreshed webcam producer close: ${error}")
            }
            closeSendProducer(oldProducer)
            evaluateWebcamTopologyTransition()
            debugLog("[WebRTC] Refreshed webcam producer for ${connectionQuality} bandwidth")
        } catch (error: Throwable) {
            if (generation != configurationGeneration) return
            intentionalLocalVideoProducerCloseIds.remove(oldProducer.id)
            val recovery = WebcamTopologyTransitionMachine.forceAdaptiveRecovery(
                webcamTopologyTransitionState,
                oldProducer.id,
                "ambiguous bandwidth-profile webcam refresh",
                webcamTopologyMonotonicMs(),
            )
            webcamTopologyTransitionState = recovery.state
            recovery.command?.let { enqueueWebcamTopologyCommand(it) }
            debugLog("[WebRTC] Failed to refresh webcam producer for bandwidth: ${error}")
        } finally {
            if (generation == configurationGeneration) {
                if (videoBandwidthRefreshOwner == refreshToken) videoBandwidthRefreshOwner = 0L
                replayVideoSettingsRefreshIfChangedSince(settingsRevision)
            }
        }
    }

    internal suspend fun refreshLocalAudioProducerForBandwidthProfile(
        connectionQuality: ConnectionQuality,
    ) {
        requestedMicrophoneBandwidthQuality = connectionQuality
        refreshMicrophoneForRequestedBandwidth()
    }

    private suspend fun refreshMicrophoneForRequestedBandwidth() {
        val connectionQuality = requestedMicrophoneBandwidthQuality
        if (isMicrophoneChangeInFlight) {
            microphoneBandwidthRefreshPending = true
            return
        }
        if (!shouldRefreshAudioProducerForBandwidthProfile(connectionQuality)) return

        val socket = socketManager ?: return
        val transport = sendTransport ?: return
        val oldProducer = audioProducer ?: return
        val track = localAudioTrack ?: return
        val generation = configurationGeneration
        var handedToRecovery = false
        val refreshToken = takeInFlightToken()
        audioBandwidthRefreshOwner = refreshToken
        try {

            configureCallAudioMode(unmuted = true)
            forceUnmuteMicrophoneCapture()
            track.setEnabled(true)
            markIntentionalLocalAudioProducerClose(oldProducer.id)
            val nextProducer = try {
                produceMicrophoneAudio(transport, track, connectionQuality)
            } catch (error: Throwable) {
                handedToRecovery = settleFailedMicrophoneReplacement(oldProducer, generation)
                throw error
            }
            if (generation != configurationGeneration) {
                closeSendProducer(nextProducer)
                return
            }
            if (audioProducer !== oldProducer || localAudioTrack !== track) {
                handedToRecovery = settleFailedMicrophoneReplacement(oldProducer, generation)
                closeUncommittedReplacementProducer(nextProducer, socket, "superseded bandwidth refresh")
                return
            }
            val muted = !localAudioTargetEnabled
            commitMicrophoneReplacement(nextProducer, oldProducer, connectionQuality, muted)
            if (muted) {
                markMicrophoneProducerMuted(nextProducer.id, "bandwidth refresh")
            } else {
                forceUnmuteMicrophoneCapture()
                track.setEnabled(true)
                configureCallAudioMode(unmuted = true)
                markMicrophoneProducerUnmuted(nextProducer.id, "bandwidth refresh")
            }

            try {
                socket.closeProducer(oldProducer.id)
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to notify SFU of refreshed microphone producer close: ${error}")
            }
            closeSendProducer(oldProducer)
            debugLog("[WebRTC] Refreshed microphone producer for ${connectionQuality} bandwidth")
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to refresh microphone producer for bandwidth: ${error}")
        } finally {
            if (generation == configurationGeneration) {
                if (audioBandwidthRefreshOwner == refreshToken) {
                    audioBandwidthRefreshOwner = 0L
                    if (!localAudioEnabled && !handedToRecovery) notifyLocalAudioEnabled(false)
                }
                runPendingMicrophoneChanges()
            }
        }
    }

    internal suspend fun refreshLocalScreenProducerForBandwidthProfile(
        connectionQuality: ConnectionQuality,
    ) {
        if (screenBandwidthRefreshInFlight) return
        if (!shouldRefreshScreenProducerForBandwidthProfile(connectionQuality)) return

        val socket = socketManager ?: return
        val transport = sendTransport ?: return
        val oldProducer = screenProducer ?: return
        val track = screenVideoTrack ?: return
        val generation = configurationGeneration
        val settingsRevision = mediaPublishSettingsRevision
        val refreshToken = takeInFlightToken()
        screenBandwidthRefreshOwner = refreshToken
        lastScreenProducerSignalingError = null
        try {
            val appData = encodeJSONString(ProducerAppData(type = ProducerType.screen.rawValue, paused = false))
            if (intentionalLocalScreenProducerCloseIds.size >= 32) {
                intentionalLocalScreenProducerCloseIds.clear()
            }
            intentionalLocalScreenProducerCloseIds.add(oldProducer.id)
            val producedSignature = localScreenBandwidthSignature(connectionQuality)
            val nextProducer = try {
                produceScreenVideo(transport, track, appData, connectionQuality)
            } catch (t: Throwable) {
                val closeAlreadyArrived = !intentionalLocalScreenProducerCloseIds.remove(oldProducer.id)
                if (closeAlreadyArrived && screenProducer === oldProducer) {
                    ScreenShareAndroidLog.warn("refreshLost", t)
                    stopScreenSharing()
                    onLocalScreenProducerLost?.invoke()
                    return
                }
                throw t
            }
            if (
                generation != configurationGeneration ||
                screenProducer !== oldProducer ||
                screenVideoTrack !== track
            ) {
                if (generation == configurationGeneration) {
                    try {
                        socket.closeProducer(nextProducer.id)
                    } catch (error: Throwable) {
                        ScreenShareAndroidLog.warn("refreshFence", error)
                    }
                }
                closeSendProducer(nextProducer)
                return
            }
            resumeSendProducer(nextProducer)
            screenProducer = nextProducer
            screenProducerBandwidthQuality = connectionQuality
            screenProducerBandwidthSignature = producedSignature
            applyScreenOutputFormat(connectionQuality)

            try {
                socket.closeProducer(oldProducer.id)
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to notify SFU of refreshed screen producer close: ${error}")
            }
            closeSendProducer(oldProducer)
            debugLog("[WebRTC] Refreshed screen producer for ${connectionQuality} bandwidth")
        } catch (error: Throwable) {
            ScreenShareAndroidLog.warn("refresh", error)
            debugLog("[WebRTC] Failed to refresh screen producer for bandwidth: ${error}")
        } finally {
            if (generation == configurationGeneration) {
                if (screenBandwidthRefreshOwner == refreshToken) screenBandwidthRefreshOwner = 0L
                replayVideoSettingsRefreshIfChangedSince(settingsRevision)
            }
        }
    }

    private fun shouldRefreshAudioProducerForBandwidthProfile(
        connectionQuality: ConnectionQuality,
    ): Boolean {
        if (connectionQuality == ConnectionQuality.unknown) {
            return false
        }
        if (!hasLocalAudioProducer || !localAudioEnabled || !localAudioTargetEnabled || localAudioTrack?.enabled() != true) {
            return false
        }
        return connectionQuality != audioProducerBandwidthQuality
    }

    private fun localVideoBandwidthSignature(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality,
    ): String = listOf(
        quality,
        connectionQuality,
        "${configuredCameraWidth}x${configuredCameraHeight}@${configuredCameraFrameRate}",
        configuredCameraMaxBitrateBps,
        configuredCameraContentHint,
        configuredCameraDegradationPreference,
    ).joinToString(":")

    private fun localScreenBandwidthSignature(
        connectionQuality: ConnectionQuality,
    ): String = listOf(
        connectionQuality,
        "${configuredScreenMaxWidth}x${configuredScreenMaxHeight}@${configuredScreenFrameRate}",
        configuredScreenMaxBitrateBps,
        configuredScreenContentHint,
        configuredScreenDegradationPreference,
    ).joinToString(":")

    private fun shouldRefreshVideoProducerForBandwidthProfile(
        connectionQuality: ConnectionQuality,
    ): Boolean {
        if (videoProducer == null || !localVideoEnabled || localVideoTrack?.enabled() != true) {
            return false
        }
        val nextSignature = localVideoBandwidthSignature(currentVideoQuality, connectionQuality)
        return connectionQualityRank(connectionQuality) > connectionQualityRank(videoProducerBandwidthQuality) ||
            videoProducerBandwidthSignature != nextSignature
    }

    private fun shouldRefreshScreenProducerForBandwidthProfile(
        connectionQuality: ConnectionQuality,
    ): Boolean {
        if (screenProducer == null || screenVideoTrack == null || screenCapturer == null) {
            return false
        }
        return screenProducerBandwidthSignature != localScreenBandwidthSignature(connectionQuality)
    }

    private fun connectionQualityRank(quality: ConnectionQuality): Int {
        return when (quality) {
            ConnectionQuality.unknown -> 0
            ConnectionQuality.good -> 1
            ConnectionQuality.fair -> 2
            ConnectionQuality.poor -> 3
            ConnectionQuality.emergency -> 4
        }
    }

    private fun requestedWebcamCaptureProfile(): WebcamCaptureProfile {
        return if (configuredCameraHeight >= 540) {
            WebcamCaptureProfile(width = configuredCameraWidth, height = configuredCameraHeight, fps = configuredCameraFrameRate)
        } else {
            WebcamCaptureProfile(width = 1_280, height = 720, fps = configuredCameraFrameRate)
        }
    }

    private fun configuredWebcamCaptureProfile(): WebcamCaptureProfile {
        val configured = requestedWebcamCaptureProfile()
        return try {
            val name = cameraCapture?.cameraName ?: return configured
            val enumerator = CameraFacingCatalog.enumerator(ProcessInfo.processInfo.androidContext)
            val sizes = (enumerator.getSupportedFormats(name) ?: emptyList()).map { format ->
                CameraFormatCandidate(width = format.width, height = format.height)
            }
            val index = CameraFormatSelectionPolicy.selectIndex(
                skip.lib.Array(sizes),
                targetWidth = configured.width,
                targetHeight = configured.height,
            ) ?: return configured
            WebcamCaptureProfile(width = sizes[index].width, height = sizes[index].height, fps = configured.fps)
        } catch (_: Throwable) {
            configured
        }
    }

    private fun adaptWebcamOutput() {
        if (activeWebcamCaptureProfile == null) return
        val requested = requestedWebcamCaptureProfile()
        val output = webcamCaptureProfile(currentVideoQuality, currentLocalBandwidthQuality)
        try {
            videoSource?.adaptOutputFormat(requested.width, requested.height, output.fps)
        } catch (_: Throwable) {
        }
    }

    private fun webcamCaptureProfile(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality = ConnectionQuality.unknown,
    ): WebcamCaptureProfile {
        val configured = WebcamCaptureProfile(
            width = configuredCameraWidth,
            height = configuredCameraHeight,
            fps = configuredCameraFrameRate,
        )
        if (connectionQuality == ConnectionQuality.emergency) {
            return constrainedWebcamCaptureProfile(configured, 640, 360, 8)
        }
        if (connectionQuality == ConnectionQuality.poor) {
            return constrainedWebcamCaptureProfile(configured, 640, 360, 12)
        }
        if (connectionQuality == ConnectionQuality.fair) {
            return constrainedWebcamCaptureProfile(configured, 640, 360, 20)
        }
        if (quality == VideoQuality.low) {
            return constrainedWebcamCaptureProfile(configured, 640, 360, 20)
        }
        return configured
    }

    private fun constrainedWebcamCaptureProfile(
        configured: WebcamCaptureProfile,
        maxWidth: Int,
        maxHeight: Int,
        maxFrameRate: Int,
    ): WebcamCaptureProfile {
        return WebcamCaptureProfile(
            width = minOf(configured.width, maxWidth),
            height = minOf(configured.height, maxHeight),
            fps = minOf(configured.fps, maxFrameRate),
        )
    }

    private fun webcamEncodingSpecs(quality: VideoQuality): List<WebcamEncodingSpec> {
        val defaults: List<WebcamEncodingSpec>
        val defaultMaximumBitrate: Int
        when (quality) {
            VideoQuality.low -> {
                defaults = listOf(
                WebcamEncodingSpec(rid = "q", scaleResolutionDownBy = 2.0, maxBitrateBps = 65_000),
                WebcamEncodingSpec(rid = "h", scaleResolutionDownBy = 1.0, maxBitrateBps = 120_000),
                WebcamEncodingSpec(rid = "f", scaleResolutionDownBy = 1.0, maxBitrateBps = 180_000),
                )
                defaultMaximumBitrate = 180_000
            }
            VideoQuality.standard -> {
                defaults = listOf(
                WebcamEncodingSpec(rid = "q", scaleResolutionDownBy = 4.0, maxBitrateBps = 80_000),
                WebcamEncodingSpec(rid = "h", scaleResolutionDownBy = 2.0, maxBitrateBps = 250_000),
                WebcamEncodingSpec(rid = "f", scaleResolutionDownBy = 1.0, maxBitrateBps = 1_650_000),
                )
                defaultMaximumBitrate = 1_650_000
            }
        }

        val lastIndex = defaults.lastIndex
        val effectiveMaximumBitrate = if (quality == VideoQuality.low) {
            minOf(configuredCameraMaxBitrateBps, defaultMaximumBitrate)
        } else {
            configuredCameraMaxBitrateBps
        }
        return defaults.mapIndexed { index, spec ->
            val bitrateRatio = spec.maxBitrateBps.toDouble() / defaultMaximumBitrate.toDouble()
            val detailLayerFactor =
                if (configuredCameraContentHint == "detail" && index < lastIndex) 0.75 else 1.0
            WebcamEncodingSpec(
                rid = spec.rid,
                scaleResolutionDownBy = spec.scaleResolutionDownBy,
                maxBitrateBps = maxOf(
                    20_000,
                    (effectiveMaximumBitrate.toDouble() * bitrateRatio * detailLayerFactor).toInt(),
                ),
            )
        }
    }

    private fun webcamEncodingSpecs(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality,
    ): List<WebcamEncodingSpec> {
        val factor = webcamLayerScaleFactor(quality, connectionQuality)
        return networkWebcamEncodingSpecs(quality, connectionQuality).map { spec ->
            WebcamEncodingSpec(
                rid = spec.rid,
                scaleResolutionDownBy = spec.scaleResolutionDownBy * factor,
                maxBitrateBps = spec.maxBitrateBps,
            )
        }
    }

    private fun webcamLayerScaleFactor(quality: VideoQuality, connectionQuality: ConnectionQuality): Double {
        val capture = activeWebcamCaptureProfile ?: configuredWebcamCaptureProfile()
        val requested = requestedWebcamCaptureProfile()
        val outputWidth = CameraOutputSizePolicy.outputWidth(
            cameraWidth = capture.width,
            cameraHeight = capture.height,
            requestedWidth = requested.width,
            requestedHeight = requested.height,
        )
        val target = webcamCaptureProfile(quality, connectionQuality)
        return maxOf(1.0, outputWidth.toDouble() / maxOf(1, target.width).toDouble())
    }

    private fun networkWebcamEncodingSpecs(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality,
    ): List<WebcamEncodingSpec> {
        val base = webcamEncodingSpecs(quality)
        val bitrateCaps: List<Int>
        when (connectionQuality) {
            ConnectionQuality.emergency -> {
                bitrateCaps = listOf(65_000, 90_000, 120_000)
            }
            ConnectionQuality.poor -> {
                bitrateCaps = listOf(120_000, 160_000, 180_000)
            }
            ConnectionQuality.fair -> {
                bitrateCaps = listOf(90_000, 220_000, 420_000)
            }
            ConnectionQuality.good, ConnectionQuality.unknown -> return base
        }

        return base.mapIndexed { index, spec ->
            val scaleResolutionDownBy =
                if (
                    index == 0 &&
                    (
                        connectionQuality == ConnectionQuality.emergency ||
                            connectionQuality == ConnectionQuality.poor
                    )
                ) {
                    minOf(spec.scaleResolutionDownBy, 2.0)
                } else {
                    spec.scaleResolutionDownBy
                }
            WebcamEncodingSpec(
                rid = spec.rid,
                scaleResolutionDownBy = scaleResolutionDownBy,
                maxBitrateBps = minOf(spec.maxBitrateBps, bitrateCaps[minOf(index, bitrateCaps.size - 1)]),
            )
        }
    }

    private fun webcamEncodings(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality = ConnectionQuality.unknown,
    ): List<RtpParameters.Encoding> {
        val fps = webcamCaptureProfile(quality, connectionQuality).fps
        return webcamEncodingSpecs(quality, connectionQuality).map { spec ->
            RtpParameters.Encoding(
                spec.rid,
                true,
                spec.scaleResolutionDownBy,
            ).also { encoding ->
                encoding.maxBitrateBps = spec.maxBitrateBps
                encoding.maxFramerate = fps
                encoding.numTemporalLayers = WebcamTemporalLayerPolicy.temporalLayerCount
                encoding.networkPriority = WEBRTC_NETWORK_PRIORITY_LOW
            }
        }
    }

    private fun webcamSingleReceiverEncodings(): List<RtpParameters.Encoding> {
        return listOf(
            RtpParameters.Encoding(
                null,
                true,
                webcamLayerScaleFactor(currentVideoQuality, currentLocalBandwidthQuality),
            ).also { encoding ->
                encoding.maxBitrateBps = configuredCameraMaxBitrateBps
                encoding.maxFramerate = configuredCameraFrameRate
                encoding.numTemporalLayers = WebcamTemporalLayerPolicy.temporalLayerCount
                encoding.networkPriority = WEBRTC_NETWORK_PRIORITY_LOW
            },
        )
    }

    private fun webcamFallbackSingleLayerEncodings(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality,
    ): List<RtpParameters.Encoding> {
        val specs = webcamEncodingSpecs(quality, connectionQuality)
        val selectedIndex = webcamMaxSpatialLayer(quality, connectionQuality)
            .coerceIn(0, specs.lastIndex)
        val spec = specs[selectedIndex]
        return listOf(
            RtpParameters.Encoding(null, true, spec.scaleResolutionDownBy).also { encoding ->
                encoding.maxBitrateBps = spec.maxBitrateBps
                encoding.maxFramerate = webcamCaptureProfile(quality, connectionQuality).fps
                encoding.numTemporalLayers = WebcamTemporalLayerPolicy.temporalLayerCount
                encoding.networkPriority = WEBRTC_NETWORK_PRIORITY_LOW
            },
        )
    }

    private fun restoredAdaptiveWebcamEncodings(): List<RtpParameters.Encoding> {
        return webcamEncodings(currentVideoQuality, ConnectionQuality.good)
    }

    private fun webcamMaxSpatialLayer(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality = ConnectionQuality.unknown,
    ): Int {
        val base = when (quality) {
            VideoQuality.low -> 1
            VideoQuality.standard -> 2
        }
        if (connectionQuality == ConnectionQuality.emergency || connectionQuality == ConnectionQuality.poor) return 0
        if (connectionQuality == ConnectionQuality.fair || quality == VideoQuality.low) {
            return minOf(base, 1)
        }
        return base
    }

    private fun screenShareEncodingCap(
        connectionQuality: ConnectionQuality,
    ): ScreenShareEncodingCap {
        return when (connectionQuality) {
            ConnectionQuality.emergency -> ScreenShareEncodingCap(
                maxBitrateBps = minOf(configuredScreenMaxBitrateBps, 220_000),
                maxFramerate = minOf(configuredScreenFrameRate, 3),
                maxWidth = minOf(configuredScreenMaxWidth, 1280),
                maxHeight = minOf(configuredScreenMaxHeight, 720),
            )
            ConnectionQuality.poor -> ScreenShareEncodingCap(
                maxBitrateBps = minOf(configuredScreenMaxBitrateBps, 450_000),
                maxFramerate = minOf(configuredScreenFrameRate, 5),
                maxWidth = minOf(configuredScreenMaxWidth, 1920),
                maxHeight = minOf(configuredScreenMaxHeight, 1080),
            )
            ConnectionQuality.fair -> ScreenShareEncodingCap(
                maxBitrateBps = minOf(configuredScreenMaxBitrateBps, 1_200_000),
                maxFramerate = minOf(configuredScreenFrameRate, 12),
                maxWidth = minOf(configuredScreenMaxWidth, 2560),
                maxHeight = minOf(configuredScreenMaxHeight, 1440),
            )
            ConnectionQuality.good, ConnectionQuality.unknown -> ScreenShareEncodingCap(
                maxBitrateBps = configuredScreenMaxBitrateBps,
                maxFramerate = configuredScreenFrameRate,
                maxWidth = configuredScreenMaxWidth,
                maxHeight = configuredScreenMaxHeight,
            )
        }
    }

    private fun screenShareCaptureProfile(
        displayWidth: Int,
        displayHeight: Int,
        connectionQuality: ConnectionQuality,
    ): ScreenShareCaptureProfile {
        val cap = screenShareEncodingCap(connectionQuality)
        val sourceWidth = displayWidth.coerceAtLeast(1)
        val sourceHeight = displayHeight.coerceAtLeast(1)
        val scale = maxOf(
            1.0,
            sourceWidth.toDouble() / cap.maxWidth.toDouble(),
            sourceHeight.toDouble() / cap.maxHeight.toDouble(),
        )
        return ScreenShareCaptureProfile(
            width = evenCaptureDimension((sourceWidth.toDouble() / scale).toInt()),
            height = evenCaptureDimension((sourceHeight.toDouble() / scale).toInt()),
            maxFramerate = cap.maxFramerate,
        )
    }

    private fun evenCaptureDimension(value: Int): Int {
        val dimension = value.coerceAtLeast(2)
        return if (dimension % 2 == 0) dimension else dimension - 1
    }

    private fun screenShareEncodings(
        connectionQuality: ConnectionQuality = ConnectionQuality.unknown,
    ): List<RtpParameters.Encoding> {
        val cap = screenShareEncodingCap(connectionQuality)
        return listOf(
            RtpParameters.Encoding(null, true, 1.0).also { encoding ->
                encoding.maxBitrateBps = cap.maxBitrateBps
                encoding.maxFramerate = cap.maxFramerate
                encoding.numTemporalLayers = screenShareTemporalLayerCount
                encoding.networkPriority = WEBRTC_NETWORK_PRIORITY_HIGH
            },
        )
    }

    private fun microphoneOpusCodecOptionsJson(bandwidthQuality: ConnectionQuality): String {
        return JSONObject()
            .put("opusStereo", false)
            .put("opusFec", true)
            .put("opusDtx", true)
            .put("opusMaxAverageBitrate", opusMaxAverageBitrate(bandwidthQuality))
            .put("opusPtime", 20)
            .toString()
    }

    private fun webcamVideoCodecOptionsJson(
        quality: VideoQuality,
        connectionQuality: ConnectionQuality,
    ): String {
        return JSONObject()
            .put(
                "videoGoogleStartBitrate",
                WebcamVideoCodecPolicy.googleStartBitrateKbps(quality, connectionQuality),
            )
            .toString()
    }

    internal fun handleWebcamReceiverCapacityProof(
        notification: WebcamReceiverCapacityProofNotification,
        expectedRoomId: String,
    ) {
        if (notification.roomId != expectedRoomId) return
        if (webcamReceiverCapacityRoomId != expectedRoomId) {
            val existingTopology = webcamProducerTopology
            resetWebcamTopologyControl()
            webcamReceiverCapacityRoomId = expectedRoomId
            webcamReceiverCapacityProofCache.reset(roomId = expectedRoomId)
            webcamProducerTopology = if (videoProducer == null) {
                WebcamProducerTopology.other
            } else {
                existingTopology
            }
        }
        val now = webcamTopologyMonotonicMs()
        if (!webcamReceiverCapacityProofCache.apply(notification, expectedRoomId, now)) return
        webcamReceiverCapacityAuthorityAvailable = true
        evaluateWebcamTopologyTransition(now)
    }

    internal fun invalidateWebcamReceiverCapacityAuthority() {
        webcamReceiverCapacityAuthorityAvailable = false
        webcamReceiverCapacityProofCache.reset(roomId = webcamReceiverCapacityRoomId)
        evaluateWebcamTopologyTransition()
    }

    internal fun consumeIntentionalLocalVideoProducerClose(producerId: String): Boolean {
        return intentionalLocalVideoProducerCloseIds.remove(producerId)
    }

    internal fun consumeIntentionalLocalAudioProducerClose(producerId: String): Boolean {
        return intentionalLocalAudioProducerCloseIds.remove(producerId)
    }

    private fun webcamTopologyMonotonicMs(): Double = SystemClock.elapsedRealtime().toDouble()

    private fun resetWebcamTopologyControl() {
        webcamTopologyControlGeneration += 1
        webcamTopologyCommandJob?.cancel()
        webcamTopologyCommandJob = null
        webcamTopologyWakeJob?.cancel()
        webcamTopologyWakeJob = null
        pendingWebcamTopologyCommand = null
        webcamReceiverCapacityRoomId = null
        webcamReceiverCapacityAuthorityAvailable = false
        webcamReceiverCapacityProofCache.reset()
        webcamTopologyTransitionState = WebcamTopologyTransitionState.initial(
            webcamTopologyMonotonicMs(),
        )
        webcamProducerTopology = WebcamProducerTopology.other
        intentionalLocalVideoProducerCloseIds.clear()
        lastWebcamProducerSignalingError = null
        intentionalLocalScreenProducerCloseIds.clear()
        lastScreenProducerSignalingError = null
    }

    private fun hardSingleReceiverConditionsMet(): Boolean {
        return webcamReceiverCapacityAuthorityAvailable &&
            currentVideoQuality == VideoQuality.standard &&
            currentLocalBandwidthQuality == ConnectionQuality.good &&
            localVideoEnabled &&
            localVideoTrack?.enabled() == true &&
            localVideoTrack?.state() == MediaStreamTrack.State.LIVE &&
            videoProducer?.isClosed == false &&
            screenProducer == null
    }

    private fun webcamTopologyTransitionInput(
        nowMonotonicMs: Double,
    ): WebcamTopologyTransitionInput {
        val roomId = webcamReceiverCapacityRoomId
        if (roomId == null) {
            return WebcamTopologyTransitionInput(
                nowMonotonicMs = nowMonotonicMs,
                producerId = videoProducer?.id,
                producerTopology = webcamProducerTopology,
                hardSingleReceiverConditionsMet = false,
                sourceProofActive = false,
                sourceRevocationReason = null,
                replacementOffer = null,
                successorProof = null,
                currentSingleProofActive = false,
                currentSingleProofRevocationReason = null,
            )
        }

        val producerId = videoProducer?.id
        val sourceProducerId = webcamTopologyTransitionState.fromProducerId ?: producerId
        val sourceProof = webcamReceiverCapacityProofCache.activeProof(
            roomId,
            sourceProducerId,
            nowMonotonicMs,
        )
        val currentProof = webcamReceiverCapacityProofCache.activeProof(
            roomId,
            producerId,
            nowMonotonicMs,
        )
        val fromProducerId = webcamTopologyTransitionState.fromProducerId
        val nonce = webcamTopologyTransitionState.nonce
        val successorProof = if (fromProducerId != null && nonce != null) {
            webcamReceiverCapacityProofCache.stagedSuccessor(
                roomId,
                fromProducerId,
                nonce,
                nowMonotonicMs,
            )
        } else {
            null
        }
        val currentTransitionProofMatches =
            currentProof?.basis == WebcamReceiverCapacityProofBasis.singleLayerTransition &&
                currentProof.replacesProducerId == webcamTopologyTransitionState.fromProducerId &&
                currentProof.transitionNonce == webcamTopologyTransitionState.nonce
        val currentSingleProofActive =
            currentProof?.basis == WebcamReceiverCapacityProofBasis.singleLayer ||
                currentTransitionProofMatches

        return WebcamTopologyTransitionInput(
            nowMonotonicMs = nowMonotonicMs,
            producerId = producerId,
            producerTopology = webcamProducerTopology,
            hardSingleReceiverConditionsMet = hardSingleReceiverConditionsMet(),
            sourceProofActive = sourceProof?.basis == WebcamReceiverCapacityProofBasis.simulcastFullLayer,
            sourceRevocationReason = webcamReceiverCapacityProofCache.revocation(
                roomId,
                sourceProducerId,
            )?.reason,
            replacementOffer = if (
                sourceProof?.basis == WebcamReceiverCapacityProofBasis.simulcastFullLayer
            ) {
                sourceProof.replacementOffer
            } else {
                null
            },
            successorProof = successorProof,
            currentSingleProofActive = currentSingleProofActive,
            currentSingleProofRevocationReason = webcamReceiverCapacityProofCache.revocation(
                roomId,
                producerId,
            )?.reason,
        )
    }

    private fun evaluateWebcamTopologyTransition(
        nowMonotonicMs: Double = webcamTopologyMonotonicMs(),
    ) {
        if (webcamReceiverCapacityRoomId == null || sendSession?.canSendLayers == false) {
            webcamTopologyWakeJob?.cancel()
            webcamTopologyWakeJob = null
            return
        }
        val step = WebcamTopologyTransitionMachine.advance(
            webcamTopologyTransitionState,
            webcamTopologyTransitionInput(nowMonotonicMs),
        )
        webcamTopologyTransitionState = step.state
        step.command?.let { enqueueWebcamTopologyCommand(it) }
        scheduleWebcamTopologyWake(nowMonotonicMs)
    }

    private fun scheduleWebcamTopologyWake(nowMonotonicMs: Double) {
        webcamTopologyWakeJob?.cancel()
        webcamTopologyWakeJob = null
        val input = webcamTopologyTransitionInput(nowMonotonicMs)
        val currentSingleProofExpiresAtMonotonicMs = webcamReceiverCapacityRoomId?.let { roomId ->
            webcamReceiverCapacityProofCache.activeProof(
                roomId,
                videoProducer?.id,
                nowMonotonicMs,
            )?.expiresAtMonotonicMs
        }
        val wakeAt = WebcamTopologyWakePolicy.nextWakeAt(
            webcamTopologyTransitionState,
            input,
            currentSingleProofExpiresAtMonotonicMs,
        ) ?: return
        val generation = webcamTopologyControlGeneration
        val delayMs = maxOf(1L, (wakeAt - nowMonotonicMs).toLong())
        webcamTopologyWakeJob = webcamTopologyScope.launch {
            delay(delayMs)
            if (webcamTopologyControlGeneration != generation) return@launch
            webcamTopologyWakeJob = null
            evaluateWebcamTopologyTransition()
        }
    }

    private fun enqueueWebcamTopologyCommand(command: WebcamTopologyReplacementCommand) {
        pendingWebcamTopologyCommand = WebcamTopologyTransitionMachine.latestPending(
            pendingWebcamTopologyCommand,
            command,
        )
        if (webcamTopologyCommandJob?.isActive == true) return
        val generation = webcamTopologyControlGeneration
        webcamTopologyCommandJob = webcamTopologyScope.launch {
            drainWebcamTopologyCommands(generation)
        }
    }

    private suspend fun drainWebcamTopologyCommands(generation: Int) {
        while (true) {
            if (webcamTopologyControlGeneration != generation) break
            val command = pendingWebcamTopologyCommand ?: break
            pendingWebcamTopologyCommand = null
            val settingsRevision = mediaPublishSettingsRevision
            val result = applyWebcamTopologyReplacement(command, generation)
            if (settingsRevision != mediaPublishSettingsRevision) videoSettingsRefreshPending = true
            if (webcamTopologyControlGeneration != generation) break
            val now = webcamTopologyMonotonicMs()
            val step = WebcamTopologyTransitionMachine.settle(
                webcamTopologyTransitionState,
                command,
                result,
                webcamTopologyTransitionInput(now),
            )
            webcamTopologyTransitionState = step.state
            step.command?.let { next ->
                pendingWebcamTopologyCommand = WebcamTopologyTransitionMachine.latestPending(
                    pendingWebcamTopologyCommand,
                    next,
                )
            }
            scheduleWebcamTopologyWake(now)
        }
        if (webcamTopologyControlGeneration != generation) return
        webcamTopologyCommandJob = null
        pendingWebcamTopologyCommand?.let { command ->
            pendingWebcamTopologyCommand = null
            enqueueWebcamTopologyCommand(command)
        }
        replayPendingVideoSettingsRefresh()
    }

    private suspend fun applyWebcamTopologyReplacement(
        command: WebcamTopologyReplacementCommand,
        topologyGeneration: Int,
    ): WebcamTopologyReplacementResult {
        val targetTopology = if (command.target == WebcamTopologyReplacementTarget.singleReceiver) {
            WebcamProducerTopology.vp8SingleLayer
        } else {
            WebcamProducerTopology.vp8Simulcast
        }
        val oldProducer = videoProducer
        if (oldProducer == null || oldProducer.id != command.expectedProducerId) {
            return WebcamTopologyReplacementResult(
                status = WebcamTopologyReplacementStatus.failed,
                producerId = videoProducer?.id,
                topology = webcamProducerTopology,
                retryable = true,
                ambiguousOrPostCommit = false,
            )
        }
        if (webcamProducerTopology == targetTopology && !command.forceReplacement) {
            return WebcamTopologyReplacementResult(
                status = WebcamTopologyReplacementStatus.noop,
                producerId = oldProducer.id,
                topology = webcamProducerTopology,
                retryable = false,
                ambiguousOrPostCommit = false,
            )
        }
        val socket = socketManager
        val transport = sendTransport
        val track = localVideoTrack
        if (
            socket == null ||
            transport == null || transport.isClosed ||
            track == null || !track.enabled() || track.state() != MediaStreamTrack.State.LIVE ||
            !localVideoEnabled
        ) {
            return WebcamTopologyReplacementResult(
                status = WebcamTopologyReplacementStatus.failed,
                producerId = oldProducer.id,
                topology = webcamProducerTopology,
                retryable = true,
                ambiguousOrPostCommit = false,
            )
        }
        if (command.target == WebcamTopologyReplacementTarget.singleReceiver) {
            val transition = command.transition
            if (
                transition == null ||
                transition.fromProducerId != oldProducer.id ||
                transition.nonce.isEmpty()
            ) {
                return WebcamTopologyReplacementResult(
                    status = WebcamTopologyReplacementStatus.failed,
                    producerId = oldProducer.id,
                    topology = webcamProducerTopology,
                    retryable = false,
                    ambiguousOrPostCommit = false,
                )
            }
        }

        val configurationGeneration = this.configurationGeneration
        var pendingProducer: Producer? = null
        lastWebcamProducerSignalingError = null
        try {
            val appData = encodeJSONString(
                ProducerAppData(
                    type = ProducerType.webcam.rawValue,
                    paused = false,
                    webcamReceiverCapacityTransition = if (
                        command.target == WebcamTopologyReplacementTarget.singleReceiver
                    ) {
                        command.transition
                    } else {
                        null
                    },
                ),
            )
            if (intentionalLocalVideoProducerCloseIds.size >= 32) {
                intentionalLocalVideoProducerCloseIds.clear()
            }
            intentionalLocalVideoProducerCloseIds.add(oldProducer.id)
            val encodings = if (command.target == WebcamTopologyReplacementTarget.singleReceiver) {
                webcamSingleReceiverEncodings()
            } else {
                restoredAdaptiveWebcamEncodings()
            }
            val codecOptions = webcamVideoCodecOptionsJson(VideoQuality.standard, ConnectionQuality.good)
            val preferredCodec = preferredVideoCodecJson()
            val producedSignature = localVideoBandwidthSignature(VideoQuality.standard, ConnectionQuality.good)
            val producer = requireRegisteredProducer(
                produceOnSendTransportLane(transport) {
                    transport.produce(
                        this,
                        track as MediaStreamTrack,
                        encodings,
                        codecOptions,
                        preferredCodec,
                        appData,
                    )
                },
                if (command.target == WebcamTopologyReplacementTarget.singleReceiver) {
                    "single-receiver webcam"
                } else {
                    "adaptive webcam recovery"
                },
            )
            pendingProducer = producer
            resumeSendProducer(producer)
            if (targetTopology == WebcamProducerTopology.vp8Simulcast) {
                setSendProducerMaxSpatialLayer(producer, WebcamSpatialLayerPolicy.activeLayerCount(2))
            }

            if (
                webcamTopologyControlGeneration != topologyGeneration ||
                this.configurationGeneration != configurationGeneration ||
                sendTransport !== transport ||
                localVideoTrack !== track ||
                !track.enabled() ||
                !localVideoEnabled
            ) {
                throw ErrorException("Stale webcam topology replacement")
            }

            videoProducer = producer
            webcamProducerTopology = targetTopology
            if (targetTopology == WebcamProducerTopology.vp8Simulcast) {

                videoProducerBandwidthQuality = ConnectionQuality.good
                videoProducerBandwidthSignature = producedSignature
            }
            localVideoTrackWrapper = VideoTrackWrapper(
                id = producer.id,
                userId = "local",
                isLocal = true,
                track = track,
            )
            pendingProducer = null

            try {
                socket.closeProducer(oldProducer.id)
            } catch (error: Throwable) {
                debugLog("[WebRTC] Predecessor webcam close after topology handoff: ${error}")
            }
            closeSendProducer(oldProducer)
            lastAppliedLocalBandwidthSignature = null
            return WebcamTopologyReplacementResult(
                status = WebcamTopologyReplacementStatus.applied,
                producerId = producer.id,
                topology = targetTopology,
                retryable = false,
                ambiguousOrPostCommit = false,
            )
        } catch (error: Throwable) {
            pendingProducer?.let { producer ->
                try {
                    socket.closeProducer(producer.id)
                } catch (closeError: Throwable) {
                    debugLog("[WebRTC] Failed to close uncommitted topology producer: ${closeError}")
                }
                closeSendProducer(producer)
            }
            val signalingError = lastWebcamProducerSignalingError ?: error
            val ambiguous = pendingProducer != null || isAmbiguousWebcamTopologyError(signalingError)
            if (!ambiguous) {
                intentionalLocalVideoProducerCloseIds.remove(oldProducer.id)
            }
            return WebcamTopologyReplacementResult(
                status = WebcamTopologyReplacementStatus.failed,
                producerId = videoProducer?.id,
                topology = webcamProducerTopology,
                retryable = ambiguous,
                ambiguousOrPostCommit = ambiguous,
            )
        }
    }

    private fun isAmbiguousWebcamTopologyError(error: Throwable): Boolean {
        val message = (error.message ?: error.toString()).lowercase()
        val definitiveRejections = listOf(
            "invalid webcam receiver-capacity transition",
            "codec policy changed",
            "transition invalid",
            "transition expired",
            "transition already used",
            "producer not current",
        )
        return definitiveRejections.none { message.contains(it) }
    }

    private fun opusMaxAverageBitrate(connectionQuality: ConnectionQuality): Int {
        return LocalSenderPolicy.microphoneMaxAverageBitrateBps(connectionQuality)
    }

    internal suspend fun cleanup(
        notifyLocalState: Boolean = true,
        preserveCallAudioRouting: Boolean = false,
    ) {
        configurationGeneration += 1
        cameraCapture?.isEnding = true
        cancelCameraReturn()
        endCameraWaits()
        deviceLoadJob?.cancel()
        deviceLoadJob = null
        endSendSession()
        plannedConsumerResetCandidates.clear()
        val consumerResetJob = plannedConsumerResetCoordinatorJob
        consumerResetJob?.cancel()
        consumerResetJob?.join()
        plannedConsumerResetCoordinatorJob = null
        plannedConsumerResetCoordinatorOwnerToken = null
        plannedConsumerResetActiveOwnerToken = null
        plannedConsumerResetActivePredecessorId = null
        activeConsumerResetRoomId = null
        activeConsumerResetLifecycleGeneration = null
        resetWebcamTopologyControl()
        PermissionHelper.cancelPendingCallPermissionRequests()

        closeSendProducer(audioProducer)
        closeSendProducer(videoProducer)
        closeSendProducer(screenProducer)
        audioProducer = null
        videoProducer = null
        screenProducer = null
        releaseLocalCameraCapture()
        releaseScreenCapture()
        audioStartGate.reset()
        videoStartGate.reset()
        intentionalLocalAudioProducerCloseIds.clear()
        currentLocalBandwidthQuality = ConnectionQuality.unknown
        audioProducerBandwidthQuality = ConnectionQuality.unknown
        videoProducerBandwidthQuality = ConnectionQuality.unknown
        videoProducerBandwidthSignature = null
        screenProducerBandwidthQuality = ConnectionQuality.unknown
        screenProducerBandwidthSignature = null
        audioBandwidthRefreshOwner = 0L
        audioProducerRouteRecoveryOwner = 0L
        requestedMicrophoneBandwidthQuality = ConnectionQuality.unknown
        microphoneBandwidthRefreshPending = false
        audioNoiseSuppressionChangeOwner = 0L
        pendingNoiseSuppression = null
        videoBandwidthRefreshOwner = 0L
        screenBandwidthRefreshOwner = 0L
        videoSettingsRefreshPending = false
        lastAppliedLocalBandwidthSignature = null

        consumers.values.forEach {
            VideoTrackLedger.recordClosed(it.consumer)
            it.consumer.close()
        }
        firstDecodedVideoFrameSignals.keys.toList().forEach {
            cancelFirstDecodedVideoFrameObservation(it)
        }
        consumers.clear()
        remoteProducerClosureGenerations.clear()
        videoFreezeStats.clear()
        videoFreezeKeyFrameJobs.values.toList().forEach { it.cancel() }
        videoFreezeKeyFrameJobs.clear()
        remoteConsumerPreferenceSignatures.clear()
        remoteConsumerLayerPreferenceUnsupportedIds.clear()
        remoteConsumerPreferenceInFlightIds.clear()
        remoteConsumerPreferenceRetryJob?.cancel()
        remoteConsumerPreferenceRetryJob = null
        remoteConsumerPreferencePolicyRevision += 1
        previousPublishConnectionLossSample = null
        previousReceiveConnectionLossSample = null
        previousReceiveMediaCounterSample = null

        clearLocalAudioCapture()
        audioDeviceModule?.setMicrophoneMute(true)
        audioDeviceModule?.setSpeakerMute(false)
        applyAudioModuleInputDevice(null)
        audioStartOrEnableOwner = 0L
        localAudioTargetEnabled = false
        if (!preserveCallAudioRouting) {
            releaseCallAudioMode()
        }

        localAudioEnabled = false
        localVideoEnabled = false

        if (notifyLocalState) {
            notifyLocalAudioEnabled(false)
            onLocalVideoEnabledChanged?.invoke(false)
        }

        localVideoTrackWrapper = null
        remoteVideoTracks.removeAll()

        retireTransport(receiveTransport)
        receiveTransport = null
        sendTransportId = null
        receiveTransportId = null
        transportConnectionStates.clear()
        retireSendTransport(device)
        device = null
        runtimeIceServersJSON = null
    }

    internal fun getCaptureSession(): Any? = null
    internal fun getLocalVideoTrack(): Any? = localVideoTrackWrapper

    /** Keys the self tile on the committed renderable, which an off-main camera start installs only after its produce. */
    internal fun localVideoStageKey(): String = localVideoTrackWrapper?.rtcVideoTrack?.id() ?: ""

    internal fun remoteVideoTrack(forUserId: String): VideoTrackWrapper? {
        val normalized = forUserId.trim()
        if (normalized.isEmpty()) return null
        remoteVideoTracks[normalized]?.let { return it }

        val screenSuffix = "-${ProducerType.screen.rawValue}"
        val wantsScreenTrack = normalized.endsWith(screenSuffix)
        val userKey = stableRemoteTrackUserKey(normalized, removeScreenSuffix = wantsScreenTrack)
        if (userKey.isEmpty()) return null

        for (entry in remoteVideoTracks) {
            val candidateKey = entry.key
            val candidateIsScreenTrack = candidateKey.endsWith(screenSuffix)
            if (candidateIsScreenTrack == wantsScreenTrack &&
                stableRemoteTrackUserKey(candidateKey, removeScreenSuffix = candidateIsScreenTrack) == userKey
            ) {
                return entry.value
            }
        }
        return null
    }

    private fun stableRemoteTrackUserKey(userId: String, removeScreenSuffix: Boolean = false): String {
        val screenSuffix = "-${ProducerType.screen.rawValue}"
        val normalized = if (removeScreenSuffix && userId.endsWith(screenSuffix)) {
            userId.dropLast(screenSuffix.length)
        } else {
            userId
        }.trim()
        return normalized.substringBefore("#")
    }

    internal fun rawVideoTrack(userId: String): VideoTrack? {
        if (userId == "local") {
            return localVideoTrack
        }
        return remoteVideoTrack(forUserId = userId)?.rtcVideoTrack
    }

    private fun audioManager(): AudioManager? {
        val context = ProcessInfo.processInfo.androidContext
        return context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    }

    private fun configureCallAudioMode(unmuted: Boolean = false) {
        val manager = audioManager() ?: return
        try {
            val startedAt = System.nanoTime()
            val wasActive = isCallAudioModeActive
            val shouldRecord = unmuted || localAudioTargetEnabled || localAudioEnabled || audioStartOrEnableInFlight
            if (
                wasActive &&
                !shouldRecord &&
                manager.mode == AudioManager.MODE_IN_COMMUNICATION &&
                lastAppliedAudioRouteSignature != null
            ) {
                return
            }
            NativePerformanceDiagnostics.event(
                "audio_mode_configure",
                "unmuted=$unmuted wasActive=$wasActive focusHeld=${callAudioFocus?.isHeld == true}"
            )
            audioCaptureReassertionGeneration += 1
            isCallAudioModeActive = true
            ensureRouteOwnerAttached()
            AudioRouteOwnerBridge.setCallAudioLive(true)
            claimCallAudioFocus()
            startAudioDeviceRouteMonitor(manager)

            val preselectedRouteChanged = if (Build.VERSION.SDK_INT >= 31) {
                val changed = applyPreferredCommunicationRoute(manager)
                NativePerformanceDiagnostics.event("audio_route_preselect", "changed=$changed")
                changed
            } else {
                false
            }
            ensureCommunicationMode(manager)
            val routeChanged = if (Build.VERSION.SDK_INT >= 31) {
                val postselectedRouteChanged = applyPreferredCommunicationRoute(manager)
                preselectedRouteChanged || postselectedRouteChanged
            } else {
                applyPreferredCommunicationRoute(manager)
            }
            applyLocalAudioCaptureState(manager, shouldLocalAudioCaptureStayActive(shouldRecord))
            restartLocalAudioTrackAfterRouteChange(routeChanged, "call audio mode configure")
            scheduleLocalAudioCaptureReassertion(shouldRecord)
            publishRouteState()
            if (!wasActive) {
                routeOwner.callAudioDidStart()
            }
            NativePerformanceDiagnostics.timingAlways("audio_mode_configure", startedAt, "record=$shouldRecord routeChanged=$routeChanged")
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to configure call audio mode: ${error}")
        }
    }

    private fun releaseCallAudioMode() {
        val wasActive = isCallAudioModeActive
        isCallAudioModeActive = false
        AudioRouteOwnerBridge.setCallAudioLive(false)
        pendingRouteChangeReason = null
        pendingRouteChangePreviousId = ""
        lastPublishedRouteId = ""
        lastRouteOptionIds = emptyList()
        lastRouteDeviceIds = emptySet()
        ownCommunicationDeviceRequestAtMs = -1L
        if (wasActive) {
            routeOwner.callAudioDidEnd()
        }
        audioRouteReapplyOwner = 0L
        audioRouteChangeNotificationOwner = 0L
        delayedAudioRouteReapplyRunnable?.let { mainHandler.removeCallbacks(it) }
        delayedAudioRouteReapplyRunnable = null
        audioCaptureRestartOwner = 0L
        lastAppliedAudioRouteSignature = null
        audioRouteMismatchSignature = null
        audioRouteMismatchReapplyAttempts = 0
        audioCaptureReassertionGeneration += 1
        val manager = audioManager() ?: return
        try {
            stopAudioDeviceRouteMonitor(manager)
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
            manager.isMicrophoneMute = false
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to release call audio mode: ${error}")
        } finally {
            releaseCallAudioFocus()
            try {
                manager.mode = AudioManager.MODE_NORMAL
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to restore normal audio mode: ${error}")
            }
        }
    }

    private fun ensureCommunicationMode(manager: AudioManager) {
        try {
            if (manager.mode == AudioManager.MODE_IN_COMMUNICATION) return
            manager.mode = AudioManager.MODE_IN_COMMUNICATION
            NativePerformanceDiagnostics.event("audio_mode_set", "mode=in_communication")
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to set communication audio mode: ${error}")
        }
    }

    private fun claimCallAudioFocus() {
        try {
            val focus = callAudioFocus ?: CallAudioFocus(
                context = ProcessInfo.processInfo.androidContext,
                handler = mainHandler,
                onOtherCallChanged = { hasAudio -> otherCallAudioChanged(hasAudio) },
            ).also { callAudioFocus = it }
            focus.claim()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to request call audio focus: ${error}")
        }
    }

    private fun releaseCallAudioFocus() {
        try {
            callAudioFocus?.release()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to release call audio focus: ${error}")
        }
        callAudioFocus = null
    }

    private fun otherCallAudioChanged(hasAudio: Boolean) {
        if (!isCallAudioModeActive) return
        if (!hasAudio) scheduleCallAudioRouteReapply()
        routeOwner.reportInterruptionEvent(if (hasAudio) AudioInterruptionEvent.focusLost else AudioInterruptionEvent.focusGained)
    }

    private fun startAudioDeviceRouteMonitor(manager: AudioManager) {
        if (audioDeviceCallback == null) {
            val callback = object : AudioDeviceCallback() {
                override fun onAudioDevicesAdded(addedDevices: kotlin.Array<out AudioDeviceInfo>?) {

                    if (addedDevices.orEmpty().any { !lastRouteDeviceIds.contains(it.id.toString()) }) {
                        noteRouteChange(AudioRouteChangeReason.newDeviceAvailable)
                    }
                    scheduleCallAudioRouteReapply(forceCaptureRestart = shouldLocalAudioCaptureStayActive())
                }

                override fun onAudioDevicesRemoved(removedDevices: kotlin.Array<out AudioDeviceInfo>?) {
                    if (removedDevices.orEmpty().any { lastRouteDeviceIds.contains(it.id.toString()) }) {
                        noteRouteChange(AudioRouteChangeReason.oldDeviceUnavailable)
                    }
                    scheduleCallAudioRouteReapply(forceCaptureRestart = shouldLocalAudioCaptureStayActive())
                }
            }
            audioDeviceCallback = callback
            try {
                manager.registerAudioDeviceCallback(callback, mainHandler)
            } catch (error: Throwable) {
                audioDeviceCallback = null
                debugLog("[WebRTC] Failed to watch audio devices: ${error}")
            }
        }

        if (Build.VERSION.SDK_INT >= 31 && communicationDeviceChangedListener == null) {
            val listener = AudioManager.OnCommunicationDeviceChangedListener { device ->
                handleCommunicationDeviceChanged(device)
            }
            communicationDeviceChangedListener = listener
            try {
                val mainExecutor = java.util.concurrent.Executor { command ->
                    mainHandler.post(command)
                }
                manager.addOnCommunicationDeviceChangedListener(mainExecutor, listener)
            } catch (error: Throwable) {
                communicationDeviceChangedListener = null
                debugLog("[WebRTC] Failed to watch communication device: ${error}")
            }
        }
    }

    private fun stopAudioDeviceRouteMonitor(manager: AudioManager) {
        val callback = audioDeviceCallback
        if (callback != null) {
            audioDeviceCallback = null
            try {
                manager.unregisterAudioDeviceCallback(callback)
            } catch (_: Throwable) {
            }
        }

        if (Build.VERSION.SDK_INT >= 31) {
            val listener = communicationDeviceChangedListener
            communicationDeviceChangedListener = null
            if (listener != null) {
                try {
                    manager.removeOnCommunicationDeviceChangedListener(listener)
                } catch (_: Throwable) {
                }
            }
        } else {
            communicationDeviceChangedListener = null
        }
    }

    private fun scheduleCallAudioRouteReapply(forceCaptureRestart: Boolean = false) {
        if (!isCallAudioModeActive) return
        if (!shouldLocalAudioCaptureStayActive() && lastAppliedAudioRouteSignature != null) {
            NativePerformanceDiagnostics.event(
                "audio_route_reapply_skip",
                "reason=muted forceCaptureRestart=$forceCaptureRestart"
            )
            reportPendingRouteChange()
            notifyCallAudioRouteChanged()
            return
        }
        if (forceCaptureRestart) {
            scheduleDelayedCallAudioRouteReapply()
        }
        if (audioRouteReapplyOwner != 0L) return
        val reapplyToken = takeInFlightToken()
        audioRouteReapplyOwner = reapplyToken
        mainHandler.post {
            if (audioRouteReapplyOwner == reapplyToken) audioRouteReapplyOwner = 0L
            val now = SystemClock.uptimeMillis()
            if (now - lastAudioRouteReapplyAtMs < 700L) {
                scheduleDelayedCallAudioRouteReapply()
                return@post
            }
            reapplyCallAudioRoute(forceCaptureRestart = false)
        }
    }

    private fun scheduleDelayedCallAudioRouteReapply() {
        delayedAudioRouteReapplyRunnable?.let { mainHandler.removeCallbacks(it) }
        val reapply = object : Runnable {
            override fun run() {
                if (delayedAudioRouteReapplyRunnable !== this) return
                delayedAudioRouteReapplyRunnable = null
                reapplyCallAudioRoute(forceCaptureRestart = false)
            }
        }
        delayedAudioRouteReapplyRunnable = reapply
        mainHandler.postDelayed(reapply, 450L)
    }

    private fun reapplyCallAudioRoute(forceCaptureRestart: Boolean = false) {
        val manager = audioManager() ?: return
        if (!isCallAudioModeActive) return
        try {
            val startedAt = System.nanoTime()
            val shouldRecord = shouldLocalAudioCaptureStayActive()
            if (!shouldRecord && lastAppliedAudioRouteSignature != null) {
                NativePerformanceDiagnostics.event(
                    "audio_route_reapply_skip",
                    "reason=muted_in_reapply forceCaptureRestart=$forceCaptureRestart"
                )
                reportPendingRouteChange()
                notifyCallAudioRouteChanged()
                return
            }
            lastAudioRouteReapplyAtMs = SystemClock.uptimeMillis()
            NativePerformanceDiagnostics.event("audio_route_reapply", "forceCaptureRestart=$forceCaptureRestart")
            claimCallAudioFocus()
            ensureCommunicationMode(manager)
            val routeChanged = applyPreferredCommunicationRoute(manager)
            applyLocalAudioCaptureState(manager, shouldRecord)
            restartLocalAudioTrackAfterRouteChange(
                routeChanged && shouldRecord,
                "audio route change"
            )
            scheduleLocalAudioCaptureReassertion(shouldRecord)
            reportPendingRouteChange()
            notifyCallAudioRouteChanged()
            NativePerformanceDiagnostics.timingAlways("audio_route_reapply", startedAt, "record=$shouldRecord routeChanged=$routeChanged")
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to re-apply communication route: ${error}")
        }
    }

    private fun notifyCallAudioRouteChanged() {
        val callback = onCallAudioRouteChanged ?: return
        if (audioRouteChangeNotificationOwner != 0L) return
        val notificationToken = takeInFlightToken()
        audioRouteChangeNotificationOwner = notificationToken
        mainHandler.post {
            if (audioRouteChangeNotificationOwner == notificationToken) audioRouteChangeNotificationOwner = 0L
            if (isCallAudioModeActive) {
                callback.invoke()
            }
        }
    }

    private fun applyLocalAudioCaptureState(manager: AudioManager, shouldRecord: Boolean) {
        if (shouldRecord) {
            manager.isMicrophoneMute = false
        }
        audioDeviceModule?.setMicrophoneMute(!shouldRecord)
        audioDeviceModule?.setSpeakerMute(false)
        localAudioTrack?.setEnabled(shouldRecord)
        if (shouldRecord) {
            val producer = audioProducer
            if (
                !audioStartOrEnableInFlight &&
                !audioBandwidthRefreshInFlight &&
                !hasLocalAudioProducer
            ) {
                onLocalAudioProducerLost?.invoke()
                return
            }
            resumeSendProducer(producer)
        }
    }

    private fun forceUnmuteMicrophoneCapture() {
        audioDeviceModule?.setMicrophoneMute(false)
        try {
            audioManager()?.isMicrophoneMute = false
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to unmute system microphone: ${error}")
        }
    }

    private fun reassertCallAudioCaptureIfActive(manager: AudioManager) {
        if (!isCallAudioModeActive) return
        val shouldRecord = shouldLocalAudioCaptureStayActive()
        applyLocalAudioCaptureState(manager, shouldRecord)
        scheduleLocalAudioCaptureReassertion(shouldRecord)
    }

    private fun shouldLocalAudioCaptureStayActive(requested: Boolean): Boolean {
        return localAudioTargetEnabled && (requested || localAudioEnabled || audioStartOrEnableInFlight)
    }

    private fun shouldLocalAudioCaptureStayActive(): Boolean {
        return shouldLocalAudioCaptureStayActive(localAudioTargetEnabled || localAudioEnabled || audioStartOrEnableInFlight)
    }

    private fun scheduleLocalAudioCaptureReassertion(shouldRecord: Boolean) {
        if (!shouldRecord) return
        scheduleLocalAudioCaptureReassertion(250L)
        scheduleLocalAudioCaptureReassertion(1_000L)
        scheduleLocalAudioCaptureReassertion(2_500L)
        scheduleLocalAudioCaptureReassertion(5_000L)
    }

    private fun scheduleLocalAudioCaptureReassertion(delayMs: Long) {
        val generation = audioCaptureReassertionGeneration
        mainHandler.postDelayed({
            val manager = audioManager() ?: return@postDelayed
            if (generation != audioCaptureReassertionGeneration) return@postDelayed
            if (!isCallAudioModeActive) return@postDelayed
            val active = shouldLocalAudioCaptureStayActive()
            var routeChanged = false
            if (active) {
                routeChanged = applyPreferredCommunicationRoute(manager)
            }
            applyLocalAudioCaptureState(manager, active)
            restartLocalAudioTrackAfterRouteChange(routeChanged && active, "audio route reassertion")
            if (routeChanged && active) {
                notifyCallAudioRouteChanged()
            }
        }, delayMs)
    }

    private fun restartLocalAudioTrackAfterRouteChange(routeChanged: Boolean, reason: String) {
        if (!routeChanged) return
        restartLocalAudioTrack(reason)
    }

    private fun restartLocalAudioTrack(reason: String) {
        if (!shouldLocalAudioCaptureStayActive()) return
        if (audioStartOrEnableInFlight || audioBandwidthRefreshInFlight) return
        if (!hasLocalAudioProducer) {
            onLocalAudioProducerLost?.invoke()
            return
        }
        if (audioProducerRouteRecoveryInFlight) return
        if (audioCaptureRestartOwner != 0L) return
        val generation = audioCaptureReassertionGeneration
        val restartToken = takeInFlightToken()
        audioCaptureRestartOwner = restartToken
        debugLog("[WebRTC] Restarting microphone track after ${reason}")
        localAudioTrack?.setEnabled(false)
        mainHandler.postDelayed({
            if (audioCaptureRestartOwner == restartToken) audioCaptureRestartOwner = 0L
            if (generation != audioCaptureReassertionGeneration) return@postDelayed
            if (!isCallAudioModeActive || !shouldLocalAudioCaptureStayActive()) return@postDelayed
            localAudioTrack?.setEnabled(true)
            audioManager()?.let { manager ->
                applyPreferredCommunicationRoute(manager)
                applyLocalAudioCaptureState(manager, true)
            }
            recreateLocalAudioProducerAfterRouteRecovery(reason)
            notifyCallAudioRouteChanged()
        }, 80L)
    }

    private fun recreateLocalAudioProducerAfterRouteRecovery(reason: String) {
        if (isMicrophoneChangeInFlight) return
        if (!isCallAudioModeActive || !shouldLocalAudioCaptureStayActive()) return
        val generation = configurationGeneration
        val socket = socketManager ?: return
        val transport = sendTransport ?: return
        val producerAtSchedule = audioProducer ?: return
        if (!hasUsableProducer(producerAtSchedule)) {
            onLocalAudioProducerLost?.invoke()
            return
        }
        val factory = peerConnectionFactory ?: return

        val recoveryToken = takeInFlightToken()
        audioProducerRouteRecoveryOwner = recoveryToken
        audioRouteRecoveryScope.launch {
            var nextSource: AudioSource? = null
            var nextTrack: AudioTrack? = null
            var nextProducer: Producer? = null

            try {
                if (
                    generation != configurationGeneration ||
                    !isCallAudioModeActive ||
                    !shouldLocalAudioCaptureStayActive()
                ) {
                    return@launch
                }

                configureCallAudioMode(unmuted = true)
                nextSource = factory.createAudioSource(microphoneAudioConstraints())
                nextTrack = factory.createAudioTrack(nextLocalAudioTrackId(), nextSource)
                val track = nextTrack ?: throw ErrorException("Audio track unavailable")
                forceUnmuteMicrophoneCapture()
                track.setEnabled(true)

                markIntentionalLocalAudioProducerClose(producerAtSchedule.id)
                val producedQuality = currentLocalBandwidthQuality
                val replacement = try {
                    produceMicrophoneAudio(transport, track, producedQuality)
                } catch (error: Throwable) {
                    settleFailedMicrophoneReplacement(producerAtSchedule, generation)
                    throw error
                }
                nextProducer = replacement

                if (
                    generation != configurationGeneration ||
                    audioProducer !== producerAtSchedule ||
                    !isCallAudioModeActive
                ) {
                    settleFailedMicrophoneReplacement(producerAtSchedule, generation)
                    return@launch
                }

                val previousTrack = localAudioTrack
                val previousSource = audioSource
                val muted = !localAudioTargetEnabled
                audioSource = nextSource
                localAudioTrack = track
                nextSource = null
                nextTrack = null
                nextProducer = null
                commitMicrophoneReplacement(replacement, producerAtSchedule, producedQuality, muted)

                if (muted) {
                    markMicrophoneProducerMuted(replacement.id, "route recovery")
                } else {
                    notifyLocalAudioEnabled(true)
                    forceUnmuteMicrophoneCapture()
                    audioManager()?.let { manager ->
                        applyPreferredCommunicationRoute(manager)
                        applyLocalAudioCaptureState(manager, true)
                    }
                    markMicrophoneProducerUnmuted(replacement.id, "route recovery")
                }

                try {
                    socket.closeProducer(producerAtSchedule.id)
                } catch (error: Throwable) {
                    debugLog("[WebRTC] Failed to notify SFU of recovered microphone producer close: ${error}")
                }
                closeSendProducer(producerAtSchedule)
                disposeAudioTrack(previousTrack)
                disposeAudioSource(previousSource)
                debugLog("[WebRTC] Recreated microphone producer after ${reason}")
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to recreate microphone producer after ${reason}: ${error}")
                if (
                    generation == configurationGeneration &&
                    isCallAudioModeActive &&
                    shouldLocalAudioCaptureStayActive()
                ) {
                    forceUnmuteMicrophoneCapture()
                    localAudioTrack?.setEnabled(true)
                    if (hasUsableProducer(audioProducer)) {
                        resumeSendProducer(audioProducer)
                    } else {
                        onLocalAudioProducerLost?.invoke()
                    }
                }
            } finally {
                closeUncommittedReplacementProducer(
                    producer = nextProducer,
                    socket = socket,
                    reason = "route recovery",
                )
                disposeAudioTrack(nextTrack)
                disposeAudioSource(nextSource)
                if (generation == configurationGeneration) {
                    if (audioProducerRouteRecoveryOwner == recoveryToken) audioProducerRouteRecoveryOwner = 0L
                    runPendingMicrophoneChanges()
                }
            }
        }
    }

    private suspend fun closeUncommittedReplacementProducer(
        producer: Producer?,
        socket: SocketIOManager,
        reason: String,
    ) {
        val producerId = producer?.id?.trim().orEmpty()
        if (producer == null || producerId.isBlank()) return
        if (producerId != audioProducer?.id?.trim().orEmpty()) {
            try {
                socket.closeProducer(producerId)
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to notify SFU of uncommitted microphone producer close after ${reason}: ${error}")
            }
        }
        closeSendProducer(producer)
    }

    private fun recoverCallAudioAfterAdmError(reason: String, recoverCapture: Boolean) {
        mainHandler.post {
            if (!isCallAudioModeActive) return@post
            debugLog("[WebRTC] Reasserting call audio after ${reason}")
            val shouldRecoverCapture = recoverCapture && shouldLocalAudioCaptureStayActive()
            configureCallAudioMode(unmuted = shouldRecoverCapture)
            if (shouldRecoverCapture) {
                if (localAudioTrack == null || !hasUsableProducer(audioProducer)) {
                    onLocalAudioProducerLost?.invoke()
                } else {
                    restartLocalAudioTrack(reason)
                }
            }
            notifyCallAudioRouteChanged()
        }
    }

    private fun deviceLabel(info: AudioDeviceInfo): String {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Speaker"
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Earpiece"
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> "Phone microphone"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> {
                val name = info.productName?.toString()
                if (name.isNullOrBlank()) "Bluetooth" else name
            }
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired headset"
            AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE -> "USB audio"
            else -> {
                val name = info.productName?.toString()
                if (name.isNullOrBlank()) "Audio device" else name
            }
        }
    }

    private fun isExternalCallRoute(info: AudioDeviceInfo): Boolean {
        return when (info.type) {
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> true
            else -> false
        }
    }

    private fun isBluetoothRoute(info: AudioDeviceInfo): Boolean {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> true
            else -> false
        }
    }

    private fun isBluetoothOutputOnlyRoute(info: AudioDeviceInfo): Boolean {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> true
            else -> false
        }
    }

    private fun canApplyCommunicationRoute(info: AudioDeviceInfo): Boolean {
        return Build.VERSION.SDK_INT < 31 ||
            !isBluetoothRoute(info) ||
            PermissionHelper.hasBluetoothConnectPermission()
    }

    private fun communicationRouteCandidates(devices: List<AudioDeviceInfo>): List<AudioDeviceInfo> {
        if (Build.VERSION.SDK_INT < 31 || PermissionHelper.hasBluetoothConnectPermission()) {
            return devices
        }
        return devices.filter { canApplyCommunicationRoute(it) }
    }

    private fun isInputCapableCallRoute(info: AudioDeviceInfo): Boolean {
        if (!isAudioInputSource(info)) return false
        return when (info.type) {
            AudioDeviceInfo.TYPE_BUILTIN_MIC,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET -> true
            else -> false
        }
    }

    private fun isOutputCapableCallRoute(info: AudioDeviceInfo): Boolean {
        if (!isAudioOutputSink(info)) return false
        return when (info.type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> true
            else -> false
        }
    }

    private fun callRoutePriority(info: AudioDeviceInfo): Int {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> 0
            AudioDeviceInfo.TYPE_BLE_HEADSET -> 1
            AudioDeviceInfo.TYPE_WIRED_HEADSET -> 2
            AudioDeviceInfo.TYPE_USB_HEADSET -> 3
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> 4
            AudioDeviceInfo.TYPE_USB_DEVICE -> 5
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> 6
            AudioDeviceInfo.TYPE_BLE_SPEAKER -> 7
            AudioDeviceInfo.TYPE_HEARING_AID -> 8
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> 9
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> 10
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> 11
            else -> 20
        }
    }

    private fun sortedCallRoutes(devices: List<AudioDeviceInfo>): List<AudioDeviceInfo> {
        return devices.sortedWith(compareBy<AudioDeviceInfo> { callRoutePriority(it) }.thenBy { deviceLabel(it) })
    }

    private fun dedupeAudioDevices(devices: List<AudioDeviceInfo>): List<AudioDeviceInfo> {
        val seen = mutableSetOf<String>()
        return devices.filter {
            seen.add("${it.type}:${it.id}:${audioDeviceDirectionKey(it)}")
        }
    }

    private enum class AudioDeviceSelectionDirection(val prefix: String) {
        input("in"),
        output("out")
    }

    private fun audioDeviceSelectionId(
        info: AudioDeviceInfo,
        direction: AudioDeviceSelectionDirection
    ): String {
        return "${direction.prefix}:${info.id}"
    }

    private fun audioDeviceIdMatches(
        selectionId: String?,
        info: AudioDeviceInfo,
        direction: AudioDeviceSelectionDirection? = null
    ): Boolean {
        val trimmed = selectionId?.trim().orEmpty()
        if (trimmed.isEmpty()) return false

        val separator = trimmed.indexOf(':')
        if (separator > 0) {
            val prefix = trimmed.substring(0, separator)
            val rawId = trimmed.substring(separator + 1)
            if (direction != null && prefix != direction.prefix) {
                return false
            }
            if (prefix == AudioDeviceSelectionDirection.input.prefix ||
                prefix == AudioDeviceSelectionDirection.output.prefix
            ) {
                return rawId == info.id.toString()
            }
        }

        return trimmed == info.id.toString()
    }

    private fun audioDeviceDirectionKey(info: AudioDeviceInfo): String {
        val source = try {
            info.isSource
        } catch (_: Throwable) {
            false
        }
        val sink = try {
            info.isSink
        } catch (_: Throwable) {
            false
        }
        return "${source}:${sink}"
    }

    private fun isAudioInputSource(info: AudioDeviceInfo): Boolean {
        return try {
            info.isSource
        } catch (_: Throwable) {
            false
        }
    }

    private fun isAudioOutputSink(info: AudioDeviceInfo): Boolean {
        return try {
            info.isSink
        } catch (_: Throwable) {
            false
        }
    }

    private fun safeAudioDevices(manager: AudioManager, flags: Int): List<AudioDeviceInfo> {
        return try {
            manager.getDevices(flags).toList()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to list audio devices: ${error}")
            emptyList()
        }
    }

    private fun communicationDevices(manager: AudioManager): List<AudioDeviceInfo> {
        return if (Build.VERSION.SDK_INT >= 31) {
            val hasBluetoothPermission = PermissionHelper.hasBluetoothConnectPermission()
            try {
                val devices = manager.availableCommunicationDevices
                if (hasBluetoothPermission) {
                    devices
                } else {
                    devices.filterNot { isBluetoothRoute(it) }
                }
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to list communication devices: ${error}")
                val fallback = safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS) +
                    safeAudioDevices(manager, AudioManager.GET_DEVICES_INPUTS)
                fallback.filter { !isBluetoothRoute(it) || hasBluetoothPermission }
            }
        } else {
            safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS)
        }
    }

    private fun callRouteDevices(manager: AudioManager): List<AudioDeviceInfo> {
        return if (Build.VERSION.SDK_INT >= 31) {
            dedupeAudioDevices(
                communicationDevices(manager) +
                    safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS) +
                    safeAudioDevices(manager, AudioManager.GET_DEVICES_INPUTS)
            )
        } else {
            dedupeAudioDevices(
                safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS) +
                    safeAudioDevices(manager, AudioManager.GET_DEVICES_INPUTS)
            )
        }
    }

    private fun currentCommunicationDevice(manager: AudioManager): AudioDeviceInfo? {
        if (Build.VERSION.SDK_INT < 31) {
            return null
        }
        return try {
            manager.communicationDevice
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to read communication device: ${error}")
            null
        }
    }

    private fun selectedRouteNeedsBluetoothConnectPermission(manager: AudioManager): Boolean {
        if (Build.VERSION.SDK_INT < 31 || PermissionHelper.hasBluetoothConnectPermission()) {
            return false
        }
        val selectedIds = listOfNotNull(selectedAudioInputDeviceId, selectedAudioOutputDeviceId)
            .filter { it.isNotBlank() }
        if (selectedIds.isEmpty()) return false

        val devices = safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS) +
            safeAudioDevices(manager, AudioManager.GET_DEVICES_INPUTS)
        return devices.any { info ->
            selectedIds.any { audioDeviceIdMatches(it, info) } && isBluetoothRoute(info)
        }
    }

    private fun isPermissionHiddenBluetoothRoute(manager: AudioManager, selectedId: String): Boolean {
        if (Build.VERSION.SDK_INT < 31 || PermissionHelper.hasBluetoothConnectPermission()) {
            return false
        }
        val devices = safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS) +
            safeAudioDevices(manager, AudioManager.GET_DEVICES_INPUTS)
        return devices.any { info ->
            audioDeviceIdMatches(selectedId, info) && isBluetoothRoute(info)
        }
    }

    private fun hasVisibleBluetoothCallRoute(manager: AudioManager): Boolean {
        if (Build.VERSION.SDK_INT < 31) {
            return false
        }
        try {
            if (manager.availableCommunicationDevices.any { isBluetoothRoute(it) }) {
                return true
            }
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to inspect Bluetooth communication routes: ${error}")
        }
        val devices = safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS) +
            safeAudioDevices(manager, AudioManager.GET_DEVICES_INPUTS)
        return devices.any { isBluetoothRoute(it) }
    }

    private fun inputDevices(manager: AudioManager): List<AudioDeviceInfo> {
        return sortedCallRoutes(callRouteDevices(manager).filter { isInputCapableCallRoute(it) })
    }

    private fun outputDevices(manager: AudioManager): List<AudioDeviceInfo> {
        val devices = if (Build.VERSION.SDK_INT >= 31) {
            communicationDevices(manager)
        } else {
            callRouteDevices(manager)
        }
        return sortedCallRoutes(devices.filter { isOutputCapableCallRoute(it) })
    }

    private fun bestCaptureInput(
        manager: AudioManager,
        routeDevices: List<AudioDeviceInfo> = emptyList(),
        selectedInputId: String?,
        preferredOutput: AudioDeviceInfo?
    ): AudioDeviceInfo? {
        val sourceDevices = if (routeDevices.isEmpty()) {
            inputDevices(manager)
        } else {
            sortedCallRoutes(
                dedupeAudioDevices(routeDevices + inputDevices(manager))
                    .filter { isInputCapableCallRoute(it) }
            )
        }
        val inputCandidates = communicationRouteCandidates(
            sourceDevices
        )
        if (!selectedInputId.isNullOrBlank()) {
            inputCandidates.firstOrNull { audioDeviceIdMatches(selectedInputId, it, AudioDeviceSelectionDirection.input) }?.let { return it }
            routeDevices.firstOrNull {
                audioDeviceIdMatches(selectedInputId, it, AudioDeviceSelectionDirection.input) &&
                    isInputCapableCallRoute(it) &&
                    canApplyCommunicationRoute(it)
            }?.let { return it }
        }

        preferredOutput
            ?.takeIf { isInputCapableCallRoute(it) && canApplyCommunicationRoute(it) }
            ?.let { return it }
        inputCandidates.firstOrNull { isExternalCallRoute(it) }?.let { return it }
        inputCandidates.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }?.let { return it }
        return inputCandidates.firstOrNull()
    }

    private fun applyAudioModuleInputDevice(device: AudioDeviceInfo?) {
        try {
            audioDeviceModule?.setPreferredInputDevice(device)
        } catch (error: Throwable) {
            debugLog("[WebRTC] Failed to apply preferred input device: ${error}")
        }
    }

    private fun audioRouteKey(device: AudioDeviceInfo?): String {
        return if (device == null) "default" else "${device.type}:${device.id}"
    }

    private fun rememberAppliedAudioRoute(
        output: AudioDeviceInfo?,
        input: AudioDeviceInfo?
    ): Boolean {
        val signature = "${audioRouteKey(output)}|${audioRouteKey(input)}"
        val changed = signature != lastAppliedAudioRouteSignature
        lastAppliedAudioRouteSignature = signature
        return changed
    }

    private fun isSameAudioDevice(lhs: AudioDeviceInfo?, rhs: AudioDeviceInfo?): Boolean {
        return lhs != null && rhs != null && lhs.id == rhs.id && lhs.type == rhs.type
    }

    private fun isSameNullableAudioDevice(lhs: AudioDeviceInfo?, rhs: AudioDeviceInfo?): Boolean {
        return (lhs == null && rhs == null) || isSameAudioDevice(lhs, rhs)
    }

    private fun defaultCommunicationTarget(
        devices: List<AudioDeviceInfo>,
        shouldRecord: Boolean,
        excluding: AudioDeviceInfo? = null,
        hasCaptureInput: Boolean = !shouldRecord || devices.any { isInputCapableCallRoute(it) }
    ): AudioDeviceInfo? {
        val candidates = devices.filterNot { isSameAudioDevice(it, excluding) }
        val fullDuplexExternal = candidates.firstOrNull {
            isExternalCallRoute(it) &&
                isInputCapableCallRoute(it) &&
                isOutputCapableCallRoute(it)
        }
        if (fullDuplexExternal != null) {
            return fullDuplexExternal
        }

        val outputOnlyExternal = automaticExternalOutput(candidates, shouldRecord, hasCaptureInput)
        if (outputOnlyExternal != null) {
            return outputOnlyExternal
        }

        return candidates.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        } ?: candidates.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
        } ?: candidates.firstOrNull {
            isExternalCallRoute(it) &&
                isOutputCapableCallRoute(it)
        }
    }

    private fun automaticExternalOutput(
        devices: List<AudioDeviceInfo>,
        shouldRecord: Boolean,
        hasCaptureInput: Boolean = !shouldRecord || devices.any { isInputCapableCallRoute(it) }
    ): AudioDeviceInfo? {
        return devices.firstOrNull {
            isExternalCallRoute(it) &&
                isOutputCapableCallRoute(it) &&
                (!isBluetoothOutputOnlyRoute(it) || hasCaptureInput)
        }
    }

    private fun applyCommunicationDevice(
        manager: AudioManager,
        target: AudioDeviceInfo?
    ): Boolean {
        if (Build.VERSION.SDK_INT < 31) {
            return true
        }

        ownCommunicationDeviceRequestAtMs = SystemClock.uptimeMillis()
        AudioRouteOwnerBridge.noteSetCommunicationDevice()
        return if (target != null) {
            manager.setCommunicationDevice(target)
        } else {
            manager.clearCommunicationDevice()
            true
        }
    }

    private fun reportedCommunicationRouteAfterApply(
        manager: AudioManager,
        requested: AudioDeviceInfo?
    ): AudioDeviceInfo? {
        if (Build.VERSION.SDK_INT < 31) return requested

        val current = currentCommunicationDevice(manager)
        if (requested != null && !isSameAudioDevice(current, requested)) {
            val mismatchSignature = audioRouteKey(requested)
            if (audioRouteMismatchSignature != mismatchSignature) {
                audioRouteMismatchSignature = mismatchSignature
                audioRouteMismatchReapplyAttempts = 0
            }
            if (audioRouteMismatchReapplyAttempts < 3) {
                audioRouteMismatchReapplyAttempts += 1
                scheduleDelayedCallAudioRouteReapply()
            }
        } else {
            audioRouteMismatchSignature = null
            audioRouteMismatchReapplyAttempts = 0
        }
        return current
    }

    private fun fallbackOutputDevice(devices: List<AudioDeviceInfo>): AudioDeviceInfo? {
        return devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            ?: devices.firstOrNull { isOutputCapableCallRoute(it) }
    }

    private fun applyPreferredCommunicationRoute(manager: AudioManager): Boolean {
        normalizeSelectedAudioRouteIds(manager)

        val selectedOutput = selectedAudioOutputDeviceId
        val selectedInput = selectedAudioInputDeviceId
        if (Build.VERSION.SDK_INT >= 31) {
            val routeDevices = communicationRouteCandidates(sortedCallRoutes(callRouteDevices(manager)))
            val outputCandidates = outputDevices(manager)
            val shouldRecord = shouldLocalAudioCaptureStayActive()
            val selectedOutputDevice =
                selectedOutput?.let { id ->
                    outputCandidates.firstOrNull {
                        audioDeviceIdMatches(id, it, AudioDeviceSelectionDirection.output)
                    }
                }
            val selectedInputDevice =
                selectedInput?.let { id ->
                    routeDevices.firstOrNull {
                        audioDeviceIdMatches(id, it, AudioDeviceSelectionDirection.input) &&
                            isInputCapableCallRoute(it)
                    }
                }
            val selectedOutputForCommunication = selectedOutputDevice
            val selectedInputForCommunication =
                selectedInputDevice?.takeIf { isOutputCapableCallRoute(it) }
            val hasCaptureInput = !shouldRecord || routeDevices.any { isInputCapableCallRoute(it) }
            val target = selectedOutputForCommunication
                ?: selectedInputForCommunication
                ?: defaultCommunicationTarget(outputCandidates, shouldRecord, hasCaptureInput = hasCaptureInput)
            try {
                val currentTarget = currentCommunicationDevice(manager)
                val appliedTarget = if (isSameNullableAudioDevice(currentTarget, target)) {
                    target
                } else if (applyCommunicationDevice(manager, target)) {
                    target
                } else {
                    val fallbackTarget = defaultCommunicationTarget(
                        devices = outputCandidates,
                        shouldRecord = shouldRecord,
                        excluding = target,
                        hasCaptureInput = hasCaptureInput
                    )
                    if (applyCommunicationDevice(manager, fallbackTarget)) {
                        fallbackTarget
                    } else {
                        manager.clearCommunicationDevice()
                        null
                    }
                }
                val preferredInput = selectedInputDevice ?: bestCaptureInput(
                    manager = manager,
                    routeDevices = routeDevices,
                    selectedInputId = selectedInput,
                    preferredOutput = appliedTarget
                )
                applyAudioModuleInputDevice(preferredInput)
                val reportedTarget = if (isSameNullableAudioDevice(currentTarget, appliedTarget)) {
                    currentTarget
                } else {
                    reportedCommunicationRouteAfterApply(manager, appliedTarget)
                }
                return rememberAppliedAudioRoute(reportedTarget, preferredInput)
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to apply communication route: ${error}")
                val fallbackInput = bestCaptureInput(
                    manager = manager,
                    routeDevices = routeDevices,
                    selectedInputId = null,
                    preferredOutput = null
                )
                applyAudioModuleInputDevice(fallbackInput)
                return rememberAppliedAudioRoute(currentCommunicationDevice(manager), fallbackInput)
            }
        }

        var preferredInput: AudioDeviceInfo? = null
        val shouldRecord = shouldLocalAudioCaptureStayActive()
        @Suppress("DEPRECATION")
        if (!selectedOutput.isNullOrBlank()) {
            val target = outputDevices(manager)
                .firstOrNull { audioDeviceIdMatches(selectedOutput, it, AudioDeviceSelectionDirection.output) }
            if (target != null) {
                setSpeakerphoneEnabled(manager, target.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
                setBluetoothScoEnabled(manager, target.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
                if (isInputCapableCallRoute(target)) {
                    preferredInput = target
                }
                if (!selectedInput.isNullOrBlank()) {
                    preferredInput = inputDevices(manager).firstOrNull {
                        audioDeviceIdMatches(selectedInput, it, AudioDeviceSelectionDirection.input)
                    }
                        ?: preferredInput
                }
                val appliedInput = preferredInput ?: bestCaptureInput(
                    manager = manager,
                    selectedInputId = selectedInput,
                    preferredOutput = target
                )
                applyAudioModuleInputDevice(appliedInput)
                return rememberAppliedAudioRoute(target, appliedInput)
            }
        }

        if (!selectedInput.isNullOrBlank()) {
            val target = inputDevices(manager).firstOrNull {
                audioDeviceIdMatches(selectedInput, it, AudioDeviceSelectionDirection.input)
            }
            if (target != null) {
                val routeOutputs = sortedCallRoutes(outputDevices(manager))
                val externalOutput = automaticExternalOutput(
                    devices = routeOutputs,
                    shouldRecord = shouldRecord,
                    hasCaptureInput = true
                )
                setSpeakerphoneEnabled(manager, externalOutput == null)
                setBluetoothScoEnabled(manager, externalOutput?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
                val appliedInput = bestCaptureInput(
                    manager = manager,
                    routeDevices = routeOutputs,
                    selectedInputId = selectedInput,
                    preferredOutput = externalOutput
                ) ?: target
                applyAudioModuleInputDevice(appliedInput)
                return rememberAppliedAudioRoute(
                    externalOutput ?: fallbackOutputDevice(routeOutputs),
                    appliedInput
                )
            }
        }

        val outputs = sortedCallRoutes(outputDevices(manager))
        val external = automaticExternalOutput(
            devices = outputs,
            shouldRecord = shouldRecord,
            hasCaptureInput = !shouldRecord || inputDevices(manager).isNotEmpty()
        )
        @Suppress("DEPRECATION")
        setSpeakerphoneEnabled(manager, external == null)
        setBluetoothScoEnabled(manager, external?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
        val appliedInput = bestCaptureInput(
            manager = manager,
            routeDevices = outputs,
            selectedInputId = selectedInput,
            preferredOutput = external
        )
        applyAudioModuleInputDevice(appliedInput)
        return rememberAppliedAudioRoute(external ?: fallbackOutputDevice(outputs), appliedInput)
    }

    private fun normalizeSelectedAudioRouteIds(manager: AudioManager) {
        val selectedInput = selectedAudioInputDeviceId
        if (!selectedInput.isNullOrBlank()) {
            val inputs = inputDevices(manager)
            if (inputs.none { audioDeviceIdMatches(selectedInput, it, AudioDeviceSelectionDirection.input) } &&
                !isPermissionHiddenBluetoothRoute(manager, selectedInput)
            ) {
                selectedAudioInputDeviceId = null
            }
        }

        val selectedOutput = selectedAudioOutputDeviceId
        if (!selectedOutput.isNullOrBlank()) {
            val outputs = outputDevices(manager)
            if (outputs.none { audioDeviceIdMatches(selectedOutput, it, AudioDeviceSelectionDirection.output) } &&
                !isPermissionHiddenBluetoothRoute(manager, selectedOutput)
            ) {
                selectedAudioOutputDeviceId = null
            }
        }
    }

    internal fun activateCallAudioSession() {
        configureCallAudioMode(unmuted = shouldLocalAudioCaptureStayActive())
    }

    @Suppress("DEPRECATION")
    private fun setSpeakerphoneEnabled(manager: AudioManager, enabled: Boolean) {
        try {
            if (manager.isSpeakerphoneOn == enabled) return
            manager.isSpeakerphoneOn = enabled
        } catch (_: Throwable) {
        }
    }

    private fun setBluetoothScoEnabled(manager: AudioManager, enabled: Boolean) {
        @Suppress("DEPRECATION")
        try {
            if (manager.isBluetoothScoOn == enabled) return
            manager.isBluetoothScoOn = enabled
            if (enabled) {
                manager.startBluetoothSco()
            } else {
                manager.stopBluetoothSco()
            }
        } catch (_: Throwable) {
        }
    }

    internal fun availableAudioInputs(): skip.lib.Array<AudioDevice> {
        val manager = audioManager() ?: return skip.lib.Array()
        val out = mutableListOf<AudioDevice>()
        val seenIds = mutableSetOf<String>()
        val labelCounts = mutableMapOf<String, Int>()
        for (info in inputDevices(manager)) {
            appendAudioDeviceOption(info, AudioDeviceSelectionDirection.input, out, seenIds, labelCounts)
        }
        return skip.lib.Array(out)
    }

    internal fun availableAudioOutputs(): skip.lib.Array<AudioDevice> {
        val manager = audioManager() ?: return skip.lib.Array()
        val out = mutableListOf<AudioDevice>()
        val seenIds = mutableSetOf<String>()
        val labelCounts = mutableMapOf<String, Int>()
        val routeDevices = outputDevices(manager)
        for (info in sortedCallRoutes(routeDevices)) {

            if (info.type == AudioDeviceInfo.TYPE_TELEPHONY) {
                continue
            }
            appendAudioDeviceOption(info, AudioDeviceSelectionDirection.output, out, seenIds, labelCounts)
        }
        return skip.lib.Array(out)
    }

    private fun appendAudioDeviceOption(
        info: AudioDeviceInfo,
        direction: AudioDeviceSelectionDirection,
        out: MutableList<AudioDevice>,
        seenIds: MutableSet<String>,
        labelCounts: MutableMap<String, Int>
    ) {
        val id = audioDeviceSelectionId(info, direction)
        if (!seenIds.add(id)) return

        val baseLabel = deviceLabel(info)
        val count = (labelCounts[baseLabel] ?: 0) + 1
        labelCounts[baseLabel] = count
        val label = if (count == 1) baseLabel else "$baseLabel $count"
        out.add(AudioDevice(id = id, label = label))
    }

    internal fun currentAudioInputId(): String? {
        val manager = audioManager() ?: return null
        val selected = selectedAudioInputDeviceId
        val inputs = inputDevices(manager)
        if (!selected.isNullOrBlank() && inputs.any { audioDeviceIdMatches(selected, it, AudioDeviceSelectionDirection.input) }) {
            return selected
        }
        val routeDevices = callRouteDevices(manager)
        val activeOutput = currentCommunicationDevice(manager)
        val inferredInput = bestCaptureInput(
            manager = manager,
            routeDevices = routeDevices,
            selectedInputId = null,
            preferredOutput = activeOutput
        )
        return inferredInput
            ?.takeIf { input -> inputs.any { it.id == input.id && it.type == input.type } }
            ?.id
            ?.toString()
            ?.let { "in:$it" }
    }

    internal fun currentAudioOutputId(): String? {
        val manager = audioManager() ?: return null
        val selected = selectedAudioOutputDeviceId
        if (Build.VERSION.SDK_INT >= 31) {
            val outputs = outputDevices(manager)
            if (!selected.isNullOrBlank() && outputs.any { audioDeviceIdMatches(selected, it, AudioDeviceSelectionDirection.output) }) {
                return selected
            }
            currentCommunicationDevice(manager)
                ?.takeIf { current -> outputs.any { it.id == current.id } }
                ?.let { return audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) }
            return sortedCallRoutes(outputs).firstOrNull { isExternalCallRoute(it) }
                ?.let { audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) }
                ?: outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                    ?.let { audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) }
                ?: outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
                    ?.let { audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) }
        }

        if (!selected.isNullOrBlank()) {
            val outputs = outputDevices(manager)
            if (outputs.any { audioDeviceIdMatches(selected, it, AudioDeviceSelectionDirection.output) }) {
                return selected
            }
        }
        val speakerOn = manager.isSpeakerphoneOn
        val devices = outputDevices(manager)
        val wanted = if (speakerOn) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
        return devices.firstOrNull { it.type == wanted }
            ?.let { audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) }
    }

    internal fun selectAudioInput(deviceId: String) {
        ensureRouteOwnerAttached()
        routeOwner.requestInput(id = deviceId)
    }

    internal fun selectAudioOutput(deviceId: String) {
        ensureRouteOwnerAttached()
        routeOwner.requestRoute(id = deviceId)
    }

    private fun applyOwnerInputTarget(deviceId: String): Boolean {
        val manager = audioManager() ?: return false
        val trimmed = deviceId.trim()
        selectedAudioInputDeviceId = if (trimmed.isEmpty()) {
            null
        } else {
            val isSelectable = inputDevices(manager).any {
                audioDeviceIdMatches(trimmed, it, AudioDeviceSelectionDirection.input)
            }
            if (!isSelectable && !isPermissionHiddenBluetoothRoute(manager, trimmed)) {
                debugLog("[WebRTC] Ignoring unavailable audio input route: $trimmed")
                return false
            }
            trimmed
        }
        ensureCommunicationMode(manager)
        if (selectedRouteNeedsBluetoothConnectPermission(manager)) {
            val routeChanged = applyPreferredCommunicationRoute(manager)
            reassertCallAudioCaptureIfActive(manager)
            restartLocalAudioTrackAfterRouteChange(routeChanged && shouldLocalAudioCaptureStayActive(), "audio input selection")
            notifyCallAudioRouteChanged()

            requestBluetoothConnectPermissionThenReapplyRoute()
            publishRouteState()
            return true
        }
        val routeChanged = applyPreferredCommunicationRoute(manager)
        reassertCallAudioCaptureIfActive(manager)
        restartLocalAudioTrackAfterRouteChange(routeChanged && shouldLocalAudioCaptureStayActive(), "audio input selection")
        notifyCallAudioRouteChanged()
        publishRouteState()
        return true
    }

    private fun applyOwnerOutputTarget(deviceId: String): Boolean {

        mainHandler.postDelayed({ routeOwner.checkPendingTimeout() }, 3_100L)
        val manager = audioManager() ?: return false
        val trimmed = deviceId.trim()
        selectedAudioOutputDeviceId = if (trimmed.isEmpty()) {
            null
        } else {
            val isSelectable = outputDevices(manager).any {
                audioDeviceIdMatches(trimmed, it, AudioDeviceSelectionDirection.output)
            }
            if (!isSelectable && !isPermissionHiddenBluetoothRoute(manager, trimmed)) {
                debugLog("[WebRTC] Ignoring unavailable audio output route: $trimmed")
                return false
            }
            trimmed
        }

        ensureCommunicationMode(manager)

        if (selectedRouteNeedsBluetoothConnectPermission(manager)) {
            val routeChanged = applyPreferredCommunicationRoute(manager)
            reassertCallAudioCaptureIfActive(manager)
            restartLocalAudioTrackAfterRouteChange(routeChanged && shouldLocalAudioCaptureStayActive(), "audio output selection")
            notifyCallAudioRouteChanged()

            requestBluetoothConnectPermissionThenReapplyRoute()
            publishRouteState()
            return true
        }

        val routeChanged = applyPreferredCommunicationRoute(manager)
        reassertCallAudioCaptureIfActive(manager)
        restartLocalAudioTrackAfterRouteChange(routeChanged && shouldLocalAudioCaptureStayActive(), "audio output selection")
        notifyCallAudioRouteChanged()
        publishRouteState()
        return true
    }

    private fun adoptOwnerOutputTarget(deviceId: String) {
        val trimmed = deviceId.trim()
        selectedAudioOutputDeviceId = if (trimmed.isEmpty()) null else trimmed
    }

    private fun ensureRouteOwnerAttached() {
        if (routeOwnerAttached) return
        routeOwnerAttached = true
        routeOwner.backend = AudioRouteBackend(
            applyOutput = { id -> applyOwnerOutputTarget(id) },
            adoptOutput = { id -> adoptOwnerOutputTarget(id) },
            applyInput = { id -> applyOwnerInputTarget(id) },
            requestBluetoothAccess = { requestBluetoothAccessFromRouteSheet() },
            refresh = { publishRouteState() },
        )
    }

    private fun noteRouteChange(reason: AudioRouteChangeReason) {
        if (pendingRouteChangeReason == null) {
            pendingRouteChangePreviousId = lastPublishedRouteId
        }
        pendingRouteChangeReason = reason
    }

    private fun reportPendingRouteChange() {
        val reason = pendingRouteChangeReason
        if (reason == null) {
            publishRouteState()
            return
        }
        pendingRouteChangeReason = null
        val previousId = pendingRouteChangePreviousId
        pendingRouteChangePreviousId = ""
        val state = buildRoutePlatformState() ?: return
        rememberRouteState(state)
        routeOwner.handleRouteChange(reason, previousId = previousId, state = state)
    }

    private fun handleCommunicationDeviceChanged(device: AudioDeviceInfo?) {
        if (!isCallAudioModeActive) return
        val nowMs = SystemClock.uptimeMillis()

        val isOwn = ownCommunicationDeviceRequestAtMs >= 0L &&
            nowMs - ownCommunicationDeviceRequestAtMs <= AudioRouteChangePolicy.ownRequestWindowMillis.toLong()
        if (isOwn) {
            publishRouteState()
            return
        }
        val newId = device?.let { audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) } ?: ""
        val previousId = lastPublishedRouteId
        val previousIds = lastRouteOptionIds
        val state = buildRoutePlatformState() ?: return
        val currentIds = routeOptionIds(state)
        val reason = AudioRouteChangePolicy.classifyCommunicationDeviceChange(
            previousId = previousId,
            newId = newId,
            previousAvailableIds = skip.lib.Array(previousIds),
            currentAvailableIds = skip.lib.Array(currentIds),
        )
        when (reason) {
            AudioRouteChangeReason.routeOverride -> {
                rememberRouteState(state)
                routeOwner.handleRouteChange(reason, previousId = previousId, state = state)
                restartLocalAudioTrackAfterRouteChange(shouldLocalAudioCaptureStayActive(), "communication device chosen in system UI")
                notifyCallAudioRouteChanged()
            }
            AudioRouteChangeReason.oldDeviceUnavailable,
            AudioRouteChangeReason.newDeviceAvailable -> {
                noteRouteChange(reason)
                scheduleCallAudioRouteReapply(forceCaptureRestart = shouldLocalAudioCaptureStayActive())
            }
            else -> {
                scheduleCallAudioRouteReapply(forceCaptureRestart = shouldLocalAudioCaptureStayActive())
            }
        }
    }

    private fun rememberRouteState(state: AudioRoutePlatformState) {
        lastPublishedRouteId = state.currentId
        lastRouteOptionIds = routeOptionIds(state)
        val manager = audioManager()
        lastRouteDeviceIds = if (manager == null) {
            emptySet()
        } else {
            (safeAudioDevices(manager, AudioManager.GET_DEVICES_OUTPUTS) +
                safeAudioDevices(manager, AudioManager.GET_DEVICES_INPUTS)).map { it.id.toString() }.toSet()
        }
    }

    private fun routeOptionIds(state: AudioRoutePlatformState): List<String> {
        val ids = mutableListOf<String>()
        for (option in state.options) {
            ids.add(option.id)
        }
        return ids
    }

    private fun publishRouteState() {
        val state = buildRoutePlatformState() ?: return
        rememberRouteState(state)
        routeOwner.publish(state)
    }

    private fun buildRoutePlatformState(): AudioRoutePlatformState? {
        val manager = audioManager() ?: return null
        val context = ProcessInfo.processInfo.androidContext
        val outputs = sortedCallRoutes(outputDevices(manager)).filter { it.type != AudioDeviceInfo.TYPE_TELEPHONY }
        val devices = outputs.map {
            AndroidRouteDevice(
                id = audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output),
                type = it.type,
                productName = it.productName?.toString(),
            )
        }
        val currentId = if (Build.VERSION.SDK_INT >= 31) {
            currentCommunicationDevice(manager)
                ?.takeIf { current -> outputs.any { isSameAudioDevice(it, current) } }
                ?.let { audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) }
                ?: ""
        } else {
            currentAudioOutputId() ?: ""
        }
        val defaultTarget = defaultCommunicationTarget(outputs, shouldLocalAudioCaptureStayActive())
        val granted = Build.VERSION.SDK_INT < 31 || PermissionHelper.hasBluetoothConnectPermission()
        val activity = UIApplication.shared.androidActivity
        val access = AudioRouteOwnerBridge.bluetoothAccess(
            sdk = Build.VERSION.SDK_INT,
            granted = granted,
            bluetoothPresent = !granted && hasVisibleBluetoothCallRoute(manager),
            deniedOnce = bluetoothAccessDeniedOnce,
            canAskAgain = activity == null || AudioRouteOwnerBridge.canAskBluetoothAgain(activity),
        )
        return AudioRouteOwnerBridge.platformState(
            devices = devices,
            currentId = currentId,
            defaultId = defaultTarget?.let { audioDeviceSelectionId(it, AudioDeviceSelectionDirection.output) } ?: "",
            bluetoothAccess = access,
            resolver = ContextResourceResolver(context),
        )
    }

    private fun requestBluetoothAccessFromRouteSheet() {
        if (Build.VERSION.SDK_INT < 31 || PermissionHelper.hasBluetoothConnectPermission()) {
            publishRouteState()
            return
        }
        val activity = UIApplication.shared.androidActivity
        if (bluetoothAccessDeniedOnce && activity != null && !AudioRouteOwnerBridge.canAskBluetoothAgain(activity)) {
            AudioRouteOwnerBridge.openAppSettings(activity)
            return
        }
        if (bluetoothConnectPermissionRequestToken != null) return
        var completedSynchronously = false
        val token = PermissionHelper.requestBluetoothConnectPermission { granted ->
            completedSynchronously = true
            bluetoothConnectPermissionRequestToken = null
            bluetoothAccessDeniedOnce = !granted
            val manager = audioManager()
            val bluetooth = if (granted && manager != null) {
                sortedCallRoutes(outputDevices(manager)).firstOrNull { isBluetoothRoute(it) }
            } else {
                null
            }
            if (bluetooth != null) {
                routeOwner.requestRoute(id = audioDeviceSelectionId(bluetooth, AudioDeviceSelectionDirection.output))
            } else if (granted) {
                reapplyCallAudioRoute(forceCaptureRestart = false)
            }
            publishRouteState()
        }
        bluetoothConnectPermissionRequestToken = if (completedSynchronously) null else token
    }

    private fun requestBluetoothConnectPermissionThenReapplyRoute() {
        if (bluetoothConnectPermissionRequestToken != null) {
            return
        }
        var completedSynchronously = false
        val token = PermissionHelper.requestBluetoothConnectPermission { granted ->
            completedSynchronously = true
            bluetoothConnectPermissionRequestToken = null
            reapplyCallAudioRoute(forceCaptureRestart = false)
        }
        bluetoothConnectPermissionRequestToken = if (completedSynchronously) null else token
    }

    internal fun testSpeaker() {
        playTestTone()
    }

    private var testToneTrack: android.media.AudioTrack? = null

    internal fun playTestTone() {
        releaseTestTone()
        try {
            val count = TestTonePolicy.sampleCount
            val pcm = ShortArray(count) { index ->
                val value = TestTonePolicy.sample(index).coerceIn(-1.0, 1.0)
                (value * Short.MAX_VALUE).toInt().toShort()
            }
            val track = android.media.AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                .setAudioFormat(
                    android.media.AudioFormat.Builder()
                        .setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(TestTonePolicy.sampleRate)
                        .setChannelMask(android.media.AudioFormat.CHANNEL_OUT_MONO)
                        .build(),
                )
                .setBufferSizeInBytes(count * 2)
                .setTransferMode(android.media.AudioTrack.MODE_STATIC)
                .build()
            track.write(pcm, 0, pcm.size)
            track.play()
            testToneTrack = track
            mainHandler.postDelayed({
                if (testToneTrack === track) releaseTestTone()
            }, TestTonePolicy.playingMillis.toLong())
        } catch (error: Throwable) {
            debugLog("[WebRTC] Test tone failed: ${error}")
            releaseTestTone()
        }
    }

    private fun releaseTestTone() {
        val track = testToneTrack ?: return
        testToneTrack = null
        try { track.stop() } catch (_: Throwable) {}
        try { track.release() } catch (_: Throwable) {}
    }

    internal val supportsLiveNoiseSuppressionChange: Boolean
        get() = true

    internal val mirrorsLocalVideo: Boolean
        get() = LocalVideoMirrorPolicy.mirrors(
            isFront = activeCameraFacing == LocalCameraFacing.front,
            preference = LocalVideoMirrorPreference.shared.isOn,
        )

    internal fun cameraCaptureCapability(): CameraCaptureCapability {
        val facing = requestedCameraFacing
        val name = cameraCapture?.cameraName?.takeIf { facing == activeCameraFacing }
            ?: (cameraFacings.current ?: cameraFacings.snapshotOrProbe()).name(facing)
            ?: return CameraCaptureCapability.unknown
        cachedCameraCapability?.takeIf { it.first == name }?.let { return it.second }
        val capability = try {
            val enumerator = CameraFacingCatalog.enumerator(ProcessInfo.processInfo.androidContext)
            var maxHeight = 0
            var maxFrameRate = 0
            for (format in enumerator.getSupportedFormats(name) ?: emptyList()) {
                maxHeight = kotlin.math.max(maxHeight, kotlin.math.min(format.width, format.height))

                val raw = format.framerate.max
                val fps = if (raw >= 1_000) raw / 1_000 else raw
                maxFrameRate = kotlin.math.max(maxFrameRate, fps)
            }
            CameraCaptureCapability(maxHeight = maxHeight, maxFrameRate = maxFrameRate)
        } catch (_: Throwable) {
            CameraCaptureCapability.unknown
        }
        cachedCameraCapability = name to capability
        return capability
    }

    internal fun sampleConnectionStatsCounters(): ConnectionStatsCounters? {
        val sendJson = sendTransport?.takeIf { !it.isClosed && isSendTransportQuiet }?.let { transport ->
            try { transport.getStats() } catch (_: Throwable) { null }
        }
        val receiveJson = receiveTransport?.takeIf { !it.isClosed }?.let { transport ->
            try { transport.getStats() } catch (_: Throwable) { null }
        }
        val send = statsObjects(sendJson)
        val receive = statsObjects(receiveJson)
        if (send.isEmpty() && receive.isEmpty()) return null

        var pairRtt: Double? = null
        var remoteRtt: Double? = null
        var jitter: Double? = null
        var packetsLost = 0.0
        var packetsReceived = 0.0
        var remoteLoss: Double? = null
        var videoBytes: Double? = null
        var audioBytes: Double? = null
        var bytesSent: Double? = null
        var bytesReceived: Double? = null
        var videoCodecId = ""
        val codecs = HashMap<String, String>()

        for (obj in send) {
            when (obj.optString("type")) {
                "codec" -> {
                    val id = obj.optString("id")
                    val mime = obj.optString("mimeType")
                    if (id.isNotEmpty() && mime.isNotEmpty()) codecs[id] = mime
                }
                "candidate-pair" -> if (isNominatedPair(obj)) {
                    jsonNumber(obj, "currentRoundTripTime")?.let { pairRtt = maxNullable(pairRtt, it * 1000.0) }
                    jsonNumber(obj, "bytesSent")?.let { bytesSent = addNullable(bytesSent, it) }
                }
                "remote-inbound-rtp" -> {
                    jsonNumber(obj, "roundTripTime")?.let { remoteRtt = maxNullable(remoteRtt, it * 1000.0) }
                    jsonNumber(obj, "jitter")?.let { jitter = maxNullable(jitter, it * 1000.0) }
                    normalizeFractionLost(jsonNumber(obj, "fractionLost"))?.let { remoteLoss = maxNullable(remoteLoss, it) }
                }
                "outbound-rtp" -> when (statsMediaKind(obj)) {
                    "video" -> {
                        jsonNumber(obj, "bytesSent")?.let { videoBytes = addNullable(videoBytes, it) }
                        val codecId = obj.optString("codecId")
                        if (videoCodecId.isEmpty() && codecId.isNotEmpty()) videoCodecId = codecId
                    }
                    "audio" -> jsonNumber(obj, "bytesSent")?.let { audioBytes = addNullable(audioBytes, it) }
                }
            }
        }
        for (obj in receive) {
            when (obj.optString("type")) {
                "candidate-pair" -> if (isNominatedPair(obj)) {
                    jsonNumber(obj, "bytesReceived")?.let { bytesReceived = addNullable(bytesReceived, it) }
                    if (pairRtt == null) jsonNumber(obj, "currentRoundTripTime")?.let { pairRtt = it * 1000.0 }
                }
                "inbound-rtp" -> if (isMediaRtpStats(obj)) {
                    jsonNumber(obj, "jitter")?.let { jitter = maxNullable(jitter, it * 1000.0) }
                    jsonNumber(obj, "packetsLost")?.let { packetsLost += kotlin.math.max(0.0, it) }
                    jsonNumber(obj, "packetsReceived")?.let { packetsReceived += kotlin.math.max(0.0, it) }
                }
            }
        }
        val codec = if (videoCodecId.isEmpty()) "" else ConnectionStatsPolicy.codecName(mimeType = codecs[videoCodecId] ?: "")
        return ConnectionStatsCounters(
            timestampMillis = System.currentTimeMillis().toDouble(),
            rttMillis = pairRtt ?: remoteRtt,
            jitterMillis = jitter,
            packetsLost = packetsLost,
            packetsReceived = packetsReceived,
            remoteLossFraction = remoteLoss,
            videoBytesSent = videoBytes,
            audioBytesSent = audioBytes,
            bytesSent = bytesSent,
            bytesReceived = bytesReceived,
            videoCodec = codec,
        )
    }

    private fun statsObjects(statsJson: String?): List<JSONObject> {
        if (statsJson.isNullOrEmpty()) return emptyList()
        val array = try { JSONArray(statsJson) } catch (_: Throwable) { return emptyList() }
        val result = ArrayList<JSONObject>(array.length())
        for (index in 0 until array.length()) {
            array.optJSONObject(index)?.let { result.add(it) }
        }
        return result
    }

    private fun isNominatedPair(obj: JSONObject): Boolean =
        obj.optBoolean("nominated", false) || obj.optString("state") == "succeeded"

    /**
     * Swaps the microphone track for one with noise suppression [enabled]. It is a microphone change like the others:
     * one that arrives during another is saved, and the newest saved request runs once that change is done.
     */
    internal suspend fun applyNoiseSuppression(enabled: Boolean): Boolean {
        pendingNoiseSuppression = enabled
        return applyPendingNoiseSuppression()
    }

    private suspend fun applyPendingNoiseSuppression(): Boolean {
        val enabled = pendingNoiseSuppression ?: return true
        if (isMicrophoneChangeInFlight) return true
        pendingNoiseSuppression = null
        val generation = configurationGeneration
        val changeToken = takeInFlightToken()
        audioNoiseSuppressionChangeOwner = changeToken
        try {
            return replaceMicrophoneTrackForNoiseSuppression(enabled, generation)
        } finally {
            if (generation == configurationGeneration) {
                if (audioNoiseSuppressionChangeOwner == changeToken) audioNoiseSuppressionChangeOwner = 0L
                runPendingMicrophoneChanges()
            }
        }
    }

    private suspend fun replaceMicrophoneTrackForNoiseSuppression(enabled: Boolean, generation: Long): Boolean {
        val producer = audioProducer ?: return false
        if (!hasUsableProducer(producer)) return false
        val factory = peerConnectionFactory ?: return false
        var nextSource: AudioSource? = null
        var nextTrack: AudioTrack? = null
        try {
            nextSource = factory.createAudioSource(microphoneAudioConstraints(noiseSuppression = enabled))
            nextTrack = factory.createAudioTrack(nextLocalAudioTrackId(), nextSource)
            val track = nextTrack ?: return false
            track.setEnabled(false)
            val transport = sendTransport ?: return false
            onSendTransportLane(transport) { producer.replaceTrack(track) }
            if (generation != configurationGeneration || audioProducer !== producer || !hasUsableProducer(producer)) {
                return false
            }
            val previousTrack = localAudioTrack
            val previousSource = audioSource
            localAudioTrack = track
            audioSource = nextSource
            nextTrack = null
            nextSource = null

            track.setEnabled(localAudioTargetEnabled && localAudioEnabled)
            disposeAudioTrack(previousTrack)
            disposeAudioSource(previousSource)
            return true
        } catch (error: Throwable) {
            debugLog("[WebRTC] Noise suppression track replacement failed: ${error}")
            return false
        } finally {
            disposeAudioTrack(nextTrack)
            disposeAudioSource(nextSource)
        }
    }

    internal fun sampleLocalMicrophoneLevel(): Double {
        val producer = audioProducer ?: return 0.0
        if (!localAudioEnabled || localAudioTrack?.enabled() != true || !isSendTransportQuiet) return 0.0
        val statsJson = try { producer.getStats() } catch (_: Throwable) { return 0.0 }
        return parseAudioLevel(statsJson) ?: 0.0
    }

    private val screenShareOutgoingFairBps = 1_500_000.0
    private val screenShareOutgoingPoorBps = 550_000.0
    private val screenShareOutgoingEmergencyBps = 280_000.0
    private val incomingBandwidthFairBps = 500_000.0
    private val incomingBandwidthPoorBps = 240_000.0
    private val incomingBandwidthEmergencyBps = 120_000.0

    private data class ConnectionLossSample(
        val packetsLost: Double,
        val packetsReceived: Double,
    )

    private data class ConnectionStatsSample(
        val rttMs: Double?,
        val inboundJitterMs: Double?,
        val inboundJitterWeight: Double,
        val inboundPacketsLost: Double,
        val inboundPacketsReceived: Double,
        val remoteInboundJitterMs: Double?,
        val remoteInboundJitterWeight: Double,
        val remoteInboundPacketsLost: Double,
        val remoteInboundPacketsReceived: Double,
        val remoteInboundLossFraction: Double?,
        val availableOutgoingBitrate: Double?,
        val availableIncomingBitrate: Double?,
        val outboundMediaBytes: Double?,
        val inboundMediaBytes: Double?,
    )

    private data class MediaCounterSample(
        val timestampMs: Double,
        val mediaBytes: Double?,
    )

    private data class DirectionConnectionStats(
        var rttMs: Double? = null,
        var jitterWeightedMs: Double = 0.0,
        var jitterWeight: Double = 0.0,
        var packetsLost: Double = 0.0,
        var packetsReceived: Double = 0.0,
        var lossFraction: Double? = null,
        var availableBitrate: Double? = null,
        var mediaBytes: Double? = null,
    ) {
        val jitterMs: Double?
            get() = if (jitterWeight > 0.0) jitterWeightedMs / jitterWeight else null

        fun mergeRtt(value: Double?) {
            value ?: return
            rttMs = if (rttMs == null) value else kotlin.math.max(rttMs ?: value, value)
        }

        fun mergeJitter(value: Double?, weight: Double) {
            value ?: return
            val safeWeight = kotlin.math.max(1.0, weight)
            jitterWeightedMs += value * safeWeight
            jitterWeight += safeWeight
        }

        fun mergePacketCounters(lost: Double, received: Double) {
            packetsLost += lost
            packetsReceived += received
        }

        fun mergeLossFraction(value: Double?) {
            value ?: return
            lossFraction = if (lossFraction == null) value else kotlin.math.max(lossFraction ?: value, value)
        }
    }

    private var previousPublishConnectionLossSample: ConnectionLossSample? = null
    private var previousReceiveConnectionLossSample: ConnectionLossSample? = null
    private var previousReceiveMediaCounterSample: MediaCounterSample? = null

    internal fun sampleConnectionQuality(): ConnectionQuality {
        return sampleConnectionQualitySample().overallQuality
    }

    internal fun sampleConnectionQualitySample(): ConnectionQualitySample {
        val publish = DirectionConnectionStats()
        val receive = DirectionConnectionStats()
        var hasPublishStats = false
        var hasReceiveStats = false

        val send = sendTransport
        if (send != null && !send.isClosed && isSendTransportQuiet) {
            val sample = try {
                parseConnectionStats(send.getStats())
            } catch (_: Throwable) {
                null
            }
            if (sample != null) {
                hasPublishStats = true
                publish.mergeRtt(sample.rttMs)
                publish.mergeJitter(sample.remoteInboundJitterMs, sample.remoteInboundJitterWeight)
                publish.mergePacketCounters(
                    sample.remoteInboundPacketsLost,
                    sample.remoteInboundPacketsReceived,
                )
                publish.mergeLossFraction(sample.remoteInboundLossFraction)
                publish.availableBitrate = minPositiveNullable(
                    publish.availableBitrate,
                    sample.availableOutgoingBitrate,
                )
            }
        }
        if (!hasPublishStats) {
            previousPublishConnectionLossSample = null
        }

        val receiveTransportValue = receiveTransport
        if (receiveTransportValue != null && !receiveTransportValue.isClosed) {
            val sample = try {
                parseConnectionStats(receiveTransportValue.getStats())
            } catch (_: Throwable) {
                null
            }
            if (sample != null) {
                hasReceiveStats = true
                receive.mergeRtt(sample.rttMs)
                receive.mergeJitter(sample.inboundJitterMs, sample.inboundJitterWeight)
                receive.mergePacketCounters(
                    sample.inboundPacketsLost,
                    sample.inboundPacketsReceived,
                )
                receive.availableBitrate = minPositiveNullable(
                    receive.availableBitrate,
                    sample.availableIncomingBitrate,
                )
                receive.mediaBytes = addNullable(receive.mediaBytes, sample.inboundMediaBytes)
            }
        }
        if (!hasReceiveStats) {
            previousReceiveConnectionLossSample = null
            previousReceiveMediaCounterSample = null
        }

        if (!hasPublishStats && !hasReceiveStats) {
            return ConnectionQualitySample(
                publishQuality = ConnectionQuality.unknown,
                receiveQuality = ConnectionQuality.unknown,
                overallQuality = ConnectionQuality.unknown,
                screenSharePublishQuality = ConnectionQuality.unknown,
            )
        }

        val publishPacketLoss = publish.lossFraction ?: windowedPacketLoss(
            current = ConnectionLossSample(publish.packetsLost, publish.packetsReceived),
            previous = previousPublishConnectionLossSample,
        )
        val receivePacketLoss = windowedPacketLoss(
            current = ConnectionLossSample(receive.packetsLost, receive.packetsReceived),
            previous = previousReceiveConnectionLossSample,
        )
        if (hasPublishStats) {
            previousPublishConnectionLossSample = ConnectionLossSample(
                publish.packetsLost,
                publish.packetsReceived,
            )
        }
        if (hasReceiveStats) {
            previousReceiveConnectionLossSample = ConnectionLossSample(
                receive.packetsLost,
                receive.packetsReceived,
            )
        }

        val nowMs = System.currentTimeMillis().toDouble()
        val receiveMediaSample = MediaCounterSample(nowMs, receive.mediaBytes)
        val receiveMediaBitrate = windowedBitrate(
            currentBytes = receiveMediaSample.mediaBytes,
            previousBytes = previousReceiveMediaCounterSample?.mediaBytes,
            elapsedMs = previousReceiveMediaCounterSample?.let {
                receiveMediaSample.timestampMs - it.timestampMs
            } ?: 0.0,
        )
        if (hasReceiveStats) {
            previousReceiveMediaCounterSample = receiveMediaSample
        }

        val publishTransportQuality = if (hasPublishStats) {
            RTCConnectionQualityPolicy.transportQuality(
                publish.rttMs,
                publishPacketLoss,
                publish.jitterMs,
            )
        } else {
            ConnectionQuality.unknown
        }
        val publishMediaPressureQuality = if (hasPublishStats) {
            RTCConnectionQualityPolicy.publishMediaPressureQuality(
                publishPacketLoss,
                publish.jitterMs,
            )
        } else {
            ConnectionQuality.unknown
        }
        val receiveTransportQuality = if (hasReceiveStats) {
            RTCConnectionQualityPolicy.transportQuality(
                receive.rttMs,
                receivePacketLoss,
                receive.jitterMs,
            )
        } else {
            ConnectionQuality.unknown
        }
        val receiveBandwidthQuality = AvailableBitrateQualityPolicy.receiveQuality(
            availableBitrate = receive.availableBitrate,
            mediaBitrate = receiveMediaBitrate,
            fairBitrate = incomingBandwidthFairBps,
            poorBitrate = incomingBandwidthPoorBps,
            emergencyBitrate = incomingBandwidthEmergencyBps,
        )

        val publishQuality = publishMediaPressureQuality
        val receiveQuality = worstConnectionQuality(
            receiveTransportQuality,
            receiveBandwidthQuality,
        )
        val screenSharePublishQuality = deriveScreenSharePublishQuality(
            availableBitrate = publish.availableBitrate,
            emergencyMode = publishQuality == ConnectionQuality.emergency,
        )
        return ConnectionQualitySample(
            publishQuality = publishQuality,
            receiveQuality = receiveQuality,
            overallQuality = worstConnectionQuality(
                publishTransportQuality,
                publishQuality,
                receiveQuality,
            ),
            screenSharePublishQuality = screenSharePublishQuality,
        )
    }

    private fun parseConnectionStats(statsJson: String): ConnectionStatsSample? {
        val array = try {
            JSONArray(statsJson)
        } catch (_: Throwable) {
            return null
        }

        var rttMs: Double? = null
        var candidatePairRttMs: Double? = null
        var inboundJitterWeightedMs = 0.0
        var inboundJitterWeight = 0.0
        var inboundPacketsLost = 0.0
        var inboundPacketsReceived = 0.0
        var remoteInboundJitterWeightedMs = 0.0
        var remoteInboundJitterWeight = 0.0
        var remoteInboundPacketsLost = 0.0
        var remoteInboundPacketsReceived = 0.0
        var remoteInboundLossFraction: Double? = null
        var availableOutgoingBitrate: Double? = null
        var availableIncomingBitrate: Double? = null
        var outboundMediaBytes: Double? = null
        var inboundMediaBytes: Double? = null
        var foundMetric = false

        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            when (obj.optString("type")) {
                "candidate-pair" -> {
                    val nominated = obj.optBoolean("nominated", false) ||
                        obj.optString("state") == "succeeded"
                    val rtt = jsonNumber(obj, "currentRoundTripTime")
                    if (nominated && rtt != null) {
                        candidatePairRttMs = maxNullable(candidatePairRttMs, rtt * 1000.0)
                        foundMetric = true
                    }
                    val outgoing = jsonNumber(obj, "availableOutgoingBitrate")
                    if (nominated && outgoing != null && outgoing > 0.0) {
                        availableOutgoingBitrate = minPositiveNullable(
                            availableOutgoingBitrate,
                            outgoing,
                        )
                        foundMetric = true
                    }
                    val incoming = jsonNumber(obj, "availableIncomingBitrate")
                    if (nominated && incoming != null && incoming > 0.0) {
                        availableIncomingBitrate = minPositiveNullable(
                            availableIncomingBitrate,
                            incoming,
                        )
                        foundMetric = true
                    }
                }
                "inbound-rtp" -> {
                    val received = jsonNumber(obj, "packetsReceived")
                    jsonNumber(obj, "jitter")?.let { value ->
                        val weight = kotlin.math.max(1.0, received ?: 1.0)
                        inboundJitterWeightedMs += value * 1000.0 * weight
                        inboundJitterWeight += weight
                        foundMetric = true
                    }
                    jsonNumber(obj, "packetsLost")?.let { value ->
                        inboundPacketsLost += kotlin.math.max(0.0, value)
                        foundMetric = true
                    }
                    received?.let { value ->
                        inboundPacketsReceived += kotlin.math.max(0.0, value)
                        foundMetric = true
                    }
                    if (isMediaRtpStats(obj)) {
                        jsonNumber(obj, "bytesReceived")?.let { value ->
                            inboundMediaBytes = addNullable(inboundMediaBytes, value)
                            foundMetric = true
                        }
                    }
                }
                "remote-inbound-rtp" -> {
                    jsonNumber(obj, "roundTripTime")?.let { value ->
                        rttMs = maxNullable(rttMs, value * 1000.0)
                        foundMetric = true
                    }
                    val received = jsonNumber(obj, "packetsReceived")
                    jsonNumber(obj, "jitter")?.let { value ->
                        val weight = kotlin.math.max(1.0, received ?: 1.0)
                        remoteInboundJitterWeightedMs += value * 1000.0 * weight
                        remoteInboundJitterWeight += weight
                        foundMetric = true
                    }
                    jsonNumber(obj, "packetsLost")?.let { value ->
                        remoteInboundPacketsLost += kotlin.math.max(0.0, value)
                        foundMetric = true
                    }
                    received?.let { value ->
                        remoteInboundPacketsReceived += kotlin.math.max(0.0, value)
                        foundMetric = true
                    }
                    normalizeFractionLost(jsonNumber(obj, "fractionLost"))?.let { value ->
                        remoteInboundLossFraction =
                            if (remoteInboundLossFraction == null) {
                                value
                            } else {
                                kotlin.math.max(remoteInboundLossFraction ?: value, value)
                            }
                        foundMetric = true
                    }
                }
                "outbound-rtp" -> {
                    if (isMediaRtpStats(obj)) {
                        jsonNumber(obj, "bytesSent")?.let { value ->
                            outboundMediaBytes = addNullable(outboundMediaBytes, value)
                            foundMetric = true
                        }
                    }
                }
            }
        }

        candidatePairRttMs?.let { value ->
            rttMs = maxNullable(rttMs, value)
        }

        if (!foundMetric) return null
        val inboundJitterMs =
            if (inboundJitterWeight > 0.0) inboundJitterWeightedMs / inboundJitterWeight else null
        val remoteInboundJitterMs =
            if (remoteInboundJitterWeight > 0.0) remoteInboundJitterWeightedMs / remoteInboundJitterWeight else null
        return ConnectionStatsSample(
            rttMs = rttMs,
            inboundJitterMs = inboundJitterMs,
            inboundJitterWeight = inboundJitterWeight,
            inboundPacketsLost = inboundPacketsLost,
            inboundPacketsReceived = inboundPacketsReceived,
            remoteInboundJitterMs = remoteInboundJitterMs,
            remoteInboundJitterWeight = remoteInboundJitterWeight,
            remoteInboundPacketsLost = remoteInboundPacketsLost,
            remoteInboundPacketsReceived = remoteInboundPacketsReceived,
            remoteInboundLossFraction = remoteInboundLossFraction,
            availableOutgoingBitrate = availableOutgoingBitrate,
            availableIncomingBitrate = availableIncomingBitrate,
            outboundMediaBytes = outboundMediaBytes,
            inboundMediaBytes = inboundMediaBytes,
        )
    }

    private fun jsonNumber(obj: org.json.JSONObject, key: String): Double? {
        if (!obj.has(key)) return null
        val value = obj.optDouble(key, Double.NaN)
        return if (!value.isNaN() && !value.isInfinite()) value else null
    }

    private fun maxNullable(current: Double?, next: Double): Double {
        return if (current == null) next else kotlin.math.max(current, next)
    }

    private fun minPositiveNullable(current: Double?, next: Double?): Double? {
        if (next == null || next <= 0.0) return current
        if (current == null || current <= 0.0) return next
        return kotlin.math.min(current, next)
    }

    private fun addNullable(current: Double?, next: Double?): Double? {
        if (next == null) return current
        if (current == null) return next
        return current + next
    }

    private fun windowedBitrate(
        currentBytes: Double?,
        previousBytes: Double?,
        elapsedMs: Double,
    ): Double? {
        if (currentBytes == null || previousBytes == null || elapsedMs < 250.0) return null
        val deltaBytes = currentBytes - previousBytes
        if (deltaBytes < 0.0) return null
        return (deltaBytes * 8_000.0) / elapsedMs
    }

    private fun normalizeFractionLost(value: Double?): Double? {
        if (value == null || value < 0.0) return null
        if (value > 1.0 && value <= 255.0) return kotlin.math.min(value / 255.0, 1.0)
        return kotlin.math.min(value, 1.0)
    }

    private fun windowedPacketLoss(
        current: ConnectionLossSample,
        previous: ConnectionLossSample?,
    ): Double? {
        previous ?: return null
        val deltaLost = kotlin.math.max(0.0, current.packetsLost - previous.packetsLost)
        val deltaReceived = kotlin.math.max(0.0, current.packetsReceived - previous.packetsReceived)
        val deltaTotal = deltaLost + deltaReceived
        return if (deltaTotal > 0.0) deltaLost / deltaTotal else 0.0
    }

    private fun deriveScreenSharePublishQuality(
        availableBitrate: Double?,
        emergencyMode: Boolean,
    ): ConnectionQuality {
        if (emergencyMode) return ConnectionQuality.emergency
        val bitrate = availableBitrate ?: return ConnectionQuality.unknown
        if (bitrate <= 0.0 || bitrate.isNaN() || bitrate.isInfinite()) {
            return ConnectionQuality.unknown
        }
        if (bitrate <= screenShareOutgoingEmergencyBps) {
            return ConnectionQuality.emergency
        }
        if (bitrate <= screenShareOutgoingPoorBps) {
            return ConnectionQuality.poor
        }
        if (bitrate <= screenShareOutgoingFairBps) {
            return ConnectionQuality.fair
        }
        return ConnectionQuality.good
    }

    private fun worstConnectionQuality(vararg qualities: ConnectionQuality): ConnectionQuality {
        var worst = ConnectionQuality.unknown
        for (quality in qualities) {
            if (connectionQualityRank(quality) > connectionQualityRank(worst)) {
                worst = quality
            }
        }
        return worst
    }

    private fun statsMediaKind(obj: JSONObject): String? {
        val kind = obj.optString("kind", "").takeIf { it.isNotBlank() }
            ?: obj.optString("mediaType", "").takeIf { it.isNotBlank() }
        return kind?.lowercase()
    }

    private fun isMediaRtpStats(obj: JSONObject): Boolean {
        return when (statsMediaKind(obj)) {
            "audio", "video" -> true
            else -> false
        }
    }

    internal fun sampleAudioLevels(localUserId: String? = null): Dictionary<String, Double> {
        var levels: Dictionary<String, Double> = dictionaryOf()
        for ((_, info) in consumers) {
            if (info.kind != "audio") {
                continue
            }
            val statsJson = try {
                info.consumer.getStats()
            } catch (_: Throwable) {
                continue
            }
            val level = parseInboundAudioLevel(statsJson) ?: continue
            val existing = levels[info.userId] ?: 0.0
            levels[info.userId] = maxOf(existing, level)
        }
        val normalizedLocalUserId = localUserId?.trim()?.takeIf { it.isNotEmpty() }
        val localTrack = localAudioTrack
        val localProducer = audioProducer
        if (
            normalizedLocalUserId != null &&
            localAudioEnabled &&
            localTrack?.enabled() == true &&
            localProducer != null &&
            isSendTransportQuiet
        ) {
            val statsJson = try {
                localProducer.getStats()
            } catch (_: Throwable) {
                null
            }
            val level = statsJson?.let { parseAudioLevel(it) }
            if (level != null) {
                val existing = levels[normalizedLocalUserId] ?: 0.0
                levels[normalizedLocalUserId] = maxOf(existing, level)
            }
        }
        return levels.sref()
    }

    private fun parseInboundAudioLevel(statsJson: String): Double? {
        return parseAudioLevel(statsJson, requiredType = "inbound-rtp")
    }

    private fun parseAudioLevel(statsJson: String, requiredType: String? = null): Double? {
        return try {
            val array = org.json.JSONArray(statsJson)
            var best: Double? = null
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i) ?: continue
                if (requiredType != null && obj.optString("type") != requiredType) {
                    continue
                }
                if (!obj.has("audioLevel")) {
                    continue
                }
                val value = obj.optDouble("audioLevel", 0.0)
                val currentBest = best
                if (currentBest == null || value > currentBest) {
                    best = value
                }
            }
            best
        } catch (_: Throwable) {
            null
        }
    }

    private val videoFreezeStats: MutableMap<String, RemoteVideoHealthTracker> =
        mutableMapOf()
    private val videoFreezeKeyFrameJobs: MutableMap<ConsumerGenerationIdentity, Job> = mutableMapOf()

    internal suspend fun checkVideoFreezes() {
        val active = mutableSetOf<String>()
        val keyFrameRequests = mutableListOf<ConsumerGenerationIdentity>()
        val nowMs = SystemClock.elapsedRealtime().toDouble()
        for ((consumerId, info) in consumers) {
            if (info.kind != "video" || !info.lifecycleRole.acceptsPeriodicControls) continue
            active.add(consumerId)
            val sample = try {
                parseInboundVideoDecode(info.consumer.getStats())
            } catch (_: Throwable) {
                null
            }
            val tracker = videoFreezeStats[consumerId] ?: RemoteVideoHealthTracker()
            val decision = tracker.sample(
                framesDecoded = sample?.first,
                nowMs = nowMs,
                isPaused = info.isConsumerPaused || info.isProducerPaused || info.isAdaptivelyPaused,
                isScreenShare = info.type == ProducerType.screen.rawValue,
                bytesReceived = sample?.second,
            )
            videoFreezeStats[consumerId] = tracker
            val wrapper = remoteVideoTracks[info.trackKey]
            if (wrapper != null && wrapper.id == consumerId && wrapper.consumerGeneration == info.generation) {
                wrapper.isReceivingFrames = !decision.isStalled
            }
            if (decision.requestKeyFrame) {
                keyFrameRequests.add(ConsumerGenerationIdentity(consumerId, info.generation))
            }
        }
        for (key in videoFreezeStats.keys.toList()) {
            if (!active.contains(key)) {
                videoFreezeStats.remove(key)
                remoteConsumerPreferenceSignatures.remove(key)
                remoteConsumerLayerPreferenceUnsupportedIds.remove(key)
                remoteConsumerPreferenceInFlightIds.remove(key)
            }
        }
        for (identity in videoFreezeKeyFrameJobs.keys.toList()) {
            if (consumers[identity.consumerId]?.generation != identity.generation) {
                videoFreezeKeyFrameJobs.remove(identity)?.cancel()
            }
        }
        for (identity in keyFrameRequests) {
            if (videoFreezeKeyFrameJobs.containsKey(identity)) continue
            val job = remoteConsumerPreferenceScope.launch(start = CoroutineStart.LAZY) {
                try {
                    val info = consumers[identity.consumerId] ?: return@launch
                    if (info.generation != identity.generation || !info.lifecycleRole.acceptsPeriodicControls ||
                        info.isConsumerPaused || info.isProducerPaused || info.isAdaptivelyPaused) return@launch
                    socketManager?.resumeConsumer(identity.consumerId, true)
                } catch (_: Throwable) {
                } finally {
                    videoFreezeKeyFrameJobs.remove(identity)
                }
            }
            videoFreezeKeyFrameJobs[identity] = job
            job.start()
        }
    }

    internal suspend fun refreshVideoDecoders(userId: String? = null) {
        val socket = socketManager ?: return
        val targetUserId = userId?.trim()?.takeIf { it.isNotEmpty() }
        for ((consumerId, info) in consumers) {
            if (info.kind != "video" || !info.lifecycleRole.acceptsPeriodicControls) continue
            if (targetUserId != null && !consumerMatchesVideoRefreshTarget(info, targetUserId)) {
                continue
            }
            videoFreezeStats.remove(consumerId)
            try {
                socket.resumeConsumer(consumerId, true)
            } catch (_: Throwable) {
            }
        }
    }

    private fun consumerMatchesVideoRefreshTarget(info: ConsumerInfo, targetUserId: String): Boolean {
        if (info.userId == targetUserId || info.trackKey == targetUserId) return true

        val screenSuffix = "-${ProducerType.screen.rawValue}"
        val targetWantsScreen = targetUserId.endsWith(screenSuffix)
        val targetKey = stableRemoteTrackUserKey(
            targetUserId,
            removeScreenSuffix = targetWantsScreen
        )
        if (targetKey.isEmpty()) return false

        return listOf(info.userId, info.trackKey).any { candidate ->
            val normalized = candidate.trim()
            val candidateIsScreenTrack = normalized.endsWith(screenSuffix)
            if (normalized.isEmpty()) {
                false
            } else if (candidateIsScreenTrack != targetWantsScreen) {
                false
            } else {
                stableRemoteTrackUserKey(
                    normalized,
                    removeScreenSuffix = candidateIsScreenTrack
                ) == targetKey
            }
        }
    }

    private fun parseInboundVideoDecode(statsJson: String): Pair<Double, Double?>? {
        val array = try {
            org.json.JSONArray(statsJson)
        } catch (_: Throwable) {
            return null
        }
        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            if (obj.optString("type") != "inbound-rtp") continue
            val kind = if (obj.has("kind")) obj.optString("kind") else obj.optString("mediaType")
            if (kind != "video") continue
            if (!obj.has("framesDecoded")) continue
            val frames = obj.optDouble("framesDecoded", -1.0)
            if (!frames.isFinite() || frames < 0) continue
            val bytes = if (obj.has("bytesReceived")) obj.optDouble("bytesReceived") else null
            return Pair(frames, bytes)
        }
        return null
    }

    override fun onConnect(transport: Transport, dtlsParameters: String) {
        val socket = socketManager ?: return
        connectTransport(transport, dtlsParameters, socket, ended = null)
    }

    private fun connectTransport(
        transport: Transport,
        dtlsParameters: String,
        socket: SocketIOManager,
        ended: CompletableDeferred<Unit>?,
    ) {
        val params = decodeJSONString<DtlsParameters>(dtlsParameters, allowFailure = true) ?: return
        val transportId = transport.id
        val isSendTransport = transport is SendTransport
        val connect: suspend () -> Unit = {
            try {
                unlessSessionEnds(ended) {
                    if (isSendTransport) {
                        socket.connectProducerTransport(transportId, params)
                    } else {
                        socket.connectConsumerTransport(transportId, params)
                    }
                }
            } catch (error: Throwable) {
                debugLog("[WebRTC] Transport connect failed for ${transportId}: ${error}")
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            transportConnectScope.launch(start = CoroutineStart.UNDISPATCHED) { connect() }
            return
        }
        runBlocking { connect() }
    }

    override fun onConnectionStateChange(transport: Transport, connectionState: String) {
        val stateName = connectionState.lowercase()
        val transportId = transport.id
        mainHandler.post {
            val transportKind = when (transportId) {
                sendTransportId -> "producer"
                receiveTransportId -> "consumer"
                else -> return@post
            }
            transportConnectionStates[transportId] = stateName
            onTransportConnectionStateChanged?.invoke(transportKind, stateName)
        }
    }

    /**
     * One send transport's callbacks, bound to the session that created the transport: the socket it was created on,
     * and [ended], completed when that session ends (a leave, or the transport's retirement before a rejoin). A
     * produce or connect blocks its send lane until the SFU acknowledges, for up to the ack timeout, and the mic,
     * camera and transport closes queue behind it. A callback of an ended session emits nothing and returns at once,
     * and one waiting on an ack stops waiting, so the closes run and the recorder stops without any ack. A callback
     * never reaches a later session's socket.
     */
    internal inner class SendSessionListener(private val socket: SocketIOManager) : SendTransport.Listener {
        val ended = CompletableDeferred<Unit>()
        @Volatile private var firstNegotiatedKind: String? = null
        private var isNegotiatingSilentAudio = false
        private var heldDtlsParameters: String? = null

        val canSendLayers: Boolean get() = firstNegotiatedKind == "audio"

        fun negotiateAudioFirst(transport: SendTransport) {
            if (firstNegotiatedKind != null || ended.isCompleted) return
            isNegotiatingSilentAudio = true
            try {
                produceSilentAudio(transport)
            } catch (error: Throwable) {
                debugLog("[WebRTC] Silent audio section failed: ${error}")
                mainHandler.post { CallDiagnostics.shared.record(code = "media.silentAudioFailed") }
            } finally {
                isNegotiatingSilentAudio = false
                heldDtlsParameters?.let { onConnect(transport, it) }
                heldDtlsParameters = null
            }
        }

        private fun produceSilentAudio(transport: SendTransport) {
            val factory = peerConnectionFactory ?: throw ErrorException("WebRTC factory unavailable")
            val source = factory.createAudioSource(MediaConstraints())
            try {
                val track = factory.createAudioTrack(SILENT_AUDIO_ID, source)
                try {
                    transport.produce(
                        Producer.Listener {},
                        track,
                        listOf(RtpParameters.Encoding(null, false, null)),
                        null,
                        null,
                        "{}",
                    ).close()
                } finally {
                    track.dispose()
                }
            } finally {
                source.dispose()
            }
        }

        override fun onConnect(transport: Transport, dtlsParameters: String) {
            if (ended.isCompleted) return
            if (isNegotiatingSilentAudio) {
                heldDtlsParameters = dtlsParameters
                return
            }
            connectTransport(transport, dtlsParameters, socket, ended)
        }

        override fun onConnectionStateChange(transport: Transport, connectionState: String) {
            this@WebRTCClient.onConnectionStateChange(transport, connectionState)
        }

        override fun onProduce(transport: Transport, kind: String, rtpParameters: String, appData: String): String {
            if (ended.isCompleted) return ""
            if (firstNegotiatedKind == null) firstNegotiatedKind = kind
            if (isNegotiatingSilentAudio) return SILENT_AUDIO_ID
            return produceSignal(transport, kind, rtpParameters, appData, socket, ended)
        }

        override fun onProduceData(
            transport: Transport,
            sctpParameters: String,
            label: String,
            dataProtocol: String,
            appData: String,
        ): String = ""
    }

    private var sendSession: SendSessionListener? = null

    private fun endSendSession() {
        sendSession?.ended?.complete(Unit)
    }

    private suspend fun <T> unlessSessionEnds(ended: CompletableDeferred<Unit>?, operation: suspend () -> T): T {
        if (ended == null) return operation()
        if (ended.isCompleted) throw CancellationException("Session ended before signaling")
        return coroutineScope {
            val work = async(start = CoroutineStart.UNDISPATCHED) { operation() }
            val watcher = launch {
                ended.await()
                work.cancel(CancellationException("Session ended before the SFU acknowledged"))
            }
            try {
                work.await()
            } finally {
                watcher.cancel()
            }
        }
    }

    private fun produceSignal(
        transport: Transport,
        kind: String,
        rtpParameters: String,
        appData: String,
        socket: SocketIOManager,
        ended: CompletableDeferred<Unit>,
    ): String {
        return runBlocking {
            try {
                val appDataPayload = decodeJSONString<ProducerAppData>(appData, allowFailure = true)
                val type = ProducerType(rawValue = appDataPayload?.type ?: "webcam") ?: ProducerType.webcam
                if (kind == "video" && type == ProducerType.screen) {
                    screenProduceSignalCount += 1
                }
                unlessSessionEnds(ended) {
                    socket.produceRaw(
                        transportId = transport.id,
                        kind = kind,
                        rtpParametersJson = rtpParameters,
                        type = type,
                        paused = appDataPayload?.paused ?: false,
                        webcamReceiverCapacityTransition = appDataPayload?.webcamReceiverCapacityTransition,
                    )
                }
            } catch (t: Throwable) {
                val appDataPayload = decodeJSONString<ProducerAppData>(appData, allowFailure = true)
                if (kind == "video" && appDataPayload?.type == ProducerType.webcam.rawValue) {
                    lastWebcamProducerSignalingError = t
                } else if (kind == "video" && appDataPayload?.type == ProducerType.screen.rawValue) {
                    lastScreenProducerSignalingError = t
                }
                debugLog("[WebRTC] Produce failed: ${t}")
                ""
            }
        }
    }

    override fun onTransportClose(producer: Producer) {
        mainHandler.post { handleLocalProducerTransportClose(producer) }
    }

    private fun handleLocalProducerTransportClose(producer: Producer) {
        if (producer.id == audioProducer?.id) {
            audioProducer = null
            audioProducerBandwidthQuality = ConnectionQuality.unknown
            audioCaptureReassertionGeneration += 1
            recoverCallAudioAfterAdmError("microphone producer transport close", recoverCapture = true)
            onLocalAudioProducerLost?.invoke()
        } else if (producer.id == videoProducer?.id) {
            resetWebcamTopologyControl()
            videoProducer = null
            videoProducerBandwidthQuality = ConnectionQuality.unknown
            videoProducerBandwidthSignature = null
            localVideoEnabled = false
            cancelCameraReturn()
            onLocalVideoProducerLost?.invoke()
        } else if (producer.id == screenProducer?.id) {
            screenProducer = null
            screenProducerBandwidthQuality = ConnectionQuality.unknown
            evaluateWebcamTopologyTransition()
        }
    }

    override fun onTransportClose(consumer: Consumer) {
        VideoTrackLedger.recordClosed(consumer)
        mainHandler.post {
            val entry = consumers.entries.firstOrNull {
                it.value.consumer === consumer
            }
            if (entry != null) {
                removeConsumer(
                    consumerId = entry.key,
                    info = entry.value,
                    closeConsumer = false,
                    notifyServer = false,
                )
            }
        }
    }

    private fun ensureAndroidMediaStack(context: Context) {
        synchronized(mediaStackLock) {
            if (!mediasoupInitialized) {
                MediasoupClient.initialize(context)
                mediasoupInitialized = true
            }
            ensurePeerConnectionFactoryLocked(context)
        }
    }

    private fun ensurePeerConnectionFactory(context: Context) {
        if (peerConnectionFactory != null) return
        synchronized(mediaStackLock) {
            ensurePeerConnectionFactoryLocked(context)
        }
    }

    private fun ensurePeerConnectionFactoryLocked(context: Context) {
        if (peerConnectionFactory != null) return
        val options = PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions()
        PeerConnectionFactory.initialize(options)

        val encoderFactory = DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true)
        val decoderFactory = DefaultVideoDecoderFactory(eglBase.eglBaseContext)
        val audioModule = JavaAudioDeviceModule.builder(context)
            .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
            .setUseHardwareAcousticEchoCanceler(JavaAudioDeviceModule.isBuiltInAcousticEchoCancelerSupported())
            .setUseHardwareNoiseSuppressor(JavaAudioDeviceModule.isBuiltInNoiseSuppressorSupported())
            .setUseStereoInput(false)
            .setUseStereoOutput(false)
            .setUseLowLatency(true)
            .setAudioRecordErrorCallback(object : JavaAudioDeviceModule.AudioRecordErrorCallback {
                override fun onWebRtcAudioRecordInitError(errorMessage: String) {
                    debugLog("[WebRTC] Audio record init error: ${errorMessage}")
                    recoverCallAudioAfterAdmError("record init error", recoverCapture = true)
                }

                override fun onWebRtcAudioRecordStartError(
                    errorCode: JavaAudioDeviceModule.AudioRecordStartErrorCode,
                    errorMessage: String
                ) {
                    debugLog("[WebRTC] Audio record start error (${errorCode}): ${errorMessage}")
                    recoverCallAudioAfterAdmError("record start error", recoverCapture = true)
                }

                override fun onWebRtcAudioRecordError(errorMessage: String) {
                    debugLog("[WebRTC] Audio record error: ${errorMessage}")
                    recoverCallAudioAfterAdmError("record error", recoverCapture = true)
                }
            })
            .setAudioTrackErrorCallback(object : JavaAudioDeviceModule.AudioTrackErrorCallback {
                override fun onWebRtcAudioTrackInitError(errorMessage: String) {
                    debugLog("[WebRTC] Audio playout init error: ${errorMessage}")
                    recoverCallAudioAfterAdmError("playout init error", recoverCapture = false)
                }

                override fun onWebRtcAudioTrackStartError(
                    errorCode: JavaAudioDeviceModule.AudioTrackStartErrorCode,
                    errorMessage: String
                ) {
                    debugLog("[WebRTC] Audio playout start error (${errorCode}): ${errorMessage}")
                    recoverCallAudioAfterAdmError("playout start error", recoverCapture = false)
                }

                override fun onWebRtcAudioTrackError(errorMessage: String) {
                    debugLog("[WebRTC] Audio playout error: ${errorMessage}")
                    recoverCallAudioAfterAdmError("playout error", recoverCapture = false)
                }
            })
            .createAudioDeviceModule()
        audioDeviceModule = audioModule
        peerConnectionFactory = PeerConnectionFactory.builder()
            .setAudioDeviceModule(audioModule)
            .setVideoEncoderFactory(encoderFactory)
            .setVideoDecoderFactory(decoderFactory)
            .createPeerConnectionFactory()
    }

    internal val isCameraSwitchInFlight: Boolean
        get() = cameraCapture?.switchInFlight == true

    internal fun canSwitchCamera(): Boolean = cameraFacings.current?.canSwitch == true

    internal fun setPreferredCameraFacing(facing: LocalCameraFacing) {
        if (localVideoEnabled && videoCapturer != null) return
        if (cameraFacings.snapshotOrProbe().name(facing) == null) return
        preferredCameraFacing = facing
    }

    internal suspend fun switchCamera() {
        val target = oppositeCameraFacing(requestedCameraFacing)
        if (cameraFacings.snapshotOrProbe().name(target) == null) {
            throw ErrorException("No ${cameraFacingLabel(target).lowercase()} available")
        }
        preferredCameraFacing = target
        applyRequestedCameraFacing()
    }

    private suspend fun applyRequestedCameraFacing() {
        if (!localVideoEnabled) return
        if (cameraCapture?.interrupted == true) {
            renewCameraReturn()
            return
        }
        if (requestedCameraFacing == activeCameraFacing) return
        val capture = cameraCapture ?: throw ErrorException("Camera switch unavailable")
        val capturer = capture.capturer as? CameraVideoCapturer ?: throw ErrorException("Camera switch unavailable")
        if (capture.switchInFlight) return
        val claim = cameraClaim(configurationGeneration, localVideoOffIntentGeneration, capture)
        capture.switchInFlight = true
        var target = requestedCameraFacing
        try {
            onCameraFacingsChanged?.invoke()
            while (localVideoEnabled && holdsCapture(claim) && !capture.interrupted) {
                target = requestedCameraFacing
                if (target == activeCameraFacing) break
                val name = cameraFacings.snapshotOrProbe().name(target)
                    ?: throw ErrorException("No ${cameraFacingLabel(target).lowercase()} available")
                val availability = awaitCaptureDeviceFree(claim, CaptureTeardown.camera, "camera", name)
                if (availability == CaptureDeviceWait.stale || !holdsCapture(claim) || !localVideoEnabled) return
                if (requestedCameraFacing != target) continue
                if (availability == CaptureDeviceWait.busy) failCaptureDeviceBusy(CaptureTeardown.camera, "camera")

                val switched = withContext(NonCancellable) {
                    val result = CompletableDeferred<kotlin.Result<LocalCameraFacing>>()
                    capturer.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
                        override fun onCameraSwitchDone(isFrontCamera: Boolean) {
                            result.complete(kotlin.Result.success(if (isFrontCamera) LocalCameraFacing.front else LocalCameraFacing.back))
                        }

                        override fun onCameraSwitchError(errorDescription: String?) {
                            result.complete(kotlin.Result.failure(ErrorException(errorDescription ?: "Camera switch failed")))
                        }
                    }, name)
                    select {
                        capture.ended.onAwait { false }
                        result.onAwait { outcome ->
                            if (!isCurrentCapture(capture)) false else {
                                activeCameraFacing = outcome.getOrThrow()
                                capture.cameraName = name
                                cachedCameraCapability = null
                                true
                            }
                        }
                    }
                }
                if (!switched || !holdsCapture(claim)) return
                if (requestedCameraFacing == target) preferredCameraFacing = null
                if (isWebcamCaptureActive) {
                    try {
                        startWebcamCapture(capturer, "switch")
                    } catch (_: Throwable) {
                    }
                }
            }
        } catch (error: Throwable) {
            if (holdsCapture(claim) && requestedCameraFacing == target) preferredCameraFacing = null
            throw error
        } finally {
            capture.switchInFlight = false
            if (isCurrentCapture(capture)) onCameraFacingsChanged?.invoke()
            bringCameraBack()
        }
    }

    private fun oppositeCameraFacing(facing: LocalCameraFacing): LocalCameraFacing {
        return when (facing) {
            LocalCameraFacing.front -> LocalCameraFacing.back
            LocalCameraFacing.back -> LocalCameraFacing.front
        }
    }

    private fun cameraFacingLabel(facing: LocalCameraFacing): String {
        return when (facing) {
            LocalCameraFacing.front -> "Front camera"
            LocalCameraFacing.back -> "Rear camera"
        }
    }

    private fun cameraToOpen(): Pair<String, LocalCameraFacing>? =
        if (videoCapturer == null) selectCamera() ?: throw ErrorException("No camera capturer") else null

    private fun selectCamera(): Pair<String, LocalCameraFacing>? {
        val names = cameraFacings.snapshotOrProbe()
        val preferred = requestedCameraFacing
        names.name(preferred)?.let { return Pair(it, preferred) }
        val fallback = oppositeCameraFacing(preferred)
        return names.name(fallback)?.let { Pair(it, fallback) }
    }

    private fun cameraEvents(capture: CaptureSession) = object : org.webrtc.CameraVideoCapturer.CameraEventsHandler {
        override fun onCameraError(errorDescription: String?) = applyCaptureCallback(capture, effect = {
            pauseInterruptedCamera(capture, PreviewInterruption.cameraError)
        })
        override fun onCameraDisconnected() = applyCaptureCallback(capture, effect = {
            pauseInterruptedCamera(capture, PreviewInterruption.inUseByAnotherClient)
        })
        override fun onCameraFreezed(errorDescription: String?) {}
        override fun onCameraOpening(cameraName: String?) {}
        override fun onFirstFrameAvailable() = applyCaptureCallback(capture, effect = {
            capture.returnBudget.pictureArrived(SystemClock.elapsedRealtime())
            LocalPreviewController.shared.noteCallCameraResumed()
        })
        override fun onCameraClosed() {}
    }

    private fun pauseInterruptedCamera(capture: CaptureSession, reason: PreviewInterruption) {
        capture.interrupted = true
        capture.returnBudget.cameraLost(SystemClock.elapsedRealtime())
        isWebcamCaptureActive = false
        activeWebcamCaptureProfile = null
        LocalPreviewController.shared.noteCallCameraInterruption(reason)
        bringCameraBack()
    }

    private fun pausedCamera(): CaptureSession? = cameraCapture?.takeIf {
        it.interrupted && it.published && !it.isEnding && !it.switchInFlight && localVideoEnabled
    }

    internal fun retryPausedCamera() {
        if (pausedCamera() == null) return
        personCameBack.complete(Unit)
        renewCameraReturn()
    }

    private fun renewCameraReturn() {
        pausedCamera()?.returnBudget?.renew()
        bringCameraBack()
    }

    private suspend fun awaitCamerasFreeOrPerson(): Boolean {
        while (true) {
            val allFree = coroutineScope {
                val free = async { awaitCamerasFree() }
                try {
                    select<Boolean?> {
                        personCameBack.onAwait { null }
                        free.onAwait { it }
                    }
                } finally {
                    free.cancel()
                }
            }
            if (allFree != null) return allFree
            personCameBack = CompletableDeferred()
            val wanted = selectCamera()?.first ?: return false
            if (awaitCameraAvailable(wanted, CaptureTeardown.DEVICE_WAIT_MILLIS)) return true
        }
    }

    private fun bringCameraBack() {
        if (pausedCamera() == null || cameraReturnJob?.isActive == true) return
        cameraReturnJob = cameraReturnScope.launch {
            while (true) {
                val waiting = pausedCamera() ?: return@launch
                val pause = waiting.returnBudget.nextPauseMillis()
                if (pause == null) {
                    debugLog("[WebRTC] The camera stays paused: no tries left")
                    NativePerformanceDiagnostics.event("camera_return", "result=paused")
                    return@launch
                }
                delay(pause)
                if (!awaitCamerasFreeOrPerson()) return@launch
                val paused = pausedCamera() ?: return@launch
                if (reopenCamera(paused)) return@launch
            }
        }
    }

    private fun cancelCameraReturn() {
        cameraReturnJob?.cancel()
        cameraReturnJob = null
        personCameBack = CompletableDeferred()
    }

    private suspend fun reopenCamera(paused: CaptureSession): Boolean {
        val claim = cameraClaim(configurationGeneration, localVideoOffIntentGeneration, paused)
        val source = videoSource ?: return false
        val spentHelper = surfaceTextureHelper
        surfaceTextureHelper = null
        CaptureTeardown.camera.release(paused.capturer, spentHelper) {}
        var helper: SurfaceTextureHelper? = null
        try {
            val wait = awaitCaptureDeviceFree(claim, CaptureTeardown.camera, "camera", selectCamera()?.first)
            if (wait != CaptureDeviceWait.free || !holdsCapture(claim)) return false
            helper = createCaptureHelper(CaptureTeardown.camera, "CaptureThread")
            if (!holdsCapture(claim)) return false
            val camera = selectCamera() ?: return false
            val context = ProcessInfo.processInfo.androidContext
            val opening = CaptureSession(returnBudget = paused.returnBudget)
            val capturer = openCameraCapturer(context, camera.first, cameraEvents(opening)) ?: return false
            opening.capturer = capturer
            opening.cameraName = camera.first
            opening.published = true
            cameraCapture = opening
            videoCapturer = capturer
            surfaceTextureHelper = helper
            helper = null
            paused.ended.complete(Unit)
            activeCameraFacing = camera.second
            preferredCameraFacing = null
            opening.interrupted = true
            capturer.initialize(
                surfaceTextureHelper,
                context,
                SessionCapturerObserver(source.capturerObserver) { cameraCapture === opening },
            )
            startWebcamCapture(capturer, "return")
            opening.interrupted = false
            debugLog("[WebRTC] Reopened the paused camera ${camera.first}")
            NativePerformanceDiagnostics.event("camera_return", "result=reopened")
            onCameraFacingsChanged?.invoke()
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            debugLog("[WebRTC] Reopening the paused camera failed: ${error}")
            return false
        } finally {
            helper?.let { CaptureTeardown.camera.release(null, it) {} }
        }
    }

    private fun startWebcamCapture(capturer: VideoCapturer?, action: String) {
        val activeCapturer = capturer ?: throw ErrorException("Camera capturer unavailable")
        val profile = configuredWebcamCaptureProfile()
        if (isWebcamCaptureActive) {
            if (profile == activeWebcamCaptureProfile) {
                adaptWebcamOutput()
                return
            }
            try {
                activeCapturer.changeCaptureFormat(profile.width, profile.height, profile.fps)
                activeWebcamCaptureProfile = profile
                adaptWebcamOutput()
                return
            } catch (error: Throwable) {
                debugLog("[WebRTC] Failed to update active camera capture format before $action: ${error}")
                stopWebcamCapture()
            }
        }
        try {
            activeCapturer.startCapture(profile.width, profile.height, profile.fps)
            isWebcamCaptureActive = true
        } catch (error: Throwable) {
            stopWebcamCapture()
            try {
                activeCapturer.startCapture(profile.width, profile.height, profile.fps)
                isWebcamCaptureActive = true
            } catch (retryError: Throwable) {
                val detail = retryError.localizedMessage ?: retryError.toString()
                throw ErrorException("Camera capture failed to $action: $detail")
            }
        }
        cachedCameraCapability = null
        activeWebcamCaptureProfile = profile
        adaptWebcamOutput()
    }

    private fun stopWebcamCapture() {
        val capturer = videoCapturer ?: run {
            isWebcamCaptureActive = false
            return
        }
        try {
            capturer.stopCapture()
        } catch (_: Throwable) {
        } finally {
            isWebcamCaptureActive = false
            activeWebcamCaptureProfile = null
        }
    }

    private suspend fun releasePreJoinCameraPreview() {
        withContext(Dispatchers.Main.immediate) {
            CameraPreviewController.releasePreview()
        }
        if (!PreviewCameraOpens.shared.awaitPendingOpen()) {
            debugLog("[WebRTC] The lobby camera never finished opening; opening the call camera")
        }
        delay(PRE_JOIN_CAMERA_RELEASE_SETTLE_MS)
    }

    private fun resolvePeerConnectionOptions(): MediasoupPeerConnection.Options? {
        val raw = runtimeIceServersJSON ?: return null
        val iceServers = parseIceServers(raw)
        if (iceServers.isEmpty()) return null

        val rtcConfig = PeerConnection.RTCConfiguration(iceServers)
        val options = MediasoupPeerConnection.Options()
        options.setRTCConfig(rtcConfig)
        return options
    }

    private fun parseIceServers(raw: String): List<PeerConnection.IceServer> {
        val array = try {
            JSONArray(raw)
        } catch (_: Throwable) {
            return emptyList()
        }
        val servers = mutableListOf<PeerConnection.IceServer>()

        for (index in 0 until array.length()) {
            val obj = array.optJSONObject(index) ?: continue
            val urlsValue = obj.opt("urls")
            val urls = when (urlsValue) {
                is JSONArray -> {
                    val out = mutableListOf<String>()
                    for (urlIndex in 0 until urlsValue.length()) {
                        val url = urlsValue.optString(urlIndex).trim()
                        if (url.isNotEmpty()) out.add(url)
                    }
                    out
                }
                is String -> listOf(urlsValue.trim()).filter { it.isNotEmpty() }
                else -> emptyList()
            }
            if (urls.isEmpty()) continue

            val builder = PeerConnection.IceServer.builder(urls)
            val username = obj.optString("username", "").trim()
            val credential = obj.optString("credential", "").trim()
            if (username.isNotEmpty()) builder.setUsername(username)
            if (credential.isNotEmpty()) builder.setPassword(credential)
            servers.add(builder.createIceServer())
        }

        return servers
    }

    private fun encodeJSONString(value: Any): String {
        val data = JSONEncoder().encode(value)
        return data.platformValue.toString(Charsets.UTF_8)
    }

    private inline fun <reified T : Decodable> decodeJSONString(raw: String, allowFailure: Boolean = false): T? {
        val data = Data(platformValue = raw.toByteArray(Charsets.UTF_8))
        return try {
            JSONDecoder().decode(T::class, from = data)
        } catch (error: Throwable) {
            if (allowFailure) null else throw error
        }
    }
}
