import Foundation

enum RejoinContextDecision: String, CaseIterable, Equatable {

    case capture

    case clear

    case keep
}

enum RejoinContextPolicy {

    static func decision(kind: MeetingTerminalOutcomeKind, entryOrigin: MeetingEntryOrigin,
                         hasBeenAdmittedThisSession: Bool) -> RejoinContextDecision {
        switch kind {
        case .left:
            return hasBeenAdmittedThisSession ? .capture : .keep
        case .connectionLost, .serverDisconnected:
            return .capture
        case .joinFailed:
            return entryOrigin == .recovery ? .capture : .keep
        case .moved, .removed, .denied, .endedByHost, .endedByYou, .roomClosed:
            return .clear
        }
    }

    static func matches(rejoinRoomId: String, roomId: String) -> Bool {
        let context = rejoinRoomId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let target = roomId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return !context.isEmpty && context == target
    }
}
