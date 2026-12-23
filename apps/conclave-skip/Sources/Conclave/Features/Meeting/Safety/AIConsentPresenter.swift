import Foundation
import Observation

@MainActor
final class AIConsentRequest {
    let kind: AIConsentKind
    let host: AIConsentHost?
    let companies: (RoomAIState) -> [String]
    let finish: (Bool) -> Void

    init(kind: AIConsentKind, host: AIConsentHost?, companies: @escaping (RoomAIState) -> [String], finish: @escaping (Bool) -> Void) {
        self.kind = kind
        self.host = host
        self.companies = companies
        self.finish = finish
    }
}

@MainActor
@Observable
final class AIConsentPresenter {
    static let settingsWaitMillis = 10_000.0

    private(set) var prompt: AIConsentPrompt? = nil {
        didSet {
            if (oldValue == nil) != (prompt == nil) { onPromptChanged?(prompt != nil) }
        }
    }

    @ObservationIgnored private(set) var room: RoomAIState? = nil
    @ObservationIgnored private(set) var knowsRoom = false
    @ObservationIgnored private(set) var agreedLiveNotes: [String] = []
    @ObservationIgnored var onPromptChanged: ((Bool) -> Void)? = nil
    @ObservationIgnored var openHost: () -> AIConsentHost = { AIConsentHost.stage }
    @ObservationIgnored var sleep: (Double) async -> Void = { millis in
        try? await Task.sleep(nanoseconds: UInt64(max(0.0, millis) * 1_000_000.0))
    }
    @ObservationIgnored private let store: AIConsentStore
    @ObservationIgnored private var asked: AIConsentRequest? = nil
    @ObservationIgnored private var waiting: [AIConsentRequest] = []
    @ObservationIgnored private var nextId = 0

    init(defaults: UserDefaults) {
        store = AIConsentStore(defaults: defaults)
    }

    @discardableResult
    func applyRoom(_ next: RoomAIState) -> Bool {
        let changed = room != next
        room = next
        knowsRoom = true
        let held = waiting
        waiting = []
        for request in held { decide(request) }
        return changed
    }

    func roomConnectionLost() {
        knowsRoom = false
    }

    func allowsLiveNotes(options: TranscriptStartOptions, host: AIConsentHost? = nil, proceed next: @escaping () -> Void) -> Bool {
        allowsNotes(host: host, companies: { room in
            AIProviderPolicy.startingLiveNotes(room: room, options: options)
        }, proceed: next)
    }

    func allowsResumedNotes(transcriptModel: String, qaModel: String, proceed next: @escaping () -> Void) -> Bool {
        allowsNotes(host: nil, companies: { room in
            AIProviderPolicy.liveNotes(room: room, transcriptModel: transcriptModel, qaModel: qaModel)
        }, proceed: next)
    }

    func allowsAudioRelay(transcriptModel: String, proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.liveNotes, host: nil, companies: { _ in
            [AIProviderPolicy.transcriptionProvider(model: transcriptModel)]
        }, proceed: next)
    }

    func allowsAssistant(host: AIConsentHost, key: String = "", proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.assistant, host: host, companies: { room in AIProviderPolicy.assistant(room: room) }, proceed: next)
    }

    func allowsTranscriptQuestion(qaModel: String, host: AIConsentHost? = nil, proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.assistant, host: host, companies: { room in
            AIProviderPolicy.questions(room: room, qaModel: qaModel)
        }, proceed: next)
    }

    func allowsMinutes(qaModel: String, proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.assistant, host: nil, companies: { room in
            AIProviderPolicy.minutes(room: room, qaModel: qaModel)
        }, proceed: next)
    }

    func confirmsAssistant() async -> Bool {
        let agreed: Bool = await withCheckedContinuation { continuation in
            decide(AIConsentRequest(kind: AIConsentKind.assistant, host: nil,
                                    companies: { room in AIProviderPolicy.assistant(room: room) },
                                    finish: { answer in continuation.resume(returning: answer) }))
        }
        return agreed
    }

    func prompt(on host: AIConsentHost) -> AIConsentPrompt? {
        guard let prompt, prompt.host == host else { return nil }
        return prompt
    }

    func accept(id: Int) {
        guard let current = prompt, current.id == id, let request = asked else { return }
        store.accept(current.kind, providers: current.providers)
        asked = nil
        prompt = nil
        decide(request)
    }

    func cancel(id: Int) {
        guard let current = prompt, current.id == id else { return }
        close()
    }

    func hostDidClose(_ host: AIConsentHost) {
        drop(waiting.filter { $0.host == host })
        if prompt?.host == host { close() }
    }

    func reset() {
        drop(waiting)
        close()
        room = nil
        knowsRoom = false
        agreedLiveNotes = []
    }

    private func allowsNotes(host: AIConsentHost?, companies: @escaping (RoomAIState) -> [String],
                             proceed next: @escaping () -> Void) -> Bool {
        guard allows(AIConsentKind.liveNotes, host: host, companies: companies, proceed: next) else { return false }
        if let room { agreedLiveNotes = companies(room) }
        return true
    }

    private func allows(_ kind: AIConsentKind, host: AIConsentHost?, companies: @escaping (RoomAIState) -> [String],
                        proceed next: @escaping () -> Void) -> Bool {
        if knowsRoom, let room, store.hasAccepted(kind, providers: companies(room)) { return true }
        decide(AIConsentRequest(kind: kind, host: host, companies: companies, finish: { agreed in
            if agreed { next() }
        }))
        return false
    }

    private func decide(_ request: AIConsentRequest) {
        guard knowsRoom, let room else {
            wait(request)
            return
        }
        let providers = request.companies(room)
        if store.hasAccepted(request.kind, providers: providers) {
            request.finish(true)
            return
        }
        close()
        nextId += 1
        asked = request
        prompt = AIConsentPrompt(id: nextId, kind: request.kind, host: request.host ?? openHost(), providers: providers)
    }

    private func wait(_ request: AIConsentRequest) {
        guard let host = request.host else {
            waiting.append(request)
            return
        }
        drop(waiting.filter { $0.host == host && $0.kind == request.kind })
        waiting.append(request)
        let delay = sleep
        Task { @MainActor [weak self] in
            await delay(AIConsentPresenter.settingsWaitMillis)
            self?.drop([request])
        }
    }

    private func drop(_ requests: [AIConsentRequest]) {
        for request in requests {
            guard waiting.contains(where: { $0 === request }) else { continue }
            waiting.removeAll { $0 === request }
            request.finish(false)
        }
    }

    private func close() {
        let request = asked
        asked = nil
        prompt = nil
        request?.finish(false)
    }
}
