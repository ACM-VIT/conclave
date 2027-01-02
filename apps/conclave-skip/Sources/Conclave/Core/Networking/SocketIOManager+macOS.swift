#if os(macOS) && !SKIP
import Foundation

@MainActor
final class SocketIOManager {
    var isConnected = false
    private(set) var connectionError: Error?

    var onConnected: (() -> Void)?
    var onDisconnected: ((String?) -> Void)?
    var onError: ((Error) -> Void)?

    var onWaitingRoomStatus: ((WaitingRoomStatusNotification) -> Void)?
    var onJoinApproved: ((JoinDecisionNotification) -> Void)?
    var onJoinRejected: ((JoinDecisionNotification) -> Void)?
    var onHostAssigned: ((HostAssignedNotification) -> Void)?
    var onActiveSpeakerChanged: ((ActiveSpeakerChangedNotification) -> Void)?
    var onHostChanged: ((HostChangedNotification) -> Void)?
    var onAdminUsersChanged: ((AdminUsersChangedNotification) -> Void)?
    var onKicked: ((KickedNotification) -> Void)?
    var onSeatMoved: ((SeatMovedNotification) -> Void)?
    var onRoomClosed: ((RoomClosedNotification) -> Void)?
    var onRoomEnded: ((RoomEndedNotification) -> Void)?
    var onServerRestarting: ((ServerRestartingNotification) -> Void)?
    var onRoomRecoveryPass: ((RoomRecoveryPassNotification) -> Void)?
    var onRoomAIChanged: ((RoomAIState) -> Void)?
    var onAdminNotice: ((AdminNoticeNotification) -> Void)?
    var onAdminHandsCleared: ((AdminHandsClearedNotification) -> Void)?
    var onAdminRoomStateChanged: ((AdminRoomStateChangedNotification) -> Void)?
    var onMeetingConfigChanged: ((MeetingConfigSnapshot) -> Void)?
    var onWebinarConfigChanged: ((WebinarConfigSnapshot) -> Void)?
    var onWebinarAttendeeCountChanged: ((WebinarAttendeeCountChangedNotification) -> Void)?
    var onWebinarFeedChanged: ((WebinarFeedChangedNotification) -> Void)?
    var onWebinarParticipantJoined: ((WebinarParticipantJoinedNotification) -> Void)?

    var onWebinarQaChanged: ((WebinarQaChangedNotification) -> Void)?
    var onWebinarQaSnapshot: ((WebinarQaSnapshot) -> Void)?
    var onWebinarHandQueueChanged: ((WebinarHandQueueChangedNotification) -> Void)?
    var onWebinarPromoted: ((WebinarPromotedNotification) -> Void)?
    var onWebinarDemoted: ((WebinarDemotedNotification) -> Void)?
    var onWebinarStageInviteUsed: ((WebinarStageInviteUsedNotification) -> Void)?
    var onBrowserState: ((BrowserStateNotification) -> Void)?
    var onBrowserClosed: ((BrowserClosedNotification) -> Void)?
    var onBrowserFrame: ((Data, @escaping (Bool) -> Void) -> Void)?
    var onBrowserCursorOwners: (([SharedBrowserCursorOwner]) -> Void)?
    var onBrowserCursors: ((String) -> Void)?
    var onAppsState: ((AppsStateNotification) -> Void)?
    var onAppsYjsUpdate: ((AppsYjsUpdateNotification) -> Void)?
    var onAppsAwareness: ((AppsAwarenessNotification) -> Void)?
    var onGameState: ((GamePublicState) -> Void)?
    var onGameView: ((GamePlayerViewNotification) -> Void)?
    var onGameSnapshot: ((GameStateResponse) -> Void)?
    var onGameEnded: ((GameEndedNotification) -> Void)?
    var onGameVote: ((GameVoteState?) -> Void)?

    var onUserJoined: ((UserJoinedNotification) -> Void)?
    var onUserLeft: ((UserLeftNotification) -> Void)?
    var onDisplayNameSnapshot: ((DisplayNameSnapshotNotification) -> Void)?
    var onDisplayNameUpdated: ((DisplayNameUpdatedNotification) -> Void)?
    var onParticipantMuted: ((ParticipantMutedNotification) -> Void)?
    var onParticipantCameraOff: ((ParticipantCameraOffNotification) -> Void)?
    var onParticipantConnectionState: ((ParticipantConnectionStateNotification) -> Void)?

    var onNewProducer: ((ProducerInfo) -> Void)?
    var onProducerClosed: ((ProducerClosedNotification) -> Void)?
    var onConsumerTelemetry: ((ConsumerTelemetryNotification) -> Void)?
    var onWebcamReceiverCapacityProof: ((WebcamReceiverCapacityProofNotification) -> Void)?

    var onChatMessage: ((ChatMessage) -> Void)?
    var onChatHistorySnapshot: ((ChatHistorySnapshotNotification) -> Void)?

    var onChatReactionChanged: ((ChatReactionChangedNotification) -> Void)?
    var onConclaveAssistantPacket: ((ConclaveAssistantMessageNotification) -> Void)?
    var onReaction: ((Reaction) -> Void)?

    var onHandRaised: ((HandRaisedNotification) -> Void)?
    var onHandRaisedSnapshot: ((HandRaisedSnapshotNotification) -> Void)?

    var onRoomLockChanged: ((RoomLockChangedNotification) -> Void)?
    var onChatLockChanged: ((ChatLockChangedNotification) -> Void)?
    var onNoGuestsChanged: ((NoGuestsChangedNotification) -> Void)?
    var onDmStateChanged: ((DmStateChangedNotification) -> Void)?
    var onImageAttachmentsStateChanged: ((ImageAttachmentsStateChangedNotification) -> Void)?

    var onParticipantMediaPermissionsChanged: ((ParticipantMediaPermissionsChangedNotification) -> Void)?
    var onTtsDisabledChanged: ((TtsDisabledChangedNotification) -> Void)?
    var onReactionsDisabledChanged: ((ReactionsDisabledChangedNotification) -> Void)?
    var onPendingUsersSnapshot: ((PendingUsersSnapshotNotification) -> Void)?
    var onUserRequestedJoin: ((UserRequestedJoinNotification) -> Void)?
    var onPendingUserChanged: ((PendingUserChangedNotification) -> Void)?
    var onRedirect: ((RedirectNotification) -> Void)?
    var onSetVideoQuality: ((SetVideoQualityNotification) -> Void)?
    var onAdminMediaEnforced: ((AdminMediaEnforcedNotification) -> Void)?
    var onAdminBulkMediaEnforced: ((AdminBulkMediaEnforcedNotification) -> Void)?

    var testCallGate: (@MainActor (String) async throws -> Void)?

    var testProducers: [ProducerInfo] = []

    var testSendChatError: Error?
    var testSendChatResponse: ChatMessage?
    private(set) var testSentChats: [String] = []
    private(set) var testLastSendId: String?

    var testLastSendSuppressedEmbeds = false
    var testChatReactionError: Error?
    var testChatReactionResult: [ChatMessageReaction]?
    var testReports: [ReportSubmitRequest] = []
    var testReportAnswer = ReportSubmitResponse.sent
    var testTranscriptToken: TranscriptTokenResponse?
    var testRoomAI: (@MainActor () async throws -> RoomAIState)?
    var testAICatalogs: [RoomAICatalog] = []
    var testConfigureRoomAI: (@MainActor (RoomAIConfigureRequest) async throws -> RoomAIConfigureResponse)?
    var testAck: (@MainActor (String, Data) async throws -> Data)?
    var testGameCatalog: [GameCatalogEntry] = []
    var testGameState = GameStateResponse(active: false, publicState: nil, view: nil, vote: nil)
    var testConclaveAuthorization: (@MainActor () async throws -> ConclaveAuthorizeResponse)?
    var testRelayedAnswers: [ConclaveAssistantRelayPacket] = []
    var testPostedAnswers: [ConclaveAssistantRelayPacket] = []
    var testAnswerIsPosted: @MainActor () async throws -> Bool = { true }
    var testRelayTokens: [String] = []

    private(set) var testLink: SfuLink?
    var testJoinRoom: (@MainActor (SfuLink?, Int) async throws -> JoinRoomResponse)?

    func connect(_ opening: SfuOpening) async throws {
        disconnect()
        try adopt(try await opening.open())
    }
    func adopt(_ link: SfuLink) throws {
        guard link.isOpen else { throw SfuConnectionError.closed }
        testLink = link
        isConnected = true
        onConnected?()
    }
    func disconnect() {
        guard testLink != nil else { return }
        testLink = nil
        isConnected = false
    }

    func joinRoom(
        roomId: String,
        sessionId: String,
        displayName: String?,
        meetingInviteCode: String? = nil,
        webinarInviteCode: String? = nil,
        roomRecoveryPass: String? = nil,
        transports: JoinTransportsRequest? = nil,
        answerWithinSeconds: Int = 30
    ) async throws -> JoinRoomResponse {
        if let testJoinRoom { return try await testJoinRoom(testLink, answerWithinSeconds) }
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }

    func createProducerTransport() async throws -> TransportResponse {
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }
    func createConsumerTransport() async throws -> TransportResponse {
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }
    func connectProducerTransport(transportId: String, dtlsParameters: DtlsParameters) async throws { }
    func connectConsumerTransport(transportId: String, dtlsParameters: DtlsParameters) async throws { }
    func restartIce(transport: String, transportId: String?) async throws -> RestartIceResponse {
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }

    func produce(
        transportId: String,
        kind: String,
        rtpParameters: RtpParameters,
        type: ProducerType,
        paused: Bool,
        webcamReceiverCapacityTransition: WebcamReceiverCapacityTransition? = nil
    ) async throws -> String {
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }

    func consume(
        producerId: String,
        rtpCapabilities: RtpCapabilities,
        transportId: String?,
        preferredSpatialLayer: Int? = nil,
        preferredTemporalLayer: Int? = nil,
        priority: Int? = nil,
        plannedHandoffRequestId: String? = nil,
        plannedHandoffPredecessorConsumerId: String? = nil,
        timeoutMilliseconds: Int? = nil
    ) async throws -> ConsumeResponse {
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }
    func abortConsumerHandoffAndWait(
        requestId: String,
        producerId: String,
        predecessorConsumerId: String,
        timeoutMilliseconds: Int = 1_000
    ) async throws -> AbortConsumerHandoffResponse {
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }
    func resumeConsumer(consumerId: String, requestKeyFrame: Bool = false, timeoutMilliseconds: Int? = nil) async throws { }
    func closeConsumer(consumerId: String) { }
    func closeConsumerAndWait(consumerId: String, timeoutMilliseconds: Int = 1_250) async throws { }
    func setConsumerPreferences(
        consumerId: String,
        spatialLayer: Int? = nil,
        temporalLayer: Int? = nil,
        priority: Int? = nil,
        paused: Bool? = nil,
        requestKeyFrame: Bool = false
    ) async throws { }
    func getProducers() async throws -> GetProducersResponse {
        try await testCallGate?("getProducers")
        return GetProducersResponse(producers: testProducers)
    }
    func getRooms() async throws -> [RoomInfo] { [] }

    func toggleMute(producerId: String, paused: Bool) async throws { }
    func toggleCamera(producerId: String, paused: Bool) async throws { }
    func closeProducer(producerId: String) async throws { }

    func sendChat(content: String, gif: ChatGifAttachment? = nil, image: ChatImageAttachment? = nil, recipient: String? = nil, replyTo: ChatReplyPreview? = nil, suppressEmbeds: Bool = false, sendId: String? = nil) async throws -> ChatMessage {
        testSentChats.append(content)
        testLastSendId = sendId
        if let error = testSendChatError { throw error }
        testLastSendSuppressedEmbeds = suppressEmbeds
        if let response = testSendChatResponse { return response }
        return ChatMessage(userId: "local", displayName: "You", content: content, gif: gif, image: image, replyTo: replyTo,
                           suppressEmbeds: suppressEmbeds)
    }
    func toggleChatReaction(messageId: String, emoji: String) async throws -> [ChatMessageReaction] {
        try await testCallGate?("toggleChatReaction(\(emoji))")
        if let error = testChatReactionError { throw error }
        return testChatReactionResult ?? []
    }
    func authorizeChatImageUpload(agreed: [AICompany]) async throws -> ChatImageUploadAuthorization {
        if let testAck {
            let request = ChatImageUploadAuthorizeRequest(agreedCompanies: agreed)
            let data = try await testAck("chat:imageUploadAuthorize", JSONEncoder().encode(request))
            return try ChatImageUploadAuthorizationAck.authorization(from: data)
        }
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }
    func requestConclaveAuthorization(answerId: String, questionMessageId: String) async throws -> ConclaveAuthorizeResponse {
        if let testConclaveAuthorization { return try await testConclaveAuthorization() }
        throw NSError(domain: "Conclave", code: -1, userInfo: [NSLocalizedDescriptionKey: "SocketIO not available on macOS"])
    }
    func relayConclaveAnswer(_ packet: ConclaveAssistantRelayPacket) { testRelayedAnswers.append(packet) }
    func postConclaveAnswer(_ packet: ConclaveAssistantRelayPacket) async throws -> Bool {
        testPostedAnswers.append(packet)
        return try await testAnswerIsPosted()
    }
    func sendReaction(emoji: String?, kind: String?, value: String?, label: String?) async throws { }
    func setHandRaised(_ raised: Bool) async throws { try await testCallGate?("setHandRaised(\(raised))") }
    func updateDisplayName(_ name: String) async throws { }

    func lockRoom(_ locked: Bool) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(success: true, error: nil, changed: nil, locked: locked, noGuests: nil, disabled: nil, enabled: nil, policies: nil)
    }
    func lockChat(_ locked: Bool) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(success: true, error: nil, changed: nil, locked: locked, noGuests: nil, disabled: nil, enabled: nil, policies: nil)
    }
    func setNoGuests(_ noGuests: Bool) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(success: true, error: nil, changed: nil, locked: nil, noGuests: noGuests, disabled: nil, enabled: nil, policies: nil)
    }
    func setDmEnabled(_ enabled: Bool) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(success: true, error: nil, changed: nil, locked: nil, noGuests: nil, disabled: nil, enabled: enabled, policies: nil)
    }
    func setTtsDisabled(_ disabled: Bool) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(success: true, error: nil, changed: nil, locked: nil, noGuests: nil, disabled: disabled, enabled: nil, policies: nil)
    }
    func setReactionsDisabled(_ disabled: Bool) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(success: true, error: nil, changed: nil, locked: nil, noGuests: nil, disabled: disabled, enabled: nil, policies: nil)
    }
    func setRoomPolicies(
        locked: Bool? = nil,
        noGuests: Bool? = nil,
        chatLocked: Bool? = nil,
        ttsDisabled: Bool? = nil,
        dmEnabled: Bool? = nil,
        reactionsDisabled: Bool? = nil
    ) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(
            success: true,
            error: nil,
            changed: nil,
            locked: locked,
            noGuests: noGuests,
            disabled: ttsDisabled ?? reactionsDisabled,
            enabled: dmEnabled,
            policies: AdminRoomPolicySnapshot(
                locked: locked,
                chatLocked: chatLocked,
                noGuests: noGuests,
                ttsDisabled: ttsDisabled,
                dmEnabled: dmEnabled,
                reactionsDisabled: reactionsDisabled,
                requiresMeetingInviteCode: nil,
                imageAttachmentsEnabled: nil,
                participantUnmuteAllowed: nil,
                participantVideoAllowed: nil,
                participantScreenShareAllowed: nil
            )
        )
    }

    func setImageAttachmentsEnabled(_ enabled: Bool) async throws -> RoomPolicyMutationResponse {
        RoomPolicyMutationResponse(success: true, error: nil, changed: nil, locked: nil, noGuests: nil, disabled: nil, enabled: enabled, policies: nil)
    }

    func setParticipantMediaPermissions(_ request: ParticipantMediaPermissionsRequest) async throws -> ParticipantMediaPermissionsResponse {
        ParticipantMediaPermissionsResponse(success: true, error: nil, unmuteAllowed: request.unmuteAllowed,
                                            videoAllowed: request.videoAllowed, screenShareAllowed: request.screenShareAllowed)
    }
    func getRoomLockStatus() async throws -> Bool { false }
    func getChatLockStatus() async throws -> Bool { false }
    func getDmEnabledStatus() async throws -> Bool { true }
    func getTtsDisabledStatus() async throws -> Bool { false }
    func getReactionsDisabledStatus() async throws -> Bool { false }
    func getMeetingConfig() async throws -> MeetingConfigSnapshot { MeetingConfigSnapshot(roomId: nil, requiresInviteCode: nil) }
    func updateMeetingConfig(inviteCode: String?) async throws -> MeetingConfigSnapshot { MeetingConfigSnapshot(roomId: nil, requiresInviteCode: inviteCode != nil) }
    func getWebinarConfig() async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: nil, publicAccess: nil, locked: nil, maxAttendees: nil, attendeeCount: nil, requiresInviteCode: nil, linkSlug: nil, feedMode: nil)
    }
    func updateWebinarEnabled(_ enabled: Bool) async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: enabled, publicAccess: nil, locked: nil, maxAttendees: nil, attendeeCount: nil, requiresInviteCode: nil, linkSlug: nil, feedMode: nil)
    }
    func updateWebinarPublicAccess(_ publicAccess: Bool) async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: nil, publicAccess: publicAccess, locked: nil, maxAttendees: nil, attendeeCount: nil, requiresInviteCode: nil, linkSlug: nil, feedMode: nil)
    }
    func updateWebinarLocked(_ locked: Bool) async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: nil, publicAccess: nil, locked: locked, maxAttendees: nil, attendeeCount: nil, requiresInviteCode: nil, linkSlug: nil, feedMode: nil)
    }
    func updateWebinarMaxAttendees(_ maxAttendees: Int) async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: nil, publicAccess: nil, locked: nil, maxAttendees: maxAttendees, attendeeCount: nil, requiresInviteCode: nil, linkSlug: nil, feedMode: nil)
    }
    func updateWebinarInviteCode(_ inviteCode: String?) async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: nil, publicAccess: nil, locked: nil, maxAttendees: nil, attendeeCount: nil, requiresInviteCode: inviteCode != nil, linkSlug: nil, feedMode: nil)
    }
    func updateWebinarLinkSlug(_ linkSlug: String?) async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: nil, publicAccess: nil, locked: nil, maxAttendees: nil, attendeeCount: nil, requiresInviteCode: nil, linkSlug: linkSlug, feedMode: nil, hasLinkSlug: true)
    }
    func generateWebinarLink() async throws -> WebinarLinkResponse {
        WebinarLinkResponse(slug: "", link: "", publicAccess: false, linkVersion: 0)
    }
    func rotateWebinarLink() async throws -> WebinarLinkResponse {
        WebinarLinkResponse(slug: "", link: "", publicAccess: false, linkVersion: 0)
    }

    func updateWebinarQaEnabled(_ enabled: Bool) async throws -> WebinarConfigSnapshot {
        WebinarConfigSnapshot(roomId: nil, enabled: nil, publicAccess: nil, locked: nil, maxAttendees: nil, attendeeCount: nil, requiresInviteCode: nil, linkSlug: nil, feedMode: nil, qaEnabled: enabled)
    }

    func promoteWebinarAttendee(userId: String) async throws { }
    func demoteWebinarParticipant(userId: String) async throws { }
    func setWebinarHandRaised(_ raised: Bool) async throws -> Bool { raised }
    func declineWebinarStage() async throws { }

    func submitWebinarQuestion(_ question: String) async throws -> String { "" }
    func upvoteWebinarQuestion(id: String) async throws -> WebinarQaUpvoteResponse {
        WebinarQaUpvoteResponse(success: true, upvotes: nil, hasUpvoted: nil)
    }
    func moderateWebinarQuestion(id: String, action: String, answerText: String?) async throws { }
    func getBrowserState() async throws -> BrowserStateNotification {
        BrowserStateNotification(active: false, url: nil, noVncUrl: nil, controllerUserId: nil, provider: nil, roomId: nil)
    }
    func getBrowserCapabilities() async throws -> BrowserCapabilitiesResponse {
        BrowserCapabilitiesResponse(available: false)
    }
    func launchBrowser(url: String) async throws -> LaunchBrowserResponse {
        LaunchBrowserResponse(success: true, noVncUrl: nil, provider: nil, error: nil)
    }
    func navigateBrowser(url: String) async throws -> LaunchBrowserResponse {
        LaunchBrowserResponse(success: true, noVncUrl: nil, provider: nil, error: nil)
    }
    func closeBrowser() async throws { }
    func sendBrowserActivity() { }
    var connectedSfuURL: String { "" }
    func watchBrowser() async throws { }
    func unwatchBrowser() { }
    func sendBrowserInput(_ inputs: String) { }
    func resizeBrowser(width: Int, height: Int) { }
    func controlBrowser(_ action: String) async throws { }
    func setBrowserAccess(_ access: SharedBrowserAccess) async throws { }
    func copyFromBrowser() async throws -> String { "" }
    func getAppsState() async throws -> AppsStateNotification {
        AppsStateNotification(activeAppId: nil, locked: false, roomId: nil)
    }
    func openApp(_ appId: String, expectedRevision: Int?, expectedRoomId: String?) async throws -> AppsOpenResponse {
        AppsOpenResponse(success: true, activeAppId: appId, error: nil)
    }
    func closeApp(expectedRevision: Int?, expectedRoomId: String?) async throws -> AppsCloseResponse {
        AppsCloseResponse(success: true, error: nil)
    }
    func setAppsLocked(_ locked: Bool) async throws -> AppsLockResponse {
        AppsLockResponse(success: true, locked: locked, error: nil)
    }
    func syncApp(appId: String, stateVector: Data) async throws -> AppsSyncResponse {
        AppsSyncResponse(syncMessage: Data(), stateVector: nil, awarenessUpdate: nil)
    }
    func sendAppYjsUpdate(appId: String, update: Data) { }
    func sendAppAwareness(appId: String, awarenessUpdate: Data, clientId: Int? = nil) { }
    func getGameCatalog() async throws -> [GameCatalogEntry] { testGameCatalog }
    func getGameState() async throws -> GameStateResponse {
        try await testCallGate?("getGameState")
        return testGameState
    }
    func startGame(gameId: String, options: [String: GameConfigValue]?, agreed: [AICompany]) async throws -> GameActionResponse {
        guard let testAck else { return GameActionResponse(success: true, gameId: gameId, error: nil) }
        let request = GameStartRequest(gameId: gameId, options: options, agreedCompanies: agreed)
        let data = try await testAck("game:start", JSONEncoder().encode(request))
        try await testCallGate?("startGame")
        try AIConsentRefusal.check(data)
        return try JSONDecoder().decode(GameActionResponse.self, from: data)
    }
    func endGame() async throws -> GameActionResponse {
        try await testCallGate?("endGame")
        return GameActionResponse(success: true, gameId: nil, error: nil)
    }
    func joinGame() async throws -> GameActionResponse {
        GameActionResponse(success: true, gameId: nil, error: nil)
    }
    func sendGameMove(gameId: String, type: String, payload: GameJSONValue?, agreed: [AICompany]) async throws -> GameMoveResponse {
        guard let testAck else { return GameMoveResponse(success: true, error: nil) }
        let request = GameMoveRequest(gameId: gameId, type: type, payload: payload, agreedCompanies: agreed)
        let data = try await testAck("game:move", JSONEncoder().encode(request))
        return try JSONDecoder().decode(GameMoveResponse.self, from: data)
    }
    func openGameVote(candidateIds: [String]? = nil) async throws -> GameActionResponse {
        GameActionResponse(success: true, gameId: nil, error: nil)
    }
    func castGameVote(gameId: String) async throws -> GameActionResponse {
        GameActionResponse(success: true, gameId: gameId, error: nil)
    }
    func cancelGameVote() async throws -> GameActionResponse {
        GameActionResponse(success: true, gameId: nil, error: nil)
    }
    func getTranscriptToken() async throws -> TranscriptTokenResponse {
        testTranscriptToken ?? TranscriptTokenResponse(
            roomId: "",
            workerUrl: "",
            token: "",
            expiresAt: 0,
            capabilities: TranscriptTokenCapabilities(start: false, takeover: false, stop: false, ask: false, relayAudio: false)
        )
    }
    func getRoomAIState() async throws -> RoomAIState {
        if let testRoomAI { return try await testRoomAI() }
        return RoomAIState(assistantModel: nil, features: nil)
    }

    func configureRoomAI(_ request: RoomAIConfigureRequest) async throws -> RoomAIConfigureResponse {
        guard let testConfigureRoomAI else { return RoomAIConfigureResponse.unanswered }
        return try await testConfigureRoomAI(request)
    }
    func loadAIModels(_ request: RoomAICatalogsRequest) async throws -> RoomAICatalogsResponse {
        RoomAICatalogsResponse(catalogs: testAICatalogs, error: nil)
    }
    func submitReport(_ request: ReportSubmitRequest) async throws -> ReportSubmitResponse {
        testReports.append(request)
        return testReportAnswer
    }
    func getTranscriptSfuRelayStatus() async throws -> TranscriptSfuRelayStatusResponse {
        TranscriptSfuRelayStatusResponse(mode: "sfu", status: "unsupported", available: false, reason: nil, updatedAt: 0)
    }
    func startTranscriptSfuRelay(relayStartToken: String) async throws -> TranscriptSfuRelayStartResponse {
        testRelayTokens.append(relayStartToken)
        return TranscriptSfuRelayStartResponse(mode: "sfu", success: false, status: "unsupported", reason: nil, updatedAt: 0)
    }
    func stopTranscriptSfuRelay() async throws -> TranscriptSfuRelayStopResponse {
        TranscriptSfuRelayStopResponse(success: true)
    }
    func admitUser(userId: String) async throws { }
    func rejectUser(userId: String) async throws { }
    func admitAllPending() async throws { }
    func rejectAllPending() async throws { }
    func kickUser(userId: String) async throws { }
    func closeRemoteProducer(producerId: String) async throws -> CloseRemoteProducerResponse {
        CloseRemoteProducerResponse(success: true, error: nil, userId: nil, kind: nil, type: nil)
    }
    func muteUser(userId: String) async throws -> AdminMediaActionResponse {
        AdminMediaActionResponse(success: true, error: nil, userId: userId, affectedProducers: nil, producers: nil, closed: nil, producerId: nil)
    }
    func muteUserAudio(userId: String) async throws -> AdminMediaActionResponse {
        AdminMediaActionResponse(success: true, error: nil, userId: userId, affectedProducers: nil, producers: nil, closed: nil, producerId: nil)
    }
    func muteAll() async throws -> AdminBulkMediaActionResponse {
        AdminBulkMediaActionResponse(success: true, error: nil, count: nil, affectedProducers: nil, users: nil)
    }
    func closeUserVideo(userId: String) async throws -> AdminMediaActionResponse {
        AdminMediaActionResponse(success: true, error: nil, userId: userId, affectedProducers: nil, producers: nil, closed: nil, producerId: nil)
    }
    func closeUserMedia(userId: String, kinds: [String]? = nil, types: [String]? = nil, reason: String? = nil) async throws -> AdminMediaActionResponse {
        AdminMediaActionResponse(success: true, error: nil, userId: userId, affectedProducers: nil, producers: nil, closed: nil, producerId: nil)
    }
    func stopUserScreenShare(userId: String) async throws -> AdminMediaActionResponse {
        AdminMediaActionResponse(success: true, error: nil, userId: userId, affectedProducers: nil, producers: nil, closed: nil, producerId: nil)
    }
    func closeAllVideo() async throws -> AdminBulkMediaActionResponse {
        AdminBulkMediaActionResponse(success: true, error: nil, count: nil, affectedProducers: nil, users: nil)
    }
    func stopAllScreenShares() async throws -> AdminBulkMediaActionResponse {
        AdminBulkMediaActionResponse(success: true, error: nil, count: nil, affectedProducers: nil, users: nil)
    }
    func clearRaisedHands() async throws { }
    func getAdminRoomState() async throws -> AdminRoomSnapshot {
        AdminRoomSnapshot(
            id: nil,
            hostUserId: nil,
            adminUserIds: nil,
            screenShareProducerId: nil,
            quality: nil,
            policies: nil,
            access: nil,
            appsState: nil,
            participants: nil,
            pendingUsers: nil
        )
    }
    func getAdminRoomsDetailed() async throws -> [AdminRoomSnapshot] { [] }
    func getAdminParticipants() async throws -> [AdminRoomParticipantSnapshot] { [] }
    func getAdminPendingUsers() async throws -> [PendingUserSnapshot] { [] }
    func getAccessLists() async throws -> AdminAccessListSnapshot {
        Self.accessLists()
    }
    func allowUsers(_ userKeys: [String], allowWhenLocked: Bool = true) async throws -> AdminAccessMutationResponse {
        Self.accessMutation(Self.accessLists(allowed: userKeys, lockedAllowed: allowWhenLocked ? userKeys : []), allowed: userKeys)
    }
    func blockUsers(_ userKeys: [String], kickPresent: Bool = true, reason: String? = nil) async throws -> AdminAccessMutationResponse {
        Self.accessMutation(Self.accessLists(blocked: userKeys), blocked: userKeys)
    }
    func unblockUsers(_ userKeys: [String]) async throws -> AdminAccessMutationResponse {
        Self.accessMutation(Self.accessLists())
    }
    func revokeAllowedUsers(_ userKeys: [String], revokeLocked: Bool = true) async throws -> AdminAccessMutationResponse {
        Self.accessMutation(Self.accessLists())
    }
    private static func accessLists(allowed: [String] = [], lockedAllowed: [String] = [], blocked: [String] = []) -> AdminAccessListSnapshot {
        AdminAccessListSnapshot(allowedUserKeys: allowed, lockedAllowedUserKeys: lockedAllowed, blockedUserKeys: blocked, names: nil)
    }
    private static func accessMutation(_ access: AdminAccessListSnapshot, allowed: [String]? = nil, blocked: [String]? = nil) -> AdminAccessMutationResponse {
        AdminAccessMutationResponse(success: true, error: nil, access: access, allowed: allowed, admitted: nil, blocked: blocked,
                                    unblocked: nil, revoked: nil, rejectedPending: nil, kickedUserIds: nil)
    }
    func broadcastAdminNotice(message: String, level: AdminNoticeLevel) async throws -> AdminNoticeResponse {
        AdminNoticeResponse(success: true, error: nil)
    }
    func endRoom(message: String? = nil, delayMs: Int? = nil) async throws -> AdminEndRoomResponse {
        AdminEndRoomResponse(success: true, roomId: nil, delayMs: delayMs, error: nil)
    }
    func closeRoom(message: String? = nil, delayMs: Int? = nil) async throws -> AdminEndRoomResponse {
        AdminEndRoomResponse(success: true, roomId: nil, delayMs: delayMs, error: nil)
    }
    func endRoomNow(message: String?) async throws -> AdminEndRoomResponse {
        try await endRoom(message: message, delayMs: 0)
    }
    func promoteHost(userId: String) async throws -> PromoteHostResponse {
        PromoteHostResponse(
            success: true,
            hostUserId: nil,
            hostUserIds: [userId],
            promotedUserId: userId,
            promotedUserKey: nil,
            error: nil
        )
    }
    private(set) var demotedUserIds: [String] = []

    func demoteHost(userId: String) async throws -> DemoteHostResponse {
        demotedUserIds.append(userId)
        return DemoteHostResponse(success: true, error: nil)
    }
    func transferHost(userId: String) async throws -> TransferHostResponse {
        TransferHostResponse(
            success: true,
            hostUserId: userId,
            hostUserIds: [userId],
            transferredTo: userId,
            error: nil
        )
    }
    func redirectUser(userId: String, newRoomId: String) async throws -> RedirectUserResponse {
        RedirectUserResponse(success: true, error: nil)
    }
}
#endif
