import Foundation

enum RoomAIProvider: String, CaseIterable, Equatable {
    case openai, anthropic, sarvam, cloudflare, typesafe

    var label: String {
        switch self {
        case .openai: return "OpenAI"
        case .anthropic: return "Anthropic"
        case .sarvam: return "Sarvam"
        case .cloudflare: return "Cloudflare"
        case .typesafe: return "TypeSafe"
        }
    }

    var keysURL: String {
        switch self {
        case .openai: return "https://platform.openai.com/api-keys"
        case .anthropic: return "https://console.anthropic.com/settings/keys"
        case .sarvam: return "https://dashboard.sarvam.ai"
        case .cloudflare: return "https://dash.cloudflare.com/profile/api-tokens"
        case .typesafe: return "https://console.typesafe.ai"
        }
    }

    func key(in state: RoomAIState) -> RoomAIKey? {
        switch self {
        case .openai: return state.openai
        case .anthropic: return state.anthropic
        case .sarvam: return state.sarvam
        case .cloudflare: return state.cloudflare
        case .typesafe: return state.typesafe
        }
    }
}

enum RoomAIFeatureID: String, CaseIterable, Equatable {
    case assistant, minutes, questions, transcription, voice, games

    var keyProviders: [RoomAIProvider] {
        switch self {
        case .assistant, .minutes, .questions, .games: return [RoomAIProvider.openai, RoomAIProvider.anthropic]
        case .transcription: return [RoomAIProvider.openai, RoomAIProvider.sarvam]
        case .voice: return [RoomAIProvider.openai]
        }
    }

    func settings(in state: RoomAIState) -> RoomAIFeature? {
        switch self {
        case .assistant: return state.features?.assistant
        case .minutes: return state.features?.minutes
        case .questions: return state.features?.questions
        case .transcription: return state.features?.transcription
        case .voice: return state.features?.voice
        case .games: return state.features?.games
        }
    }
}

enum RoomAIUse: String, CaseIterable, Equatable {
    case assistant, notes, voice, games

    var switchFeature: RoomAIFeatureID {
        switch self {
        case .assistant: return RoomAIFeatureID.assistant
        case .notes: return RoomAIFeatureID.transcription
        case .voice: return RoomAIFeatureID.voice
        case .games: return RoomAIFeatureID.games
        }
    }

    var features: [RoomAIFeatureID] {
        switch self {
        case .assistant: return [RoomAIFeatureID.assistant]
        case .notes: return [RoomAIFeatureID.transcription, RoomAIFeatureID.minutes, RoomAIFeatureID.questions]
        case .voice: return [RoomAIFeatureID.voice]
        case .games: return [RoomAIFeatureID.games]
        }
    }

    var writingFeatures: [RoomAIFeatureID] {
        switch self {
        case .assistant: return [RoomAIFeatureID.assistant]
        case .notes: return [RoomAIFeatureID.minutes, RoomAIFeatureID.questions]
        case .voice: return []
        case .games: return [RoomAIFeatureID.games]
        }
    }
}

enum RoomAIUseStatus: String, CaseIterable, Equatable {
    case on, off, needsKey
}

enum RoomAIKeyStatus: String, CaseIterable, Equatable {
    case missing, included, mine, added
}

struct RoomAIModelChange: Equatable {
    let feature: RoomAIFeatureID
    let model: String
}

struct RoomAIModel: Equatable, Identifiable {
    let id: String
    let label: String
    let provider: RoomAIProvider
}

enum RoomAIPolicy {
    static let writingModels: [RoomAIModel] = [
        RoomAIModel(id: "gpt-6.1-sol", label: "GPT-6.1 Sol", provider: RoomAIProvider.openai),
        RoomAIModel(id: "gpt-6-luna", label: "GPT-6 Luna", provider: RoomAIProvider.openai),
        RoomAIModel(id: "gpt-6-astra", label: "GPT-6 Astra", provider: RoomAIProvider.openai),
        RoomAIModel(id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", provider: RoomAIProvider.anthropic),
        RoomAIModel(id: "claude-haiku-5-5", label: "Claude Haiku 5.5", provider: RoomAIProvider.anthropic),
        RoomAIModel(id: "claude-opus-5-5", label: "Claude Opus 5.5", provider: RoomAIProvider.anthropic),
        RoomAIModel(id: "claude-fable-5-1", label: "Claude Fable 5.1", provider: RoomAIProvider.anthropic)
    ]
    static let listeningModels: [RoomAIModel] = [
        RoomAIModel(id: "gpt-live-transcribe", label: "OpenAI", provider: RoomAIProvider.openai),
        RoomAIModel(id: "saaras:v3", label: "Sarvam", provider: RoomAIProvider.sarvam)
    ]

    static func model(_ feature: RoomAIFeatureID, in state: RoomAIState) -> String {
        if let chosen = feature.settings(in: state)?.model, !chosen.isEmpty { return chosen }
        switch feature {
        case .transcription:
            let hearsWithSarvam = !hasKey(RoomAIProvider.openai, in: state) && hasKey(RoomAIProvider.sarvam, in: state)
            return hearsWithSarvam ? "saaras:v3" : "gpt-live-transcribe"
        case .voice: return "gpt-realtime-1.5"
        case .games: return state.assistantModel ?? "gpt-6-luna"
        case .assistant, .minutes, .questions: return state.assistantModel ?? "gpt-6.1-sol"
        }
    }

    static func listeningModel(in state: RoomAIState, lastNotes: TranscriptProvider?) -> String {
        let chosen = model(RoomAIFeatureID.transcription, in: state)
        guard let lastNotes, (state.features?.transcription?.model ?? "").isEmpty else { return chosen }
        let company = lastNotes == TranscriptProvider.sarvam ? RoomAIProvider.sarvam : RoomAIProvider.openai
        return hasKey(company, in: state) ? lastNotes.transcriptModel : chosen
    }

    static func provider(_ feature: RoomAIFeatureID, in state: RoomAIState) -> RoomAIProvider {
        let id = model(feature, in: state)
        if feature == RoomAIFeatureID.transcription {
            return TranscriptConfiguration.provider(for: id) == TranscriptProvider.sarvam ? RoomAIProvider.sarvam : RoomAIProvider.openai
        }
        return id.hasPrefix("claude-") ? RoomAIProvider.anthropic : RoomAIProvider.openai
    }

    static func hasKey(_ provider: RoomAIProvider, in state: RoomAIState) -> Bool {
        provider.key(in: state)?.source != nil
    }

    static func adding(_ providers: [RoomAIProvider], to state: RoomAIState) -> RoomAIState {
        let included = RoomAIKey(source: "deployment", ownerId: nil)
        func key(_ provider: RoomAIProvider) -> RoomAIKey? {
            providers.contains(provider) && !hasKey(provider, in: state) ? included : provider.key(in: state)
        }
        return RoomAIState(assistantModel: state.assistantModel, features: state.features, openai: key(RoomAIProvider.openai),
                           anthropic: key(RoomAIProvider.anthropic), sarvam: key(RoomAIProvider.sarvam),
                           cloudflare: key(RoomAIProvider.cloudflare), typesafe: key(RoomAIProvider.typesafe))
    }

    static func isEnabled(_ feature: RoomAIFeatureID, in state: RoomAIState) -> Bool {
        feature.settings(in: state)?.isEnabled ?? true
    }

    static func missingKeyProviders(_ use: RoomAIUse, in state: RoomAIState) -> [RoomAIProvider] {
        for feature in use.features where isEnabled(feature, in: state) {
            if !hasKey(provider(feature, in: state), in: state) { return feature.keyProviders }
        }
        return []
    }

    private static func canChoose(_ provider: RoomAIProvider, in state: RoomAIState, userId: String, isHost: Bool) -> Bool {
        isHost ? hasKey(provider, in: state) : keyStatus(provider, in: state, userId: userId) == RoomAIKeyStatus.mine
    }

    static func canUseAnotherKey(_ use: RoomAIUse, in state: RoomAIState, userId: String, isHost: Bool) -> Bool {
        for feature in use.features where isEnabled(feature, in: state) {
            if hasKey(provider(feature, in: state), in: state) { continue }
            if feature.keyProviders.contains(where: { canChoose($0, in: state, userId: userId, isHost: isHost) }) { return true }
        }
        return false
    }

    private static func firstModel(_ provider: RoomAIProvider, for feature: RoomAIFeatureID, in state: RoomAIState) -> String? {
        if feature == RoomAIFeatureID.transcription { return listeningModels.first(where: { $0.provider == provider })?.id }
        if let key = provider.key(in: state), key.source == "room" { return key.model }
        return writingModels.first(where: { $0.provider == provider })?.id
    }

    static func modelsToUse(_ provider: RoomAIProvider, for use: RoomAIUse, in state: RoomAIState) -> [RoomAIModelChange] {
        var result: [RoomAIModelChange] = []
        for feature in use.features where isEnabled(feature, in: state) && feature.keyProviders.contains(provider) {
            if hasKey(RoomAIPolicy.provider(feature, in: state), in: state) { continue }
            if let model = firstModel(provider, for: feature, in: state) {
                result.append(RoomAIModelChange(feature: feature, model: model))
            }
        }
        return result
    }

    static func status(_ use: RoomAIUse, in state: RoomAIState) -> RoomAIUseStatus {
        if !isEnabled(use.switchFeature, in: state) { return RoomAIUseStatus.off }
        return missingKeyProviders(use, in: state).isEmpty ? RoomAIUseStatus.on : RoomAIUseStatus.needsKey
    }

    static func keyStatus(_ provider: RoomAIProvider, in state: RoomAIState, userId: String) -> RoomAIKeyStatus {
        guard let key = provider.key(in: state), let source = key.source else { return RoomAIKeyStatus.missing }
        if source == "deployment" { return RoomAIKeyStatus.included }
        return !userId.isEmpty && key.ownerId == userId ? RoomAIKeyStatus.mine : RoomAIKeyStatus.added
    }

    static func canChange(_ feature: RoomAIFeatureID, in state: RoomAIState, userId: String, isHost: Bool) -> Bool {
        isHost || keyStatus(provider(feature, in: state), in: state, userId: userId) == RoomAIKeyStatus.mine
    }

    static func canChooseModel(_ features: [RoomAIFeatureID], in state: RoomAIState, userId: String, isHost: Bool) -> Bool {
        if isHost { return true }
        for feature in features {
            if !feature.keyProviders.contains(where: { canChoose($0, in: state, userId: userId, isHost: false) }) { return false }
        }
        return true
    }

    static func canRemoveKey(_ provider: RoomAIProvider, in state: RoomAIState, userId: String, isHost: Bool) -> Bool {
        let status = keyStatus(provider, in: state, userId: userId)
        return status == RoomAIKeyStatus.mine || (isHost && status == RoomAIKeyStatus.added)
    }

    static func connected(in state: RoomAIState) -> String {
        var names: [String] = []
        for provider in RoomAIProvider.allCases where hasKey(provider, in: state) { names.append(provider.label) }
        return names.joined(separator: ", ")
    }

    private static func writingModels(_ catalogs: [RoomAICatalog]) -> [RoomAIModel] {
        var result: [RoomAIModel] = []
        for provider in [RoomAIProvider.openai, RoomAIProvider.anthropic] {
            let known = writingModels.filter { $0.provider == provider }
            guard let live = catalogs.first(where: { $0.provider == provider.rawValue && $0.isLive }) else {
                result.append(contentsOf: known)
                continue
            }
            let usable = known.filter { option in live.models.contains(where: { $0.id == option.id }) }
            if usable.isEmpty {
                for model in live.models { result.append(RoomAIModel(id: model.id, label: model.label, provider: provider)) }
            } else {
                result.append(contentsOf: usable)
            }
        }
        return result
    }

    static func models(_ feature: RoomAIFeatureID, in state: RoomAIState, userId: String, isHost: Bool,
                       catalogs: [RoomAICatalog] = []) -> [RoomAIModel] {
        let current = model(feature, in: state)
        var result: [RoomAIModel] = []
        for option in feature == RoomAIFeatureID.transcription ? listeningModels : writingModels(catalogs) {
            if option.id == current || canChoose(option.provider, in: state, userId: userId, isHost: isHost) { result.append(option) }
        }
        if !result.contains(where: { $0.id == current }) {
            let label = catalogs.flatMap { $0.models }.first(where: { $0.id == current })?.label ?? modelLabel(feature, in: state)
            result.insert(RoomAIModel(id: current, label: label, provider: provider(feature, in: state)), at: 0)
        }
        return result
    }

    static func workers(_ use: RoomAIUse, in state: RoomAIState) -> String {
        if use == RoomAIUse.voice { return provider(RoomAIFeatureID.voice, in: state).label }
        var names: [String] = []
        if use == RoomAIUse.notes { names.append(modelLabel(RoomAIFeatureID.transcription, in: state)) }
        if let writing = use.writingFeatures.first { names.append(modelLabel(writing, in: state)) }
        return names.joined(separator: ", ")
    }

    private static func modelLabel(_ feature: RoomAIFeatureID, in state: RoomAIState) -> String {
        let current = model(feature, in: state)
        let known = feature == RoomAIFeatureID.transcription ? listeningModels : writingModels
        return known.first(where: { $0.id == current })?.label ?? current
    }
}

enum RoomAIKeyProblem: String, CaseIterable, Equatable {
    case none, notAKey, account, otherCompany, notForThis, refused, notSaved
}

enum RoomAIKeyPolicy {
    static let limit = 512

    static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
    }

    private static let starts = ["sk-proj-", "sk-svcacct-", "sk-admin-", "sk-ant-api03-", "sk-ant-", "sk-", "sk_"]
    private static let dot = "\u{2022}"
    private static let shownEnd = 4
    private static let shortestWithEnd = 12
    private static let fewestHidden = 8

    static func shortForm(_ text: String) -> String {
        let key = trimmed(text)
        if key.count < shortestWithEnd { return String(repeating: dot, count: key.count) }
        let hidden = String(repeating: dot, count: 4) + " " + String(key.suffix(shownEnd))
        guard let start = starts.first(where: { key.hasPrefix($0) }), key.count - start.count - shownEnd >= fewestHidden else { return hidden }
        return String(start.dropLast()) + " " + hidden
    }

    static func recognize(_ text: String) -> RoomAIProvider? {
        let key = trimmed(text)
        if key.hasPrefix("sk-ant-") { return RoomAIProvider.anthropic }
        if key.hasPrefix("sk-") { return RoomAIProvider.openai }
        if key.hasPrefix("sk_") { return RoomAIProvider.sarvam }
        return nil
    }

    static func isAccountId(_ text: String) -> Bool {
        let id = trimmed(text)
        if id.count < 8 || id.count > 64 { return false }
        let allowed = "abcdefghijklmnopqrstuvwxyz0123456789"
        for character in id.lowercased() {
            if !allowed.contains(character) { return false }
        }
        return true
    }

    static func hasSpaces(_ text: String) -> Bool {
        text.contains(" ") || text.contains("\n") || text.contains("\t")
    }

    static func problem(provider: RoomAIProvider, key: String, accountId: String, choices: [RoomAIProvider]) -> RoomAIKeyProblem {
        let value = trimmed(key)
        if let found = recognize(value), found != provider {
            return choices.count > 1 ? RoomAIKeyProblem.notForThis : RoomAIKeyProblem.otherCompany
        }
        if value.isEmpty || value.count > limit || hasSpaces(value) { return RoomAIKeyProblem.notAKey }
        switch provider {
        case .openai, .anthropic:
            return recognize(value) == provider ? RoomAIKeyProblem.none : RoomAIKeyProblem.notAKey
        case .cloudflare:
            return isAccountId(accountId) ? RoomAIKeyProblem.none : RoomAIKeyProblem.account
        case .sarvam, .typesafe:
            return RoomAIKeyProblem.none
        }
    }

    static func credential(provider: RoomAIProvider, key: String, accountId: String) -> String {
        provider == RoomAIProvider.cloudflare ? trimmed(accountId) + ":" + trimmed(key) : trimmed(key)
    }
}
