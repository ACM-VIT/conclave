import Foundation

enum EntryFailurePolicy {
    static let askedTooOften = "You can ask again in a few minutes."

    static func issue(category: String, diagnosticCode: String, serverText: String) -> LobbyIssue {
        let kind = MeetingErrorCategory(rawValue: category) ?? MeetingErrorCategory.unknown
        if diagnosticCode.hasPrefix("media.") {
            return .failedMedia
        }
        switch kind {
        case .deviceUnavailable, .deviceInUse, .microphonePermission, .cameraPermission:
            return .failedMedia
        case .offline, .serverUnreachable, .timedOut:
            return .failedNetwork
        case .serverBusy, .serverRestarting:
            return .failedServerBusy
        default:
            break
        }
        let clean = MeetingErrorClassifier.cleanServerText(serverText)
        if clean == askedTooOften { return .askedTooOften }
        return clean.isEmpty ? LobbyIssue.failedUnknown : LobbyIssue.failedServerText
    }
}

enum EntrySlowNoticePolicy {

    static let delayMillis: Double = 2000

    static func runs(isJoining: Bool, isLobbyVisible: Bool, alreadyShown: Bool) -> Bool {
        isJoining && isLobbyVisible && !alreadyShown
    }
}

enum EntryTransitionStyle: String, CaseIterable, Equatable {

    case expand

    case crossFade
}

enum EntryTransitionPolicy {

    static let androidPremeetingFadeMillis = 120

    static let revealDurationMillis = 160

    static func style(entersCall: Bool, expandsIntoCall: Bool, hasCardFrame: Bool, prefersCrossFade: Bool) -> EntryTransitionStyle {
        guard entersCall, expandsIntoCall, hasCardFrame, !prefersCrossFade else { return .crossFade }
        return .expand
    }

    static func isUsableCardFrame(recordedRouteId: Int, lobbyRouteId: Int, width: Double, height: Double) -> Bool {
        recordedRouteId != 0 && recordedRouteId == lobbyRouteId && width > 1.0 && height > 1.0
    }
}
