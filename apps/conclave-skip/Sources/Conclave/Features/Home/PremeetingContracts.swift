import Foundation

enum PremeetingRouteKind: String, CaseIterable, Equatable {
    case lobby, webinarLanding, account, terms, privacy, support, settings

    var legalPage: LegalPage? {
        switch self {
        case .terms: return LegalPage.terms
        case .privacy: return LegalPage.privacy
        case .support: return LegalPage.support
        default: return nil
        }
    }

    static func legal(_ page: LegalPage) -> PremeetingRouteKind {
        switch page {
        case .terms: return PremeetingRouteKind.terms
        case .privacy: return PremeetingRouteKind.privacy
        case .support: return PremeetingRouteKind.support
        }
    }
}

struct PremeetingRoute: Hashable {
    let id: Int
    let kind: PremeetingRouteKind
    let roomId: String

    static let recentRouteIdBase = 100000
}

enum LobbyIntent: String, CaseIterable, Equatable {
    case join, newMeeting, rejoin, resume, promotion
}

enum LobbyMode: String, CaseIterable, Equatable {
    case editing, connecting, waiting, failed
}

enum LobbyIssue: String, CaseIterable, Equatable {
    case none, offline, nameMissing, roomNotFound, inviteCodeRequired, inviteCodeInvalid, signInRequired,
         appSuspended, failedNetwork, failedMedia, failedServerBusy, failedServerText, failedUnknown,
         updateRequired, declined, askedTooOften, meetingEnded
}

struct LobbyStatusSnapshot: Equatable {
    let routeId: Int
    let intent: LobbyIntent
    let mode: LobbyMode
    let issue: LobbyIssue
    let card: EntryCard
}

enum HomeNoticeKind: String, CaseIterable, Equatable {
    case none, invalidLink, sessionExpired, movedToAudience
}

enum RecentRole: String, CaseIterable, Equatable {
    case participant, host, attendee
}

enum RecentEnd: String, CaseIterable, Equatable {
    case left, endedByYou, endedByHost, connectionLost, moved, removed, denied, failed
}

struct RecentMeetingRow: Equatable, Identifiable {
    let id: String
    let roomId: String
    let routeId: Int
    let routeKind: PremeetingRouteKind
    let title: String
    let relativeTime: String
    let role: RecentRole
    let end: RecentEnd
}

enum HomeCardKind: String, CaseIterable, Equatable {
    case left, lostConnection, moved, endedByHost, closed, removed, updateNeeded

    var canRejoin: Bool { self == .left || self == .lostConnection || self == .moved }
    var canDismiss: Bool { self == .endedByHost || self == .closed || self == .removed }
}

struct HomeCard: Equatable {
    let kind: HomeCardKind
    let recentId: String
    let roomLabel: String

    let endedAtText: String
    let minutes: Int
    let isWebinar: Bool
}

struct HomeSnapshot: Equatable {
    let revision: Int
    let noticeKind: HomeNoticeKind
    let card: HomeCard?
    let recents: [RecentMeetingRow]
    let isSignedIn: Bool
    let accountName: String
    let accountSeed: String

    let updateRequired: Bool
    let storeURL: String

    static let empty = HomeSnapshot(revision: 0, noticeKind: .none, card: nil, recents: [],
                                    isSignedIn: false, accountName: "", accountSeed: "", updateRequired: false,
                                    storeURL: "")
}

struct RoomSwitchPrompt: Equatable {
    let id: Int

    let currentLabel: String

    let targetLabel: String
}

enum PremeetingRootKind: String, CaseIterable, Equatable {
    case premeeting, call
}

struct PremeetingRootDecision: Equatable {
    let root: PremeetingRootKind

    let lobbyMode: LobbyMode?

    let pushesLobby: Bool

    let showsReconnecting: Bool

    static let home = PremeetingRootDecision(root: .premeeting, lobbyMode: nil, pushesLobby: false, showsReconnecting: false)
    static let call = PremeetingRootDecision(root: .call, lobbyMode: nil, pushesLobby: false, showsReconnecting: false)
    static let failedEntry = PremeetingRootDecision(root: .premeeting, lobbyMode: .failed, pushesLobby: true,
                                                    showsReconnecting: false)
}

enum PremeetingRootPolicy {

    static func decide(
        phase: MeetingPhaseKind,
        hasBeenAdmittedThisSession: Bool,
        outcomeKind: MeetingTerminalOutcomeKind?,
        entryOrigin: MeetingEntryOrigin,
        lastPreCallWasWaiting: Bool
    ) -> PremeetingRootDecision {
        switch phase {
        case .entering:
            return PremeetingRootDecision(root: .premeeting, lobbyMode: .connecting, pushesLobby: true, showsReconnecting: false)
        case .waiting:
            return PremeetingRootDecision(root: .premeeting, lobbyMode: .waiting, pushesLobby: true, showsReconnecting: false)
        case .recovering:
            if hasBeenAdmittedThisSession {
                return PremeetingRootDecision.call
            }
            return PremeetingRootDecision(root: .premeeting, lobbyMode: lastPreCallWasWaiting ? LobbyMode.waiting : LobbyMode.connecting,
                                          pushesLobby: true, showsReconnecting: true)
        case .inCall:
            return PremeetingRootDecision.call
        case .leaving:

            return hasBeenAdmittedThisSession ? PremeetingRootDecision.call : PremeetingRootDecision.home
        case .home, .outcome:
            guard let kind = outcomeKind, stopsAtTheLobby(kind, hasBeenAdmittedThisSession: hasBeenAdmittedThisSession,
                                                          entryOrigin: entryOrigin) else { return PremeetingRootDecision.home }
            return PremeetingRootDecision.failedEntry
        }
    }

    private static func stopsAtTheLobby(_ kind: MeetingTerminalOutcomeKind, hasBeenAdmittedThisSession: Bool,
                                        entryOrigin: MeetingEntryOrigin) -> Bool {
        switch kind {
        case .left, .endedByYou, .moved:
            return false
        case .joinFailed:
            return !hasBeenAdmittedThisSession || entryOrigin == .initial
        case .removed, .denied, .connectionLost, .serverDisconnected, .endedByHost, .roomClosed:
            return !hasBeenAdmittedThisSession
        }
    }

    static func entryIssue(_ kind: MeetingTerminalOutcomeKind, category: String, diagnosticCode: String,
                           serverText: String) -> LobbyIssue {
        switch kind {
        case .denied, .removed:
            return .declined
        case .connectionLost, .serverDisconnected:
            return .failedNetwork
        case .endedByHost, .roomClosed:
            return .meetingEnded
        case .joinFailed, .left, .endedByYou, .moved:
            return EntryFailurePolicy.issue(category: category, diagnosticCode: diagnosticCode, serverText: serverText)
        }
    }

    static func homeCard(_ kind: MeetingTerminalOutcomeKind?, hasBeenAdmittedThisSession: Bool) -> HomeCardKind? {
        guard let kind, hasBeenAdmittedThisSession else { return nil }
        switch kind {
        case .endedByHost:
            return .endedByHost
        case .roomClosed:
            return .closed
        case .removed, .denied:
            return .removed
        case .left, .endedByYou, .moved, .joinFailed, .connectionLost, .serverDisconnected:
            return nil
        }
    }

    static func rejoinCard(_ end: RecentEnd?) -> HomeCardKind {
        if end == RecentEnd.connectionLost { return HomeCardKind.lostConnection }
        return end == RecentEnd.moved ? HomeCardKind.moved : HomeCardKind.left
    }

    static func recentEnd(_ kind: MeetingTerminalOutcomeKind, entryOrigin: MeetingEntryOrigin) -> RecentEnd {
        switch kind {
        case .left:
            return .left
        case .endedByYou:
            return .endedByYou
        case .endedByHost, .roomClosed:
            return .endedByHost
        case .moved:
            return .moved
        case .removed:
            return .removed
        case .denied:
            return .denied
        case .joinFailed:
            return entryOrigin == .recovery ? RecentEnd.connectionLost : RecentEnd.failed
        case .connectionLost, .serverDisconnected:
            return .connectionLost
        }
    }
}

enum PremeetingCommand: String, CaseIterable, Equatable {

    case leave

    case dismissOutcome

    case rejoinLastMeeting

    case joinAsSpeaker

    case cancelPromotion
}

struct PremeetingInputs: Equatable {

    let callSession: Int
    let phase: MeetingPhaseKind
    let notice: MeetingNoticeKind
    let noticeText: String
    let outcomeId: Int
    let outcomeKind: MeetingTerminalOutcomeKind?
    let outcomeServerText: String
    let roomLabel: String
    let isLocalHost: Bool
    let isWebinarAttendee: Bool
    let hasBeenAdmittedThisSession: Bool
    let entryOrigin: MeetingEntryOrigin

    let currentRoomId: String
    let roomAliases: [String]
    let currentJoinMode: JoinMode

    let isSignedIn: Bool
    let accountName: String
    let accountSeed: String
    let isSigningIn: Bool

    let isNetworkOffline: Bool
    let isAppActive: Bool

    let micIntentOn: Bool
    let cameraIntentOn: Bool

    let resumeInFlight: Bool
    let resumeRoomId: String

    let updateRequired: Bool
    let storeURL: String

    let rejoinRoomId: String

    let serverRestartText: String

    let waitingFor: WaitingFor?

    let joinFailureCategory: String
    let joinFailureCode: String

    let entrySocketConnected: Bool

    static func make(
        callSession: Int = 0,
        phase: MeetingPhaseKind = .home,
        notice: MeetingNoticeKind = .none,
        noticeText: String = "",
        outcomeId: Int = 0,
        outcomeKind: MeetingTerminalOutcomeKind? = nil,
        outcomeServerText: String = "",
        roomLabel: String = "",
        isLocalHost: Bool = false,
        isWebinarAttendee: Bool = false,
        hasBeenAdmittedThisSession: Bool = false,
        entryOrigin: MeetingEntryOrigin = .initial,
        currentRoomId: String = "",
        roomAliases: [String] = [],
        currentJoinMode: JoinMode = .meeting,
        isSignedIn: Bool = false,
        accountName: String = "",
        accountSeed: String = "",
        isSigningIn: Bool = false,
        isNetworkOffline: Bool = false,
        isAppActive: Bool = true,
        micIntentOn: Bool = false,
        cameraIntentOn: Bool = false,
        resumeInFlight: Bool = false,
        resumeRoomId: String = "",
        updateRequired: Bool = false,
        storeURL: String = "",
        rejoinRoomId: String = "",
        serverRestartText: String = "",
        waitingFor: WaitingFor? = nil,
        joinFailureCategory: String = "",
        joinFailureCode: String = "",
        entrySocketConnected: Bool = false
    ) -> PremeetingInputs {
        PremeetingInputs(
            callSession: callSession,
            phase: phase,
            notice: notice,
            noticeText: noticeText,
            outcomeId: outcomeId,
            outcomeKind: outcomeKind,
            outcomeServerText: outcomeServerText,
            roomLabel: roomLabel,
            isLocalHost: isLocalHost,
            isWebinarAttendee: isWebinarAttendee,
            hasBeenAdmittedThisSession: hasBeenAdmittedThisSession,
            entryOrigin: entryOrigin,
            currentRoomId: currentRoomId,
            roomAliases: roomAliases,
            currentJoinMode: currentJoinMode,
            isSignedIn: isSignedIn,
            accountName: accountName,
            accountSeed: accountSeed,
            isSigningIn: isSigningIn,
            isNetworkOffline: isNetworkOffline,
            isAppActive: isAppActive,
            micIntentOn: micIntentOn,
            cameraIntentOn: cameraIntentOn,
            resumeInFlight: resumeInFlight,
            resumeRoomId: resumeRoomId,
            updateRequired: updateRequired,
            storeURL: storeURL,
            rejoinRoomId: rejoinRoomId,
            serverRestartText: serverRestartText,
            waitingFor: waitingFor,
            joinFailureCategory: joinFailureCategory,
            joinFailureCode: joinFailureCode,
            entrySocketConnected: entrySocketConnected
        )
    }

    func withIdentity(isSignedIn: Bool, accountName: String, accountSeed: String) -> PremeetingInputs {
        PremeetingInputs(
            callSession: callSession,
            phase: phase,
            notice: notice,
            noticeText: noticeText,
            outcomeId: outcomeId,
            outcomeKind: outcomeKind,
            outcomeServerText: outcomeServerText,
            roomLabel: roomLabel,
            isLocalHost: isLocalHost,
            isWebinarAttendee: isWebinarAttendee,
            hasBeenAdmittedThisSession: hasBeenAdmittedThisSession,
            entryOrigin: entryOrigin,
            currentRoomId: currentRoomId,
            roomAliases: roomAliases,
            currentJoinMode: currentJoinMode,
            isSignedIn: isSignedIn,
            accountName: accountName,
            accountSeed: accountSeed,
            isSigningIn: isSigningIn,
            isNetworkOffline: isNetworkOffline,
            isAppActive: isAppActive,
            micIntentOn: micIntentOn,
            cameraIntentOn: cameraIntentOn,
            resumeInFlight: resumeInFlight,
            resumeRoomId: resumeRoomId,
            updateRequired: updateRequired,
            storeURL: storeURL,
            rejoinRoomId: rejoinRoomId,
            serverRestartText: serverRestartText,
            waitingFor: waitingFor,
            joinFailureCategory: joinFailureCategory,
            joinFailureCode: joinFailureCode,
            entrySocketConnected: entrySocketConnected
        )
    }

    func withMediaIntent(micIntentOn mic: Bool, cameraIntentOn camera: Bool) -> PremeetingInputs {
        PremeetingInputs(
            callSession: callSession,
            phase: phase,
            notice: notice,
            noticeText: noticeText,
            outcomeId: outcomeId,
            outcomeKind: outcomeKind,
            outcomeServerText: outcomeServerText,
            roomLabel: roomLabel,
            isLocalHost: isLocalHost,
            isWebinarAttendee: isWebinarAttendee,
            hasBeenAdmittedThisSession: hasBeenAdmittedThisSession,
            entryOrigin: entryOrigin,
            currentRoomId: currentRoomId,
            roomAliases: roomAliases,
            currentJoinMode: currentJoinMode,
            isSignedIn: isSignedIn,
            accountName: accountName,
            accountSeed: accountSeed,
            isSigningIn: isSigningIn,
            isNetworkOffline: isNetworkOffline,
            isAppActive: isAppActive,
            micIntentOn: mic,
            cameraIntentOn: camera,
            resumeInFlight: resumeInFlight,
            resumeRoomId: resumeRoomId,
            updateRequired: updateRequired,
            storeURL: storeURL,
            rejoinRoomId: rejoinRoomId,
            serverRestartText: serverRestartText,
            waitingFor: waitingFor,
            joinFailureCategory: joinFailureCategory,
            joinFailureCode: joinFailureCode,
            entrySocketConnected: entrySocketConnected
        )
    }

    static func from(session: MeetingSessionSnapshot, base: PremeetingInputs) -> PremeetingInputs {
        PremeetingInputs(
            callSession: session.identity.callSession,
            phase: session.phase,
            notice: session.notice,
            noticeText: session.noticeText ?? "",
            outcomeId: session.outcome?.id ?? 0,
            outcomeKind: session.outcome?.kind,
            outcomeServerText: session.outcome?.serverText ?? "",
            roomLabel: session.roomLabel,
            isLocalHost: session.isLocalHost,
            isWebinarAttendee: session.isWebinarAttendee,
            hasBeenAdmittedThisSession: session.hasBeenAdmittedThisSession,
            entryOrigin: session.entryOrigin,
            currentRoomId: base.currentRoomId,
            roomAliases: base.roomAliases,
            currentJoinMode: base.currentJoinMode,
            isSignedIn: base.isSignedIn,
            accountName: base.accountName,
            accountSeed: base.accountSeed,
            isSigningIn: base.isSigningIn,
            isNetworkOffline: base.isNetworkOffline,
            isAppActive: base.isAppActive,
            micIntentOn: base.micIntentOn,
            cameraIntentOn: base.cameraIntentOn,
            resumeInFlight: base.resumeInFlight,
            resumeRoomId: base.resumeRoomId,
            updateRequired: base.updateRequired,
            storeURL: base.storeURL,
            rejoinRoomId: base.rejoinRoomId,
            serverRestartText: base.serverRestartText,
            waitingFor: base.waitingFor,
            joinFailureCategory: base.joinFailureCategory,
            joinFailureCode: base.joinFailureCode,
            entrySocketConnected: base.entrySocketConnected
        )
    }
}
