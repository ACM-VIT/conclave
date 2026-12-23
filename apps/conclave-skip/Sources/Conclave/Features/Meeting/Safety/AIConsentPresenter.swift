import Foundation
import Observation

@MainActor
@Observable
final class AIConsentPresenter {
    private(set) var prompt: AIConsentPrompt? = nil

    @ObservationIgnored private(set) var room: RoomAIState? = nil
    @ObservationIgnored private(set) var agreedLiveNotes: [String] = []
    @ObservationIgnored private let store: AIConsentStore
    @ObservationIgnored private var pending: (() -> Void)? = nil
    @ObservationIgnored private var nextId = 0

    init(defaults: UserDefaults) {
        store = AIConsentStore(defaults: defaults)
    }

    @discardableResult
    func applyRoom(_ next: RoomAIState?) -> Bool {
        guard room != next else { return false }
        room = next
        return true
    }

    func allowsLiveNotes(options: TranscriptStartOptions, proceed next: @escaping () -> Void) -> Bool {
        let providers = AIProviderPolicy.startingLiveNotes(room: room, options: options)
        guard allows(AIConsentKind.liveNotes, providers: providers, host: AIConsentHost.transcript, proceed: next) else { return false }
        agreedLiveNotes = providers
        return true
    }

    func allowsAssistant(host: AIConsentHost, proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.assistant, providers: AIProviderPolicy.assistant(room: room), host: host, proceed: next)
    }

    func allowsTranscriptQuestion(qaModel: String, proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.assistant, providers: AIProviderPolicy.questions(room: room, qaModel: qaModel),
               host: AIConsentHost.transcript, proceed: next)
    }

    func prompt(on host: AIConsentHost) -> AIConsentPrompt? {
        guard let prompt, prompt.host == host else { return nil }
        return prompt
    }

    func accept(id: Int) {
        guard let current = prompt, current.id == id else { return }
        store.accept(current.kind, providers: current.providers)
        let next = pending
        close()
        next?()
    }

    func cancel(id: Int) {
        guard let current = prompt, current.id == id else { return }
        close()
    }

    func hostDidClose(_ host: AIConsentHost) {
        if prompt?.host == host { close() }
    }

    func reset() {
        close()
        room = nil
        agreedLiveNotes = []
    }

    private func allows(_ kind: AIConsentKind, providers: [String], host: AIConsentHost, proceed next: @escaping () -> Void) -> Bool {
        if store.hasAccepted(kind, providers: providers) { return true }
        nextId += 1
        pending = next
        prompt = AIConsentPrompt(id: nextId, kind: kind, host: host, providers: providers)
        return false
    }

    private func close() {
        pending = nil
        prompt = nil
    }
}
