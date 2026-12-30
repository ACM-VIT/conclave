import Foundation

enum VoiceAssistantSeat {
    static let sessionPrefix = "agent-session-"

    static func session(_ userId: String) -> String? {
        let parts = userId.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "#")
        guard parts.count > 1, parts[1].hasPrefix(sessionPrefix) else { return nil }
        return parts[1]
    }

    static func isSeat(_ userId: String) -> Bool { session(userId) != nil }

    static func sessions(_ seats: [String]) -> [String] {
        var found: [String] = []
        for seat in seats {
            guard let name = session(seat), !found.contains(name) else { continue }
            found.append(name)
        }
        return found
    }
}
