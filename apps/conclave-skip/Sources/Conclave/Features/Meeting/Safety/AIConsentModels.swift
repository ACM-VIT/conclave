import Foundation

struct RoomAIFeature: Codable, Equatable {
    let model: String?
    let enabled: Bool?

    var isEnabled: Bool { enabled ?? true }
}

struct RoomAIFeatures: Codable, Equatable {
    let assistant: RoomAIFeature?
    let minutes: RoomAIFeature?
    let questions: RoomAIFeature?
    let transcription: RoomAIFeature?
}

struct RoomAIKey: Codable, Equatable {
    let source: String?
}

struct RoomAIState: Codable, Equatable {
    static let settingsEvent = "ai:settings"
    static let changedEvent = "ai:changed"

    let assistantModel: String?
    let features: RoomAIFeatures?
    var openai: RoomAIKey? = nil
    var sarvam: RoomAIKey? = nil

    func hasKey(_ provider: TranscriptProvider) -> Bool {
        let key = provider == TranscriptProvider.sarvam ? sarvam : openai
        return key?.source != nil
    }
}

struct RoomAISettingsResponse: Codable, Equatable {
    let state: RoomAIState
}

enum AICompany: String, Codable, CaseIterable {
    case sarvam, openai, anthropic, cloudflare, typesafe, elevenlabs

    var label: String {
        switch self {
        case .sarvam: return AIProviderPolicy.sarvam
        case .openai: return AIProviderPolicy.openAI
        case .anthropic: return AIProviderPolicy.anthropic
        case .cloudflare: return AIProviderPolicy.cloudflare
        case .typesafe: return AIProviderPolicy.typeSafe
        case .elevenlabs: return AIProviderPolicy.elevenLabs
        }
    }
}

enum AIProviderPolicy {
    static let openAI = "OpenAI"
    static let sarvam = "Sarvam"
    static let anthropic = "Anthropic"
    static let cloudflare = "Cloudflare"
    static let typeSafe = "TypeSafe"
    static let elevenLabs = "ElevenLabs"

    static func transcriptionProvider(model: String) -> String {
        TranscriptConfiguration.provider(for: model).label
    }

    static func responseProvider(model: String) -> String {
        model.hasPrefix("claude-") ? anthropic : openAI
    }

    static func assistant(room: RoomAIState) -> [String] {
        [responseProvider(model: room.features?.assistant?.model ?? room.assistantModel ?? "")]
    }

    static func questions(room: RoomAIState, qaModel: String) -> [String] {
        [responseProvider(model: room.features?.questions?.model ?? qaModel)]
    }

    static func minutes(room: RoomAIState, qaModel: String) -> [String] {
        let features = room.features
        guard features?.minutes != nil || features?.questions != nil else { return questions(room: room, qaModel: qaModel) }
        return [responseProvider(model: features?.minutes?.model ?? room.assistantModel ?? "")]
    }

    static func startingLiveNotes(room: RoomAIState, options: TranscriptStartOptions) -> [String] {
        liveNotes(room: room, transcriptModel: room.features?.transcription?.model ?? options.transcriptModel, qaModel: options.qaModel)
    }

    static func liveNotes(room: RoomAIState, transcriptModel: String, qaModel: String) -> [String] {
        var result = [transcriptionProvider(model: transcriptModel)]
        append(notesText(room: room, qaModel: qaModel), to: &result)
        return result
    }

    static func notesText(room: RoomAIState, qaModel: String) -> [String] {
        var result: [String] = []
        if room.features?.minutes?.isEnabled ?? true { append(minutes(room: room, qaModel: qaModel), to: &result) }
        if room.features?.questions?.isEnabled ?? true { append(questions(room: room, qaModel: qaModel), to: &result) }
        return result
    }

    private static func append(_ providers: [String], to list: inout [String]) {
        for provider in providers where !list.contains(provider) { list.append(provider) }
    }

    static func encoded(_ providers: [String]) -> String {
        providers.joined(separator: ",")
    }

    static func decoded(_ value: String) -> [String] {
        value.isEmpty ? [] : value.components(separatedBy: ",")
    }
}

enum AIConsentKind: String, CaseIterable, Equatable {
    case liveNotes, assistant, minutes, gameQuestions, gameAnswers, chatImages
}

struct AIConsentRequired: Error {
    let companies: [AICompany]
}

struct AIConsentUnsolved: LocalizedError {
    var errorDescription: String? { AIConsentRefusal.unsolvedMessage }
}

struct AIConsentRefusal: Decodable {
    static let code = "ai_consent_required"
    static let unsolvedMessage = "Conclave AI could not check what you agreed to. Please try again."

    let code: String
    let companies: [AICompany]

    static func companies(in data: Data) -> [AICompany] {
        guard let refusal = try? JSONDecoder().decode(AIConsentRefusal.self, from: data),
              refusal.code == AIConsentRefusal.code else { return [] }
        return refusal.companies
    }

    static func check(_ data: Data) throws {
        let named = companies(in: data)
        if !named.isEmpty { throw AIConsentRequired(companies: named) }
    }

    static func canAskAgain(named: [AICompany], agreed: [AICompany]) -> Bool {
        named.contains(where: { company in !agreed.contains(company) })
    }
}

enum AIConsentHost: String, CaseIterable, Equatable {
    case chat, transcript, panel, stage
}

struct AIConsentPrompt: Equatable, Identifiable {
    let id: Int
    let kind: AIConsentKind
    let host: AIConsentHost
    let providers: [String]
}

struct AIConsentStore {
    static let playWithoutGameKey = "conclave.aiConsent.playWithout.game"
    static let playWithoutCompaniesKey = "conclave.aiConsent.playWithout.companies"
    static let toldAssistantsKey = "conclave.aiConsent.toldAssistants"
    static let toldAssistantsLimit = 20

    let defaults: UserDefaults

    static func key(_ kind: AIConsentKind, provider: String) -> String {
        "conclave.aiConsent." + kind.rawValue + "." + provider
    }

    func hasAccepted(_ kind: AIConsentKind, providers: [String]) -> Bool {
        for provider in providers {
            if defaults.bool(forKey: AIConsentStore.key(kind, provider: provider)) { continue }
            if kind == AIConsentKind.minutes, hasAccepted(AIConsentKind.liveNotes, providers: [provider]) { continue }
            return false
        }
        return true
    }

    func accept(_ kind: AIConsentKind, providers: [String]) {
        for provider in providers {
            defaults.set(true, forKey: AIConsentStore.key(kind, provider: provider))
        }
    }

    func playsWithout(_ company: AICompany, instanceId: String) -> Bool {
        playsWithout(instanceId: instanceId).contains(company.rawValue)
    }

    func playWithout(_ company: AICompany, instanceId: String) {
        let companies = playsWithout(instanceId: instanceId).filter { name in name != company.rawValue } + [company.rawValue]
        defaults.set(instanceId, forKey: AIConsentStore.playWithoutGameKey)
        defaults.set(AIProviderPolicy.encoded(companies), forKey: AIConsentStore.playWithoutCompaniesKey)
    }

    private func playsWithout(instanceId: String) -> [String] {
        guard !instanceId.isEmpty, defaults.string(forKey: AIConsentStore.playWithoutGameKey) == instanceId else { return [] }
        return AIProviderPolicy.decoded(defaults.string(forKey: AIConsentStore.playWithoutCompaniesKey) ?? "")
    }

    func toldAssistants() -> [String] {
        AIProviderPolicy.decoded(defaults.string(forKey: AIConsentStore.toldAssistantsKey) ?? "")
    }

    func tellAssistants(_ sessions: [String]) {
        let told = toldAssistants().filter { session in !sessions.contains(session) } + sessions
        defaults.set(AIProviderPolicy.encoded(Array(told.suffix(AIConsentStore.toldAssistantsLimit))),
                     forKey: AIConsentStore.toldAssistantsKey)
    }

    func forgetAll() {
        defaults.removeObject(forKey: AIConsentStore.toldAssistantsKey)
        defaults.removeObject(forKey: AIConsentStore.playWithoutGameKey)
        defaults.removeObject(forKey: AIConsentStore.playWithoutCompaniesKey)
        for kind in AIConsentKind.allCases {
            for company in AICompany.allCases {
                defaults.removeObject(forKey: AIConsentStore.key(kind, provider: company.label))
            }
        }
    }
}
