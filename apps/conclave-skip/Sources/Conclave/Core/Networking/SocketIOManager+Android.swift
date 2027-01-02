// SKIP SYMBOLFILE
#if SKIP
import Foundation

@MainActor
final class SocketIOManager {
    private(set) var isConnected = false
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

    func connect(_ opening: SfuOpening) async throws { fatalError() }
    func adopt(_ link: SfuLink) throws { fatalError() }
    func disconnect() { fatalError() }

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
        fatalError()
    }

    func createProducerTransport() async throws -> TransportResponse { fatalError() }
    func createConsumerTransport() async throws -> TransportResponse { fatalError() }
    func connectProducerTransport(transportId: String, dtlsParameters: DtlsParameters) async throws { fatalError() }
    func connectConsumerTransport(transportId: String, dtlsParameters: DtlsParameters) async throws { fatalError() }
    func restartIce(transport: String, transportId: String?) async throws -> RestartIceResponse { fatalError() }

    func produce(
        transportId: String,
        kind: String,
        rtpParameters: RtpParameters,
        type: ProducerType,
        paused: Bool,
        webcamReceiverCapacityTransition: WebcamReceiverCapacityTransition? = nil
    ) async throws -> String {
        fatalError()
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
    ) async throws -> ConsumeResponse { fatalError() }
    func abortConsumerHandoffAndWait(
        requestId: String,
        producerId: String,
        predecessorConsumerId: String,
        timeoutMilliseconds: Int = 1_000
    ) async throws -> AbortConsumerHandoffResponse { fatalError() }
    func resumeConsumer(consumerId: String, requestKeyFrame: Bool = false, timeoutMilliseconds: Int? = nil) async throws { fatalError() }
    func closeConsumer(consumerId: String) { fatalError() }
    func closeConsumerAndWait(consumerId: String, timeoutMilliseconds: Int = 1_250) async throws { fatalError() }
    func setConsumerPreferences(
        consumerId: String,
        spatialLayer: Int? = nil,
        temporalLayer: Int? = nil,
        priority: Int? = nil,
        paused: Bool? = nil,
        requestKeyFrame: Bool = false
    ) async throws { fatalError() }
    func getProducers() async throws -> GetProducersResponse { fatalError() }
    func getRooms() async throws -> [RoomInfo] { fatalError() }

    func toggleMute(producerId: String, paused: Bool) async throws { fatalError() }
    func toggleCamera(producerId: String, paused: Bool) async throws { fatalError() }
    func closeProducer(producerId: String) async throws { fatalError() }

    func sendChat(content: String, gif: ChatGifAttachment? = nil, image: ChatImageAttachment? = nil, recipient: String? = nil, replyTo: ChatReplyPreview? = nil, suppressEmbeds: Bool = false, sendId: String? = nil) async throws -> ChatMessage { fatalError() }
    func toggleChatReaction(messageId: String, emoji: String) async throws -> [ChatMessageReaction] { fatalError() }
    func authorizeChatImageUpload(agreed: [AICompany]) async throws -> ChatImageUploadAuthorization { fatalError() }
    func requestConclaveAuthorization(answerId: String, questionMessageId: String) async throws -> ConclaveAuthorizeResponse { fatalError() }
    func relayConclaveAnswer(_ packet: ConclaveAssistantRelayPacket) { fatalError() }
    func postConclaveAnswer(_ packet: ConclaveAssistantRelayPacket) async throws -> Bool { fatalError() }
    func sendReaction(emoji: String?, kind: String?, value: String?, label: String?) async throws { fatalError() }
    func setHandRaised(_ raised: Bool) async throws { fatalError() }
    func updateDisplayName(_ name: String) async throws { fatalError() }

    func lockRoom(_ locked: Bool) async throws -> RoomPolicyMutationResponse { fatalError() }
    func lockChat(_ locked: Bool) async throws -> RoomPolicyMutationResponse { fatalError() }
    func setNoGuests(_ noGuests: Bool) async throws -> RoomPolicyMutationResponse { fatalError() }
    func setDmEnabled(_ enabled: Bool) async throws -> RoomPolicyMutationResponse { fatalError() }
    func setTtsDisabled(_ disabled: Bool) async throws -> RoomPolicyMutationResponse { fatalError() }
    func setReactionsDisabled(_ disabled: Bool) async throws -> RoomPolicyMutationResponse { fatalError() }

    func setImageAttachmentsEnabled(_ enabled: Bool) async throws -> RoomPolicyMutationResponse { fatalError() }

    func setParticipantMediaPermissions(_ request: ParticipantMediaPermissionsRequest) async throws -> ParticipantMediaPermissionsResponse { fatalError() }
    func setRoomPolicies(
        locked: Bool? = nil,
        noGuests: Bool? = nil,
        chatLocked: Bool? = nil,
        ttsDisabled: Bool? = nil,
        dmEnabled: Bool? = nil,
        reactionsDisabled: Bool? = nil
    ) async throws -> RoomPolicyMutationResponse { fatalError() }
    func getRoomLockStatus() async throws -> Bool { fatalError() }
    func getChatLockStatus() async throws -> Bool { fatalError() }
    func getDmEnabledStatus() async throws -> Bool { fatalError() }
    func getTtsDisabledStatus() async throws -> Bool { fatalError() }
    func getReactionsDisabledStatus() async throws -> Bool { fatalError() }
    func getMeetingConfig() async throws -> MeetingConfigSnapshot { fatalError() }
    func updateMeetingConfig(inviteCode: String?) async throws -> MeetingConfigSnapshot { fatalError() }
    func getWebinarConfig() async throws -> WebinarConfigSnapshot { fatalError() }
    func updateWebinarEnabled(_ enabled: Bool) async throws -> WebinarConfigSnapshot { fatalError() }
    func updateWebinarPublicAccess(_ publicAccess: Bool) async throws -> WebinarConfigSnapshot { fatalError() }
    func updateWebinarLocked(_ locked: Bool) async throws -> WebinarConfigSnapshot { fatalError() }
    func updateWebinarMaxAttendees(_ maxAttendees: Int) async throws -> WebinarConfigSnapshot { fatalError() }
    func updateWebinarInviteCode(_ inviteCode: String?) async throws -> WebinarConfigSnapshot { fatalError() }
    func updateWebinarLinkSlug(_ linkSlug: String?) async throws -> WebinarConfigSnapshot { fatalError() }
    func generateWebinarLink() async throws -> WebinarLinkResponse { fatalError() }
    func rotateWebinarLink() async throws -> WebinarLinkResponse { fatalError() }

    func updateWebinarQaEnabled(_ enabled: Bool) async throws -> WebinarConfigSnapshot { fatalError() }

    func promoteWebinarAttendee(userId: String) async throws { fatalError() }
    func demoteWebinarParticipant(userId: String) async throws { fatalError() }
    func setWebinarHandRaised(_ raised: Bool) async throws -> Bool { fatalError() }
    func declineWebinarStage() async throws { fatalError() }

    func submitWebinarQuestion(_ question: String) async throws -> String { fatalError() }
    func upvoteWebinarQuestion(id: String) async throws -> WebinarQaUpvoteResponse { fatalError() }
    func moderateWebinarQuestion(id: String, action: String, answerText: String?) async throws { fatalError() }
    func getBrowserState() async throws -> BrowserStateNotification { fatalError() }

    func getBrowserCapabilities() async throws -> BrowserCapabilitiesResponse { fatalError() }
    func launchBrowser(url: String) async throws -> LaunchBrowserResponse { fatalError() }
    func navigateBrowser(url: String) async throws -> LaunchBrowserResponse { fatalError() }
    func closeBrowser() async throws { fatalError() }
    func sendBrowserActivity() { fatalError() }
    var connectedSfuURL: String { fatalError() }
    func watchBrowser() async throws { fatalError() }
    func unwatchBrowser() { fatalError() }
    func sendBrowserInput(_ inputs: String) { fatalError() }
    func resizeBrowser(width: Int, height: Int) { fatalError() }
    func controlBrowser(_ action: String) async throws { fatalError() }
    func setBrowserAccess(_ access: SharedBrowserAccess) async throws { fatalError() }
    func copyFromBrowser() async throws -> String { fatalError() }
    func getAppsState() async throws -> AppsStateNotification { fatalError() }
    func openApp(_ appId: String, expectedRevision: Int?, expectedRoomId: String?) async throws -> AppsOpenResponse { fatalError() }
    func closeApp(expectedRevision: Int?, expectedRoomId: String?) async throws -> AppsCloseResponse { fatalError() }
    func setAppsLocked(_ locked: Bool) async throws -> AppsLockResponse { fatalError() }
    func syncApp(appId: String, stateVector: Data) async throws -> AppsSyncResponse { fatalError() }
    func sendAppYjsUpdate(appId: String, update: Data) { fatalError() }
    func sendAppAwareness(appId: String, awarenessUpdate: Data, clientId: Int? = nil) { fatalError() }
    func getGameCatalog() async throws -> [GameCatalogEntry] { fatalError() }
    func getGameState() async throws -> GameStateResponse { fatalError() }
    func startGame(gameId: String, options: [String: GameConfigValue]?, agreed: [AICompany]) async throws -> GameActionResponse { fatalError() }
    func endGame() async throws -> GameActionResponse { fatalError() }
    func joinGame() async throws -> GameActionResponse { fatalError() }
    func sendGameMove(gameId: String, type: String, payload: GameJSONValue?, agreed: [AICompany]) async throws -> GameMoveResponse { fatalError() }
    func openGameVote(candidateIds: [String]? = nil) async throws -> GameActionResponse { fatalError() }
    func castGameVote(gameId: String) async throws -> GameActionResponse { fatalError() }
    func cancelGameVote() async throws -> GameActionResponse { fatalError() }
    func getTranscriptToken() async throws -> TranscriptTokenResponse { fatalError() }
    func getRoomAIState() async throws -> RoomAIState { fatalError() }
    func configureRoomAI(_ request: RoomAIConfigureRequest) async throws -> RoomAIConfigureResponse { fatalError() }
    func loadAIModels(_ request: RoomAICatalogsRequest) async throws -> RoomAICatalogsResponse { fatalError() }
    func submitReport(_ request: ReportSubmitRequest) async throws -> ReportSubmitResponse { fatalError() }
    func getTranscriptSfuRelayStatus() async throws -> TranscriptSfuRelayStatusResponse { fatalError() }
    func startTranscriptSfuRelay(relayStartToken: String) async throws -> TranscriptSfuRelayStartResponse { fatalError() }
    func stopTranscriptSfuRelay() async throws -> TranscriptSfuRelayStopResponse { fatalError() }
    func admitUser(userId: String) async throws { fatalError() }
    func rejectUser(userId: String) async throws { fatalError() }
    func admitAllPending() async throws { fatalError() }
    func rejectAllPending() async throws { fatalError() }
    func kickUser(userId: String) async throws { fatalError() }
    func closeRemoteProducer(producerId: String) async throws -> CloseRemoteProducerResponse { fatalError() }
    func muteUser(userId: String) async throws -> AdminMediaActionResponse { fatalError() }
    func muteUserAudio(userId: String) async throws -> AdminMediaActionResponse { fatalError() }
    func muteAll() async throws -> AdminBulkMediaActionResponse { fatalError() }
    func closeUserVideo(userId: String) async throws -> AdminMediaActionResponse { fatalError() }
    func closeUserMedia(userId: String, kinds: [String]? = nil, types: [String]? = nil, reason: String? = nil) async throws -> AdminMediaActionResponse { fatalError() }
    func stopUserScreenShare(userId: String) async throws -> AdminMediaActionResponse { fatalError() }
    func closeAllVideo() async throws -> AdminBulkMediaActionResponse { fatalError() }
    func stopAllScreenShares() async throws -> AdminBulkMediaActionResponse { fatalError() }
    func clearRaisedHands() async throws { fatalError() }
    func getAdminRoomState() async throws -> AdminRoomSnapshot { fatalError() }
    func getAdminRoomsDetailed() async throws -> [AdminRoomSnapshot] { fatalError() }
    func getAdminParticipants() async throws -> [AdminRoomParticipantSnapshot] { fatalError() }
    func getAdminPendingUsers() async throws -> [PendingUserSnapshot] { fatalError() }
    func getAccessLists() async throws -> AdminAccessListSnapshot { fatalError() }
    func allowUsers(_ userKeys: [String], allowWhenLocked: Bool = true) async throws -> AdminAccessMutationResponse { fatalError() }
    func blockUsers(_ userKeys: [String], kickPresent: Bool = true, reason: String? = nil) async throws -> AdminAccessMutationResponse { fatalError() }
    func unblockUsers(_ userKeys: [String]) async throws -> AdminAccessMutationResponse { fatalError() }
    func revokeAllowedUsers(_ userKeys: [String], revokeLocked: Bool = true) async throws -> AdminAccessMutationResponse { fatalError() }
    func broadcastAdminNotice(message: String, level: AdminNoticeLevel) async throws -> AdminNoticeResponse { fatalError() }
    func endRoom(message: String?, delayMs: Int?) async throws -> AdminEndRoomResponse { fatalError() }
    func closeRoom(message: String?, delayMs: Int?) async throws -> AdminEndRoomResponse { fatalError() }
    func endRoomNow(message: String?) async throws -> AdminEndRoomResponse { fatalError() }
    func promoteHost(userId: String) async throws -> PromoteHostResponse { fatalError() }
    func demoteHost(userId: String) async throws -> DemoteHostResponse { fatalError() }
    func transferHost(userId: String) async throws -> TransferHostResponse { fatalError() }
    func redirectUser(userId: String, newRoomId: String) async throws -> RedirectUserResponse { fatalError() }
}
#endif
