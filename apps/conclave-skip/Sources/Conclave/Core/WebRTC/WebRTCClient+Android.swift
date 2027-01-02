// SKIP SYMBOLFILE
#if SKIP
import Foundation

@MainActor
final class VideoTrackWrapper: Identifiable {
    let id: String
    let userId: String
    let isLocal: Bool
    let consumerGeneration: Int

    var rtcVideoTrack: Any?
    var isEnabled: Bool = false
    var isReceivingFrames: Bool = true

    init(
        id: String,
        userId: String,
        isLocal: Bool,
        track: Any? = nil,
        consumerGeneration: Int = 0
    ) {
        self.id = id
        self.userId = userId
        self.isLocal = isLocal
        self.rtcVideoTrack = track
        self.consumerGeneration = consumerGeneration
    }

    func setTrack(_ track: Any?) {
        self.rtcVideoTrack = track
    }
}

@MainActor
final class WebRTCClient {
    var onLocalAudioEnabledChanged: ((Bool) -> Void)?
    var onLocalVideoEnabledChanged: ((Bool) -> Void)?
    var onTransportConnectionStateChanged: ((String, String) -> Void)?
    var onCallAudioRouteChanged: (() -> Void)?
    var onCameraFacingsChanged: (() -> Void)?
    var onTeardownStuck: ((String) -> Void)?
    var onLocalAudioProducerLost: (() -> Void)?
    var onLocalVideoProducerLost: (() -> Void)?
    var onLocalScreenProducerLost: (() -> Void)?

    private(set) var localAudioEnabled: Bool = false
    var hasLocalAudioProducer: Bool { fatalError() }
    var isLocalAudioPublishingHealthy: Bool { fatalError() }
    private(set) var localVideoEnabled: Bool = false
    var hasLocalVideoProducer: Bool { fatalError() }
    var currentCameraFacing: LocalCameraFacing { fatalError() }
    var remoteVideoTracks: [String: VideoTrackWrapper] = [:]
    var isConfigured: Bool { fatalError() }
    var isSendRouteOpening: Bool { fatalError() }
    func hasBrokenTransport() -> Bool { fatalError() }

    func prewarmMediaStack() { fatalError() }
    func configure(socketManager: SocketIOManager, rtpCapabilities: RtpCapabilities, iceServersJSON: String?, joinTransports: JoinTransports? = nil) { fatalError() }
    func confirmTransports() async throws { fatalError() }
    func createTransports() async throws { fatalError() }
    func createReceiveTransport() async throws { fatalError() }
    func restartIce() async -> Bool { fatalError() }
    func restartIce(transportKind: String) async -> Bool { fatalError() }
    func consumeProducer(producerId: String, producerUserId: String, producerKind: String? = nil, producerType: String = "webcam", preferHighWebcamLayer: Bool = false, initialReceiveConnectionQuality: ConnectionQuality = .unknown, roomId: String? = nil, meetingLifecycleGeneration: Int = 0) async throws { fatalError() }
    func closeConsumer(producerId: String, userId: String) { fatalError() }
    func applyRemoteConsumerBandwidthPolicy(
        focusedUserIds: Set<String>,
        visibleUserIds: Set<String>,
        connectionQuality: ConnectionQuality,
        videoQuality: VideoQuality,
        receiveVideo: Bool,
        pausesUnseen: Bool = false,
        dataSaver: Bool = false
    ) async { fatalError() }
    func updateVideoQuality(_ quality: VideoQuality) { fatalError() }
    func updateMediaPublishConfiguration(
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
        screenDegradationPreference: String
    ) { fatalError() }
    func refreshLocalMediaForQualitySettings() async { fatalError() }
    func applyLocalBandwidthProfile(connectionQuality: ConnectionQuality) { fatalError() }
    func refreshLocalAudioProducerForBandwidthProfile(connectionQuality: ConnectionQuality) async { fatalError() }
    func refreshLocalVideoProducerForBandwidthProfile(connectionQuality: ConnectionQuality) async { fatalError() }
    func refreshLocalScreenProducerForBandwidthProfile(connectionQuality: ConnectionQuality) async { fatalError() }
    func activateCallAudioSession() { fatalError() }

    func setCallOnHold(_ onHold: Bool) { fatalError() }
    func startProducingAudio() async throws { fatalError() }
    func startProducingVideo() async throws { fatalError() }
    func cleanup(notifyLocalState: Bool = true, preserveCallAudioRouting: Bool = false) async { fatalError() }
    func checkVideoFreezes() async { fatalError() }
    func refreshVideoDecoders(userId: String? = nil) async { fatalError() }
    func sampleConnectionQualitySample() async -> ConnectionQualitySample { fatalError() }
    func consumerId(forProducer producerId: String) -> String? { fatalError() }
    func hasConsumerGeneration(forProducer producerId: String) -> Bool { fatalError() }
    func waitForFirstDecodedVideoFrame(consumerId: String, timeoutMilliseconds: Int) async throws -> Bool { fatalError() }
    func cancelFirstDecodedVideoFrameObservation(consumerId: String) { fatalError() }
    func closeConsumer(consumerId: String) { fatalError() }
    func closeConsumers(exceptProducerIds producerIds: [String]) { fatalError() }
    func closeConsumers(userIdPrefix: String) { fatalError() }
    func applyConsumerTelemetry(_ notification: ConsumerTelemetryNotification) { fatalError() }
    func hasAudioConsumer(userIdPrefix: String) -> Bool { fatalError() }
    func setParticipantAudioGain(userId: String, gain: Double) { fatalError() }
    func resetParticipantAudioGains() { fatalError() }
    func setAudioConsumersEnabled(userIdPrefix: String, enabled: Bool) { fatalError() }
    func setAudioEnabled(_ enabled: Bool) async throws { fatalError() }
    func suspendLocalAudioForRecovery() { fatalError() }
    func reassertLocalAudioProducerUnmuted() async throws { fatalError() }
    func setVideoEnabled(_ enabled: Bool) async throws { fatalError() }
    func retryPausedCamera() { fatalError() }
    func suspendLocalVideoForRecovery() async { fatalError() }
    var isCameraSwitchInFlight: Bool { fatalError() }
    func canSwitchCamera() -> Bool { fatalError() }
    func setPreferredCameraFacing(_ facing: LocalCameraFacing) { fatalError() }
    func switchCamera() async throws { fatalError() }
    func closeLocalAudioProducer() async { fatalError() }
    func closeLocalVideoProducer() async { fatalError() }
    func closeLocalScreenProducer() async { fatalError() }
    func closeLocalScreenProducer(consentGrant: Int) async { fatalError() }
    func closeLocalMedia(kind: String, type: String, producerId: String? = nil) async -> Bool { fatalError() }
    func startScreenSharing(consentGrant: Int, takeOverFrom: String? = nil) async throws { fatalError() }
    func stopScreenSharing() async { fatalError() }

    func getCaptureSession() -> Any? { nil }
    func getLocalVideoTrack() -> Any? { nil }
    func localVideoStageKey() -> String { fatalError() }
    func remoteVideoTrack(forUserId userId: String) -> VideoTrackWrapper? { fatalError() }

    func sampleAudioLevels(localUserId: String? = nil) -> [String: Double] { fatalError() }

    func availableAudioInputs() -> [AudioDevice] { fatalError() }
    func availableAudioOutputs() -> [AudioDevice] { fatalError() }
    func currentAudioInputId() -> String? { fatalError() }
    func currentAudioOutputId() -> String? { fatalError() }
    func selectAudioInput(_ deviceId: String) { fatalError() }
    func selectAudioOutput(_ deviceId: String) { fatalError() }
    func testSpeaker() { fatalError() }

    var supportsLiveNoiseSuppressionChange: Bool { fatalError() }
    func applyNoiseSuppression(_ enabled: Bool) async -> Bool { fatalError() }
    func sampleLocalMicrophoneLevel() -> Double { fatalError() }
    func playTestTone() { fatalError() }

    var mirrorsLocalVideo: Bool { fatalError() }
    func cameraCaptureCapability() -> CameraCaptureCapability { fatalError() }
    func sampleConnectionStatsCounters() async -> ConnectionStatsCounters? { fatalError() }
}
#endif
