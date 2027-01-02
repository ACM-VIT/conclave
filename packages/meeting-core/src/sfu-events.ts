/**
 * SFU signaling event registry — THE single source of truth for every
 * socket.io event name in the Conclave realtime protocol.
 *
 * Web (apps/web) imports `SFU_EVENTS` directly. The native Skip app gets a
 * generated Swift mirror (`Core/Networking/SfuEvents.swift`) produced by
 * `packages/meeting-core/scripts/gen-swift-events.mjs` from THIS file — so the
 * two clients can never drift on an event name. The SFU server
 * (packages/sfu/server/socket) is the producer of these strings; keep this list
 * in lockstep with the handler registrations there.
 *
 * Keys are stable camelCase identifiers; values are the exact wire strings.
 */
export const SFU_EVENTS = {
  /** Built-in socket.io lifecycle events the client cares about. */
  system: {
    connect: "connect",
    disconnect: "disconnect",
    connectError: "connect_error",
    reconnect: "reconnect",
  },

  /** Client → server: requests, commands, and acknowledged RPCs. */
  clientToServer: {
    // Session / media plumbing
    joinRoom: "joinRoom",
    getRouterRtpCapabilities: "getRouterRtpCapabilities",
    createProducerTransport: "createProducerTransport",
    createConsumerTransport: "createConsumerTransport",
    connectProducerTransport: "connectProducerTransport",
    connectConsumerTransport: "connectConsumerTransport",
    setProducerTransportNetworkProfile: "setProducerTransportNetworkProfile",
    produce: "produce",
    consume: "consume",
    resumeConsumer: "resumeConsumer",
    setConsumerPreferences: "setConsumerPreferences",
    setConsumerPreferencesBatch: "setConsumerPreferencesBatch",
    abortConsumerHandoff: "abortConsumerHandoff",
    closeConsumer: "closeConsumer",
    closeProducer: "closeProducer",
    requestProducerKeyFrame: "requestProducerKeyFrame",
    getProducers: "getProducers",
    restartIce: "restartIce",
    getSenderPacketCounts: "getSenderPacketCounts",
    getOwnPacketCounts: "getOwnPacketCounts",
    toggleMute: "toggleMute",
    toggleCamera: "toggleCamera",
    closeRemoteProducer: "closeRemoteProducer",
    closeAllVideo: "closeAllVideo",

    // Chat / reactions / hand / identity
    sendChat: "sendChat",
    chatImageUploadAuthorize: "chat:imageUploadAuthorize",
    // Issues a short-lived token for a visible public "@Conclave" question.
    conclaveAuthorize: "conclave:authorize",
    // Relays a signed streamed "@Conclave" AI answer for the whole room.
    conclaveAnswer: "conclaveAnswer",
    sendReaction: "sendReaction",
    // Toggles the caller's emoji reaction on a specific chat message.
    chatReact: "chat:react",
    setHandRaised: "setHandRaised",
    updateDisplayName: "updateDisplayName",

    // Room queries + host controls
    getRooms: "getRooms",
    lockRoom: "lockRoom",
    lockChat: "lockChat",
    setNoGuests: "setNoGuests",
    setDmEnabled: "setDmEnabled",
    setImageAttachmentsEnabled: "setImageAttachmentsEnabled",
    setTtsDisabled: "setTtsDisabled",
    getRoomLockStatus: "getRoomLockStatus",
    getChatLockStatus: "getChatLockStatus",
    getDmEnabledStatus: "getDmEnabledStatus",
    getTtsDisabledStatus: "getTtsDisabledStatus",
    setReactionsDisabled: "setReactionsDisabled",
    getReactionsDisabledStatus: "getReactionsDisabledStatus",
    admitUser: "admitUser",
    rejectUser: "rejectUser",
    kickUser: "kickUser",
    promoteHost: "promoteHost",
    demoteHost: "demoteHost",
    redirectUser: "redirectUser",
    muteAll: "muteAll",

    // Shared browser (host)
    browserLaunch: "browser:launch",
    browserNavigate: "browser:navigate",
    browserClose: "browser:close",
    browserGetState: "browser:getState",
    browserGetCapabilities: "browser:getCapabilities",
    browserActivity: "browser:activity",
    browserWatch: "browser:watch",
    browserUnwatch: "browser:unwatch",
    browserInput: "browser:input",
    browserResize: "browser:resize",
    browserControl: "browser:control",
    browserSetAccess: "browser:setAccess",
    browserCopy: "browser:copy",

    // Apps SDK / collaborative docs
    appsOpen: "apps:open",
    appsClose: "apps:close",
    appsDiscard: "apps:discard",
    appsLock: "apps:lock",
    appsGetState: "apps:getState",
    appsYjsSync: "apps:yjs:sync",
    appsYjsUpdate: "apps:yjs:update",
    appsAwareness: "apps:awareness",

    // Server-authoritative room games
    gameList: "game:list",
    gameStart: "game:start",
    gameMove: "game:move",
    gameEnd: "game:end",
    gameGetState: "game:getState",
    gameJoin: "game:join",
    gameVoteOpen: "game:vote:open",
    gameVoteCast: "game:vote:cast",
    gameVoteCancel: "game:vote:cancel",

    // Live transcript
    transcriptGetToken: "transcript:getToken",
    transcriptSfuRelayStatus: "transcript:sfuRelayStatus",
    transcriptSfuRelayStart: "transcript:sfuRelayStart",
    transcriptSfuRelayStop: "transcript:sfuRelayStop",

    // Meeting / webinar configuration (host)
    meetingGetConfig: "meeting:getConfig",
    meetingUpdateConfig: "meeting:updateConfig",
    webinarGetConfig: "webinar:getConfig",
    webinarUpdateConfig: "webinar:updateConfig",
    webinarGenerateLink: "webinar:generateLink",
    webinarRotateLink: "webinar:rotateLink",

    // Webinar interaction (attendee Q&A, stage invites)
    webinarQaSubmit: "webinar:qa:submit",
    webinarQaUpvote: "webinar:qa:upvote",
    webinarQaModerate: "webinar:qa:moderate",
    webinarSetHandRaised: "webinar:setHandRaised",
    webinarDeclineStage: "webinar:declineStage",
    webinarPromoteAttendee: "webinar:promoteAttendee",
    webinarDemoteParticipant: "webinar:demoteParticipant",

    // Admin namespace (elevated)
    adminAdmitAllPending: "admin:admitAllPending",
    adminRejectAllPending: "admin:rejectAllPending",
    adminBroadcastNotice: "admin:broadcastNotice",
    adminClearRaisedHands: "admin:clearRaisedHands",
    adminCloseUserVideo: "admin:closeUserVideo",
    adminCloseUserMedia: "admin:closeUserMedia",
    adminGetAccessLists: "admin:getAccessLists",
    adminGetParticipants: "admin:getParticipants",
    adminGetPendingUsers: "admin:getPendingUsers",
    adminGetRoomsDetailed: "admin:getRoomsDetailed",
    adminGetRoomState: "admin:getRoomState",
    adminMuteUser: "admin:muteUser",
    adminMuteUserAudio: "admin:muteUserAudio",
    adminStopAllScreenShare: "admin:stopAllScreenShare",
    adminStopUserScreenShare: "admin:stopUserScreenShare",
    adminTransferHost: "admin:transferHost",
    adminAllowUsers: "admin:allowUsers",
    adminBlockUsers: "admin:blockUsers",
    adminUnblockUsers: "admin:unblockUsers",
    adminRevokeAllowedUsers: "admin:revokeAllowedUsers",
    adminSetPolicies: "admin:setPolicies",
    setParticipantMediaPermissions: "setParticipantMediaPermissions",
    adminCloseRoom: "admin:closeRoom",
    adminEndRoom: "admin:endRoom",
  },

  /** Server → client: notifications and broadcast state. */
  serverToClient: {
    // Join / waiting room lifecycle
    joinApproved: "joinApproved",
    joinRejected: "joinRejected",
    userRequestedJoin: "userRequestedJoin",
    userAdmitted: "userAdmitted",
    userRejected: "userRejected",
    userJoined: "userJoined",
    userLeft: "userLeft",
    pendingUsersSnapshot: "pendingUsersSnapshot",
    pendingUserLeft: "pendingUserLeft",
    waitingRoomStatus: "waitingRoomStatus",

    // Media
    newProducer: "newProducer",
    producerClosed: "producerClosed",
    participantMuted: "participantMuted",
    participantCameraOff: "participantCameraOff",
    participantConnectionState: "participantConnectionState",
    setVideoQuality: "setVideoQuality",
    consumerTelemetry: "consumerTelemetry",
    webcamReceiverCapacityProof: "webcamReceiverCapacityProof",
    webcamTopLayerDemand: "webcamTopLayerDemand",

    // Chat / reactions / hand / identity
    chatMessage: "chatMessage",
    // Streamed "@Conclave" AI answer fanned out to the room.
    conclaveMessage: "conclaveMessage",
    chatHistorySnapshot: "chatHistorySnapshot",
    reaction: "reaction",
    // Authoritative reaction set for one chat message, after any toggle.
    chatReactionChanged: "chat:reactionChanged",
    handRaised: "handRaised",
    handRaisedSnapshot: "handRaisedSnapshot",
    displayNameUpdated: "displayNameUpdated",
    displayNameSnapshot: "displayNameSnapshot",

    // Host / role
    hostAssigned: "hostAssigned",
    activeSpeakerChanged: "activeSpeakerChanged",
    hostChanged: "hostChanged",

    // Room policy state
    roomLockChanged: "roomLockChanged",
    chatLockChanged: "chatLockChanged",
    noGuestsChanged: "noGuestsChanged",
    dmStateChanged: "dmStateChanged",
    imageAttachmentsStateChanged: "imageAttachmentsStateChanged",
    ttsDisabledChanged: "ttsDisabledChanged",
    reactionsDisabledChanged: "reactionsDisabledChanged",
    participantMediaPermissionsChanged: "participantMediaPermissionsChanged",

    // Session lifecycle / disruptive
    kicked: "kicked",
    seatMoved: "seatMoved",
    roomClosed: "roomClosed",
    roomEnded: "roomEnded",
    redirect: "redirect",
    roomRecoveryPass: "roomRecoveryPass",
    serverRestarting: "serverRestarting",

    // Admin notices
    adminNotice: "adminNotice",
    adminUsersChanged: "adminUsersChanged",
    adminMediaEnforced: "admin:mediaEnforced",
    adminBulkMediaEnforced: "admin:bulkMediaEnforced",
    adminHandsCleared: "admin:handsCleared",
    adminProducerClosed: "admin:producerClosed",
    adminRoomStateChanged: "admin:roomStateChanged",

    // Shared browser
    browserState: "browser:state",
    browserClosed: "browser:closed",
    browserFrame: "browser:frame",
    browserCursorOwners: "browser:cursorOwners",
    browserCursors: "browser:cursors",

    // Apps SDK
    appsState: "apps:state",
    appsYjsUpdate: "apps:yjs:update",
    appsAwareness: "apps:awareness",

    // Server-authoritative room games
    gameState: "game:state",
    gameView: "game:view",
    gameSnapshot: "game:snapshot",
    gameEnded: "game:ended",
    gameVote: "game:vote",

    // Webinar
    webinarFeedChanged: "webinar:feedChanged",
    webinarParticipantJoined: "webinar:participantJoined",
    webinarAttendeeCountChanged: "webinar:attendeeCountChanged",
    webinarQaChanged: "webinar:qaChanged",
    webinarQaSnapshot: "webinar:qaSnapshot",
    webinarHandQueueChanged: "webinar:handQueueChanged",
    webinarPromoted: "webinar:promoted",
    webinarDemoted: "webinar:demoted",
    webinarStageInviteUsed: "webinar:stageInviteUsed",

    // Meeting / webinar config broadcasts
    meetingConfigChanged: "meeting:configChanged",
    webinarConfigChanged: "webinar:configChanged",
  },
} as const;

export type ClientToServerEvent =
  (typeof SFU_EVENTS.clientToServer)[keyof typeof SFU_EVENTS.clientToServer];
export type ServerToClientEvent =
  (typeof SFU_EVENTS.serverToClient)[keyof typeof SFU_EVENTS.serverToClient];
export type SfuSystemEvent =
  (typeof SFU_EVENTS.system)[keyof typeof SFU_EVENTS.system];
export type SfuEventName = ClientToServerEvent | ServerToClientEvent | SfuSystemEvent;
