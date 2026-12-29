import Foundation

enum ReportReason: String, CaseIterable, Equatable, Identifiable {
    case harassment, hate, sexual, violence, spam, other

    var id: String { rawValue }
}

enum ReportTargetKind: String, CaseIterable, Equatable {
    case participant, message
}

enum ReportHost: String, CaseIterable, Equatable {
    case people, chat, stage
}

struct ReportTarget: Equatable {
    let kind: ReportTargetKind
    let id: String
    let userId: String
    let name: String

    var isAssistantMessage: Bool { kind == ReportTargetKind.message && userId.isEmpty }

    static func participant(userId: String, name: String) -> ReportTarget {
        ReportTarget(kind: ReportTargetKind.participant, id: userId, userId: userId, name: name)
    }

    static func message(messageId: String, senderId: String, senderName: String) -> ReportTarget {
        ReportTarget(kind: ReportTargetKind.message, id: messageId, userId: senderId, name: senderName)
    }

    static func assistantMessage(messageId: String, name: String) -> ReportTarget {
        ReportTarget(kind: ReportTargetKind.message, id: messageId, userId: "", name: name)
    }
}

enum ReportPhase: String, CaseIterable, Equatable {
    case idle, editing, sending, sent, failed
}

enum ReportContact {
    static let email = "conclave@acmvit.in"
    static let mailURL = "mailto:conclave@acmvit.in"
}

enum ReportPolicy {
    static let detailsLimit = 1000
    static let maxWaitMinutes = 1_440.0

    static func clampedDetails(_ text: String) -> String {
        if ChatComposerPolicy.utf16Length(text) <= detailsLimit { return text }
        #if SKIP
        let kept = text.take(detailsLimit)
        return kept.last().isHighSurrogate() ? kept.dropLast(1) : kept
        #else
        var kept = ""
        var length = 0
        for character in text {
            let piece = String(character)
            length += ChatComposerPolicy.utf16Length(piece)
            if length > detailsLimit { break }
            kept += piece
        }
        return kept
        #endif
    }

    static func request(target: ReportTarget, reason: ReportReason, details: String) -> ReportSubmitRequest {
        let trimmed = details.trimmingCharacters(in: .whitespacesAndNewlines)
        let isMessage = target.kind == ReportTargetKind.message
        return ReportSubmitRequest(
            target: ReportSubmitTarget(kind: target.kind.rawValue, userId: isMessage ? nil : target.id,
                                       messageId: isMessage ? target.id : nil),
            reason: reason.rawValue,
            details: trimmed.isEmpty ? nil : trimmed
        )
    }
}

struct ReportSubmitTarget: Codable, Equatable {
    let kind: String
    let userId: String?
    let messageId: String?
}

struct ReportSubmitResponse: Codable, Equatable {
    static let sent = ReportSubmitResponse(ok: true)
    static let failed = ReportSubmitResponse()

    var ok: Bool? = nil
    var retryAfterMs: Double? = nil

    var isSent: Bool { ok == true }

    var waitMinutes: Int {
        guard let retryAfterMs else { return 0 }
        return Int(min(ReportPolicy.maxWaitMinutes, max(1.0, (retryAfterMs / 60_000.0).rounded(.up))))
    }
}

struct ReportSubmitRequest: Codable, Equatable {
    static let event = "report:submit"

    let target: ReportSubmitTarget
    let reason: String
    let details: String?
}
