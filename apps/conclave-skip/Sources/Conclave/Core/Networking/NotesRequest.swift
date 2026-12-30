import Foundation

enum NotesRequestKind: String, Codable, CaseIterable {
    case start = "session.start"
    case takeover = "session.takeover"
    case resume = "session.resume"
    case refreshMinutes = "minutes.refresh"
    case question = "qa.ask"

    var startsNotes: Bool { self == .start || self == .takeover }

    var consent: AIConsentKind {
        switch self {
        case .start, .takeover, .resume: return AIConsentKind.liveNotes
        case .refreshMinutes: return AIConsentKind.minutes
        case .question: return AIConsentKind.assistant
        }
    }

    var denial: String {
        switch self {
        case .start, .takeover: return "You do not have permission to control this transcript."
        case .resume: return "You do not have permission to resume this transcript."
        case .refreshMinutes: return "You do not have permission to refresh meeting minutes."
        case .question: return "You do not have permission to ask about this transcript."
        }
    }
}

struct NotesMark {
    let startedAt: Double?
}

struct NotesRequest {
    let kind: NotesRequestKind
    var id = ""
    var options = TranscriptStartOptions()
    var isAutomatic = false
    var question = ""
    var named: [AICompany] = []
    var agreed: [AICompany] = []
    var refusedFor: NotesMark? = nil

    var slot: String {
        if kind.startsNotes { return NotesRequestKind.start.rawValue }
        return kind == NotesRequestKind.question ? id : kind.rawValue
    }

    var payload: [String: Any] {
        var fields: [String: Any] = ["type": kind.rawValue, "agreedCompanies": agreed.map { company in company.rawValue }]
        if kind == NotesRequestKind.question {
            fields["id"] = id
            fields["question"] = question
        }
        if let refusedFor {
            let startedAt: Any = refusedFor.startedAt ?? NSNull()
            fields["notesStartedAt"] = startedAt
        }
        guard kind.startsNotes else { return fields }
        fields["requestId"] = id
        fields["transportMode"] = "sfu"
        fields["transcriptModel"] = options.transcriptModel
        fields["qaModel"] = options.qaModel
        if let apiKey = options.apiKey { fields["apiKey"] = apiKey }
        if let assistantApiKey = options.assistantApiKey { fields["assistantApiKey"] = assistantApiKey }
        return fields
    }
}

struct NotesConsentRefusal: Decodable {
    static let type = "consent.required"

    let request: NotesRequestKind
    let requestId: String?
    let notesStartedAt: Double?
}

struct NotesConsentAccepted: Decodable {
    static let type = "consent.accepted"

    let companies: [AICompany]
    let notesStartedAt: Double
}
