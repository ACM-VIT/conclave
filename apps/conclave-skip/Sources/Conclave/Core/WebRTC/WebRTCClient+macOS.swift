#if os(macOS) && !SKIP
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
    var onLocalAudioProducerLost: (() -> Void)?
    var onLocalVideoProducerLost: (() -> Void)?
    var onLocalScreenProducerLost: (() -> Void)?

    var testCallGate: (@MainActor (String) async throws -> Void)?

    var testClosesLocalMedia: (@MainActor (String) -> Bool)?

    private(set) var configurationGeneration = 0

    var testCallLog: (@MainActor (String) -> Void)?

    var testModelsLocalAudioState = false

    var testReportsLocalVideoState = false

    var testCanSwitchCamera = false

    private(set) var testLocalMediaReportCount = 0
    private var testLocalAudioMuteIntent = 0
    private var testLocalAudioLive = false
    private var testLocalVideoOffIntent = 0

    private(set) var localAudioEnabled: Bool = false
    var hasLocalAudioProducer = false
    var isLocalAudioPublishingHealthy: Bool {
        testModelsLocalAudioState && hasLocalAudioProducer && testLocalAudioLive
    }
    private(set) var localVideoEnabled: Bool = false
    var hasLocalVideoProducer = false
    var currentCameraFacing: LocalCameraFacing { .front }
    var remoteVideoTracks: [String: VideoTrackWrapper] = [:]
    var isConfigured = false
    var isSendRouteOpening = false
    func hasBrokenTransport() -> Bool { false }

    func configure(socketManager: SocketIOManager, rtpCapabilities: RtpCapabilities, iceServersJSON: String?, joinTransports: JoinTransports? = nil) {
        configurationGeneration += 1
    }
    func confirmTransports() async throws { try await testCallGate?("confirmTransports") }
    func createTransports() async throws { try await testCallGate?("createTransports") }
    func createReceiveTransport() async throws { try await testCallGate?("createReceiveTransport") }
    func restartIce() async -> Bool {
        try? await testCallGate?("restartIce")
        return false
    }
    func restartIce(transportKind: String) async -> Bool { false }
    func consumeProducer(producerId: String, producerUserId: String, producerKind: String? = nil, producerType: String = "webcam", preferHighWebcamLayer: Bool = false, initialReceiveConnectionQuality: ConnectionQuality = .unknown, roomId: String? = nil, meetingLifecycleGeneration: Int = 0) async throws {
        try await testCallGate?("consume:" + producerId)
    }
    func closeConsumer(producerId: String, userId: String) { }
    func applyRemoteConsumerBandwidthPolicy(
        focusedUserIds: Set<String>,
        visibleUserIds: Set<String>,
        connectionQuality: ConnectionQuality,
        videoQuality: VideoQuality,
        receiveVideo: Bool,
        pausesUnseen: Bool = false,
        dataSaver: Bool = false
    ) async {
        testLastPausesUnseen = pausesUnseen
        testLastReceiveVideo = receiveVideo
        testLastReceiveDataSaver = dataSaver
        testBandwidthPolicyCalls += 1
        testLastFocusedUserIds = focusedUserIds
        testLastVisibleUserIds = visibleUserIds
    }
    func updateVideoQuality(_ quality: VideoQuality) { }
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
    ) { }
    func refreshLocalMediaForQualitySettings() async { }
    func applyLocalBandwidthProfile(connectionQuality: ConnectionQuality) { }
    func refreshLocalAudioProducerForBandwidthProfile(connectionQuality: ConnectionQuality) async { }
    func refreshLocalVideoProducerForBandwidthProfile(connectionQuality: ConnectionQuality) async { }
    func refreshLocalScreenProducerForBandwidthProfile(connectionQuality: ConnectionQuality) async { }
    func activateCallAudioSession() { }
    func startProducingAudio() async throws {
        let generation = configurationGeneration
        let muteIntent = testLocalAudioMuteIntent
        try await testCallGate?("startProducingAudio")
        guard generation == configurationGeneration else { return }
        guard testModelsLocalAudioState else {
            hasLocalAudioProducer = true
            return
        }

        guard muteIntent == testLocalAudioMuteIntent else { return }
        hasLocalAudioProducer = true
        testCommitLiveMicrophone()
    }
    func startProducingVideo() async throws {
        let generation = configurationGeneration
        let offIntent = testLocalVideoOffIntent
        do {
            try await testCallGate?("startProducingVideo")
        } catch {
            testReportLocalVideo(false)
            throw error
        }
        guard generation == configurationGeneration, offIntent == testLocalVideoOffIntent else { return }
        hasLocalVideoProducer = true
        testReportLocalVideo(true)
    }
    func cleanup(notifyLocalState: Bool = true, preserveCallAudioRouting: Bool = false) async {
        configurationGeneration += 1
        testReleaseScreenShare()
        hasLocalAudioProducer = false
        hasLocalVideoProducer = false
        testLocalAudioLive = false
        if !preserveCallAudioRouting { testCallLog?("releaseCallAudio") }
        try? await testCallGate?("cleanup(notifyLocalState: \(notifyLocalState))")
        testReportLocalVideo(false, notifies: notifyLocalState)
    }
    func checkVideoFreezes() async { testPictureChecks += 1 }
    func sampleConnectionQualitySample() async -> ConnectionQualitySample {
        ConnectionQualitySample(
            publishQuality: .unknown,
            receiveQuality: .unknown,
            overallQuality: .unknown,
            screenSharePublishQuality: .unknown
        )
    }
    func consumerId(forProducer producerId: String) -> String? { nil }
    func hasConsumerGeneration(forProducer producerId: String) -> Bool { false }
    func waitForFirstDecodedVideoFrame(consumerId: String, timeoutMilliseconds: Int) async throws -> Bool { false }
    func cancelFirstDecodedVideoFrameObservation(consumerId: String) { }
    func closeConsumer(consumerId: String) { }
    func closeConsumers(exceptProducerIds producerIds: [String]) { }
    func closeConsumers(userIdPrefix: String) { }
    func applyConsumerTelemetry(_ notification: ConsumerTelemetryNotification) { }
    func handleWebcamReceiverCapacityProof(
        _ notification: WebcamReceiverCapacityProofNotification,
        expectedRoomId: String
    ) { }
    func invalidateWebcamReceiverCapacityAuthority() { }
    func consumeIntentionalLocalVideoProducerClose(producerId: String) -> Bool { false }
    func consumeIntentionalLocalAudioProducerClose(producerId: String) -> Bool { false }
    func hasAudioConsumer(userIdPrefix: String) -> Bool { false }
    func setParticipantAudioGain(userId: String, gain: Double) { }
    func resetParticipantAudioGains() { }
    func setAudioConsumersEnabled(userIdPrefix: String, enabled: Bool) { }
    func setAudioEnabled(_ enabled: Bool) async throws {
        let muteIntent = testLocalAudioMuteIntent
        if !enabled, testModelsLocalAudioState {

            testApplyLocalMute()
        }
        try await testCallGate?("setAudioEnabled(\(enabled))")
        guard testModelsLocalAudioState, enabled, hasLocalAudioProducer,
              muteIntent == testLocalAudioMuteIntent else { return }
        testCommitLiveMicrophone()
    }
    func suspendLocalAudioForRecovery() {
        testCallLog?("suspendLocalAudioForRecovery")
        if testModelsLocalAudioState {
            testApplyLocalMute()
            return
        }
        localAudioEnabled = false
        testReportLocalAudio(false)
    }
    func reassertLocalAudioProducerUnmuted() async throws { try await testCallGate?("reassertLocalAudioProducerUnmuted") }
    func setVideoEnabled(_ enabled: Bool) async throws {
        if !enabled { testLocalVideoOffIntent += 1 }
        try await testCallGate?("setVideoEnabled(\(enabled))")
    }
    func fenceLocalVideoForHold() {
        testLocalVideoOffIntent += 1
        testReportLocalVideo(false)
        testCallLog?("fenceLocalVideoForHold")
    }
    func suspendLocalVideoForRecovery() async {
        testLocalVideoOffIntent += 1
        testReportLocalVideo(false)
        try? await testCallGate?("suspendLocalVideoForRecovery")
    }
    func canSwitchCamera() -> Bool { testCanSwitchCamera }
    func setPreferredCameraFacing(_ facing: LocalCameraFacing) { }
    func switchCamera() async throws { try await testCallGate?("switchCamera") }
    func closeLocalAudioProducer() async {
        hasLocalAudioProducer = false
        testLocalAudioLive = false
        try? await testCallGate?("closeLocalAudioProducer")
    }
    func closeLocalVideoProducer() async {
        testLocalVideoOffIntent += 1
        hasLocalVideoProducer = false
        testReportLocalVideo(false)
        try? await testCallGate?("closeLocalVideoProducer")
    }
    func closeLocalScreenProducer() async {
        testReleaseScreenShare()
    }

    private(set) var testScreenShareGrant: Int?

    var testReleasesScreenConsent: (@MainActor (Int) -> Void)?

    var testRefusesScreenShareStart = false

    var testScreenTakenBy: PresenterName?

    private(set) var testTookScreenFrom: String?

    func startScreenSharing(consentGrant: Int, takeOverFrom: String? = nil) async throws {
        let generation = configurationGeneration
        try await testCallGate?("startScreenSharing")
        if let taken = testScreenTakenBy, taken.userId != takeOverFrom {
            throw ScreenShareTakenError(presenter: taken)
        }
        testTookScreenFrom = takeOverFrom
        if testRefusesScreenShareStart {
            throw CancellationError()
        }
        guard generation == configurationGeneration else {
            testReleasesScreenConsent?(consentGrant)
            throw CancellationError()
        }
        testScreenShareGrant = consentGrant
    }

    func closeLocalScreenProducer(consentGrant: Int) async {
        guard testScreenShareGrant == consentGrant else { return }
        testReleaseScreenShare()
    }

    private func testReleaseScreenShare() {
        guard let grant = testScreenShareGrant else { return }
        testScreenShareGrant = nil
        testReleasesScreenConsent?(grant)
    }

    func testUnsupportedScreenShare() async { try? await testCallGate?("screenShare") }
    func closeLocalMedia(kind: String, type: String, producerId: String? = nil) async -> Bool {

        let isScreen = type == ProducerType.screen.rawValue
        let name = isScreen ? "screen" : kind
        if name == "video", producerId == nil { testLocalVideoOffIntent += 1 }
        guard testClosesLocalMedia?(name) == true else {
            testCallLog?("closeLocalMedia(\(name))")
            return false
        }
        switch name {
        case "audio":
            hasLocalAudioProducer = false
            testLocalAudioLive = false
        case "video":
            hasLocalVideoProducer = false
            testReportLocalVideo(false)
        default:

            break
        }

        try? await testCallGate?("closeLocalMedia(\(name))")
        return true
    }

    private func testApplyLocalMute() {
        testLocalAudioMuteIntent += 1
        testLocalAudioLive = false
        localAudioEnabled = false
        testReportLocalAudio(false)
    }

    private func testCommitLiveMicrophone() {
        testCallLog?("microphoneLive")
        testLocalAudioLive = true
        localAudioEnabled = true
        testReportLocalAudio(true)
    }

    private func testReportLocalAudio(_ enabled: Bool) {
        guard let listener = onLocalAudioEnabledChanged else { return }
        testLocalMediaReportCount += 1
        listener(enabled)
    }

    private func testReportLocalVideo(_ enabled: Bool, notifies: Bool = true) {
        guard testReportsLocalVideoState else { return }
        localVideoEnabled = enabled
        guard notifies, let listener = onLocalVideoEnabledChanged else { return }
        testLocalMediaReportCount += 1
        listener(enabled)
    }

    func getCaptureSession() -> Any? { nil }
    func getLocalVideoTrack() -> Any? { nil }
    func localVideoStageKey() -> String { "" }
    func remoteVideoTrack(forUserId userId: String) -> VideoTrackWrapper? {
        let normalized = userId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return nil }
        return remoteVideoTracks[normalized]
    }

    var testAudioLevels: [String: Double] = [:]
    private(set) var testAudioLevelSampleCount = 0

    func sampleAudioLevels(localUserId: String? = nil) -> [String: Double] {
        testAudioLevelSampleCount += 1
        return testAudioLevels
    }

    func availableAudioInputs() -> [AudioDevice] { [] }
    func availableAudioOutputs() -> [AudioDevice] { [] }
    func currentAudioInputId() -> String? { nil }
    func currentAudioOutputId() -> String? { nil }
    func selectAudioInput(_ deviceId: String) { }
    func selectAudioOutput(_ deviceId: String) { }
    func testSpeaker() { }

    var supportsLiveNoiseSuppressionChange: Bool { false }
    func applyNoiseSuppression(_ enabled: Bool) async -> Bool { false }
    func sampleLocalMicrophoneLevel() -> Double { 0 }
    func playTestTone() { }

    private(set) var testLastReceiveDataSaver = false
    private(set) var testLastPausesUnseen = false
    private(set) var testLastReceiveVideo = true
    private(set) var testBandwidthPolicyCalls = 0
    private(set) var testPictureChecks = 0
    private(set) var testLastFocusedUserIds: Set<String> = []
    private(set) var testLastVisibleUserIds: Set<String> = []

    var testConnectionStats: ConnectionStatsCounters?
    var mirrorsLocalVideo: Bool {
        LocalVideoMirrorPolicy.mirrors(isFront: currentCameraFacing == .front, preference: LocalVideoMirrorPreference.shared.isOn)
    }
    func cameraCaptureCapability() -> CameraCaptureCapability { CameraCaptureCapability.unknown }
    func sampleConnectionStatsCounters() async -> ConnectionStatsCounters? { testConnectionStats }
}
#endif
