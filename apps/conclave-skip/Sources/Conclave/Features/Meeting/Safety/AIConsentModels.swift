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

struct RoomAIState: Codable, Equatable {
    static let settingsEvent = "ai:settings"
    static let changedEvent = "ai:changed"

    let assistantModel: String?
    let features: RoomAIFeatures?
}

struct RoomAISettingsResponse: Codable, Equatable {
    let state: RoomAIState
}

enum AIProviderPolicy {
    static let openAI = "OpenAI"
    static let sarvam = "Sarvam"
    static let anthropic = "Anthropic"

    static func transcriptionProvider(model: String) -> String {
        TranscriptConfiguration.provider(for: model).label
    }

    static func responseProvider(model: String) -> String {
        model.hasPrefix("claude-") ? anthropic : openAI
    }

    static func assistant(room: RoomAIState?) -> [String] {
        [responseProvider(model: room?.features?.assistant?.model ?? room?.assistantModel ?? "")]
    }

    static func questions(room: RoomAIState?, qaModel: String) -> [String] {
        [responseProvider(model: room?.features?.questions?.model ?? qaModel)]
    }

    static func startingLiveNotes(room: RoomAIState?, options: TranscriptStartOptions) -> [String] {
        liveNotes(room: room, transcriptModel: room?.features?.transcription?.model ?? options.transcriptModel, qaModel: options.qaModel)
    }

    static func liveNotes(room: RoomAIState?, transcriptModel: String, qaModel: String) -> [String] {
        let features = room?.features
        var result = [transcriptionProvider(model: transcriptModel)]
        let questionsModel = features?.questions?.model ?? qaModel
        let hasTextProfiles = features?.minutes != nil || features?.questions != nil
        let minutesModel = hasTextProfiles ? (features?.minutes?.model ?? room?.assistantModel ?? "") : questionsModel
        if features?.minutes?.isEnabled ?? true { append(responseProvider(model: minutesModel), to: &result) }
        if features?.questions?.isEnabled ?? true { append(responseProvider(model: questionsModel), to: &result) }
        return result
    }

    private static func append(_ provider: String, to list: inout [String]) {
        if !list.contains(provider) { list.append(provider) }
    }

    static func encoded(_ providers: [String]) -> String {
        providers.joined(separator: ",")
    }

    static func decoded(_ value: String) -> [String] {
        value.isEmpty ? [] : value.components(separatedBy: ",")
    }
}

enum AIConsentKind: String, CaseIterable, Equatable {
    case liveNotes, assistant
}

enum AIConsentHost: String, CaseIterable, Equatable {
    case chat, transcript, stage
}

struct AIConsentPrompt: Equatable, Identifiable {
    let id: Int
    let kind: AIConsentKind
    let host: AIConsentHost
    let providers: [String]
}

struct AIConsentStore {
    let defaults: UserDefaults

    static func key(_ kind: AIConsentKind, provider: String) -> String {
        "conclave.aiConsent." + kind.rawValue + "." + provider
    }

    func hasAccepted(_ kind: AIConsentKind, providers: [String]) -> Bool {
        for provider in providers {
            if !defaults.bool(forKey: AIConsentStore.key(kind, provider: provider)) { return false }
        }
        return true
    }

    func accept(_ kind: AIConsentKind, providers: [String]) {
        for provider in providers {
            defaults.set(true, forKey: AIConsentStore.key(kind, provider: provider))
        }
    }
}
