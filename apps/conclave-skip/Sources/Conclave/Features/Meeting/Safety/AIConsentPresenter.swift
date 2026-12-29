import Foundation
import Observation

struct NotesMoment: Equatable {
    var startedAt = 0.0
    var status = "idle"
}

enum AIConsentAnswer: Equatable {
    case yes, no, neverAsked
}

@MainActor
final class AIConsentRequest {
    let kind: AIConsentKind
    let host: AIConsentHost?
    let key: String
    let notes: NotesMoment?
    let companies: (RoomAIState) -> [String]
    let finish: (AIConsentAnswer) -> Void
    var isTimed = false

    init(kind: AIConsentKind, host: AIConsentHost?, key: String, notes: NotesMoment?,
         companies: @escaping (RoomAIState) -> [String], finish: @escaping (AIConsentAnswer) -> Void) {
        self.kind = kind
        self.host = host
        self.key = key
        self.notes = notes
        self.companies = companies
        self.finish = finish
    }

    func isOutOfDate(_ now: NotesMoment) -> Bool {
        guard let notes else { return false }
        return notes.startedAt != now.startedAt || (kind == AIConsentKind.liveNotes && notes.status != now.status)
    }
}

@MainActor
@Observable
final class AIConsentPresenter {
    static let settingsWaitMillis = 10_000.0
    static let sessionKey = "session"
    static let minutesKey = "minutes"
    static let relayKey = "relay"
    static let recapKey = "recap"

    private(set) var prompt: AIConsentPrompt? = nil {
        didSet {
            if (oldValue == nil) != (prompt == nil) { onPromptChanged?(prompt != nil) }
        }
    }

    @ObservationIgnored private(set) var room: RoomAIState? = nil
    @ObservationIgnored private(set) var knowsRoom = false
    @ObservationIgnored private var notes = NotesMoment()
    @ObservationIgnored private var acceptedCompanies: [String] = []
    @ObservationIgnored private var acceptedNotesStartedAt = 0.0
    @ObservationIgnored var onPromptChanged: ((Bool) -> Void)? = nil
    @ObservationIgnored var onRoomChanged: (() -> Void)? = nil
    @ObservationIgnored var openHost: () -> AIConsentHost = { AIConsentHost.stage }
    @ObservationIgnored var sleep: (Double) async -> Void = { millis in
        try? await Task.sleep(nanoseconds: UInt64(max(0.0, millis) * 1_000_000.0))
    }
    @ObservationIgnored private let store: AIConsentStore
    @ObservationIgnored private var asked: AIConsentRequest? = nil
    @ObservationIgnored private var held: [AIConsentRequest] = []
    @ObservationIgnored private var nextId = 0

    init(defaults: UserDefaults) {
        store = AIConsentStore(defaults: defaults)
    }

    @discardableResult
    func applyRoom(_ next: RoomAIState) -> Bool {
        let changed = room != next
        let isNews = changed || !knowsRoom
        room = next
        knowsRoom = true
        if isNews { onRoomChanged?() }
        settle()
        return changed
    }

    func roomConnectionLost() {
        knowsRoom = false
        onRoomChanged?()
        settle()
    }

    func applyNotes(_ next: NotesMoment) {
        guard next != notes else { return }
        notes = next
        let left = held.filter { request in request.isOutOfDate(next) }
        if let asked, asked.isOutOfDate(next) { close() }
        drop(left)
        settle()
    }

    func agreedLiveNotes(startedAt: Double) -> [String] {
        acceptedNotesStartedAt == startedAt ? acceptedCompanies : []
    }

    func notesAccepted(_ companies: [String], startedAt: Double) {
        if startedAt != acceptedNotesStartedAt { acceptedCompanies = [] }
        acceptedNotesStartedAt = startedAt
        for company in companies where !acceptedCompanies.contains(company) { acceptedCompanies.append(company) }
    }

    func agreed(_ kind: AIConsentKind) -> [AICompany] {
        AICompany.allCases.filter { company in store.hasAccepted(kind, providers: [company.label]) }
    }

    func allowsLiveNotes(options: TranscriptStartOptions, host: AIConsentHost?, named: [String] = [],
                         proceed next: @escaping () -> Void) -> Bool {
        allowsNotes(host: host, named: named, companies: { room in
            AIProviderPolicy.startingLiveNotes(room: room, options: options)
        }, proceed: next)
    }

    func allowsResumedNotes(transcriptModel: String, qaModel: String, host: AIConsentHost?, named: [String] = [],
                            proceed next: @escaping () -> Void) -> Bool {
        allowsNotes(host: host, named: named, companies: { room in
            AIProviderPolicy.liveNotes(room: room, transcriptModel: transcriptModel, qaModel: qaModel)
        }, proceed: next)
    }

    func allowsAudioRelay(transcriptModel: String, proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.liveNotes, host: nil, key: AIConsentPresenter.relayKey, named: [], notes: notes, companies: { _ in
            [AIProviderPolicy.transcriptionProvider(model: transcriptModel)]
        }, proceed: next, refused: { _ in })
    }

    func allowsAssistant(host: AIConsentHost, key: String = "", proceed next: @escaping () -> Void,
                         refused: @escaping () -> Void = {}) -> Bool {
        allows(AIConsentKind.assistant, host: host, key: key, named: [], notes: nil, companies: { room in
            AIProviderPolicy.assistant(room: room)
        }, proceed: next, refused: { _ in refused() })
    }

    func allowsTranscriptQuestion(qaModel: String, host: AIConsentHost?, key: String = "", named: [String] = [],
                                  proceed next: @escaping () -> Void, refused: @escaping () -> Void = {}) -> Bool {
        allows(AIConsentKind.assistant, host: host, key: key, named: named, notes: notes, companies: { room in
            AIProviderPolicy.questions(room: room, qaModel: qaModel)
        }, proceed: next, refused: { _ in refused() })
    }

    func allowsMinutes(qaModel: String, host: AIConsentHost?, named: [String] = [], proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.minutes, host: host, key: AIConsentPresenter.minutesKey, named: named, notes: notes,
               companies: { room in
            AIProviderPolicy.minutes(room: room, qaModel: qaModel)
        }, proceed: next, refused: { _ in })
    }

    func isAssistantAgreed() -> Bool {
        guard knowsRoom, let room else { return false }
        return store.hasAccepted(AIConsentKind.assistant, providers: AIProviderPolicy.assistant(room: room))
    }

    func confirmsAssistant(named: [String]) async -> AIConsentAnswer {
        let answer: AIConsentAnswer = await withCheckedContinuation { continuation in
            let allowed = allows(AIConsentKind.assistant, host: openHost(), key: "", named: named, notes: nil, companies: { room in
                AIProviderPolicy.assistant(room: room)
            }, proceed: { continuation.resume(returning: AIConsentAnswer.yes) }, refused: { reason in
                continuation.resume(returning: reason)
            })
            if allowed { continuation.resume(returning: AIConsentAnswer.yes) }
        }
        return answer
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
        held.insert(request, at: 0)
        settle()
    }

    func cancel(id: Int) {
        guard let current = prompt, current.id == id else { return }
        let refused = held.filter { request in isAnswered(request, by: current) }
        close()
        drop(refused, as: AIConsentAnswer.no)
        settle()
    }

    func hostDidClose(_ host: AIConsentHost) {
        let left = held.filter { request in request.host == host }
        if prompt?.host == host { close() }
        drop(left)
        settle()
    }

    func reset() {
        room = nil
        knowsRoom = false
        close()
        drop(held)
        acceptedCompanies = []
        acceptedNotesStartedAt = 0.0
        notes = NotesMoment()
    }

    private func allowsNotes(host: AIConsentHost?, named: [String], companies: @escaping (RoomAIState) -> [String],
                             proceed next: @escaping () -> Void) -> Bool {
        allows(AIConsentKind.liveNotes, host: host, key: AIConsentPresenter.sessionKey, named: named, notes: notes,
               companies: companies, proceed: next, refused: { _ in })
    }

    private func allows(_ kind: AIConsentKind, host: AIConsentHost?, key: String, named: [String], notes: NotesMoment?,
                        companies: @escaping (RoomAIState) -> [String], proceed next: @escaping () -> Void,
                        refused: @escaping (AIConsentAnswer) -> Void) -> Bool {
        let answers = store
        let request = AIConsentRequest(kind: kind, host: host, key: key, notes: notes, companies: { room in
            answers.hasAccepted(kind, providers: named) ? companies(room) : named
        }, finish: { answer in
            if answer == AIConsentAnswer.yes { next() } else { refused(answer) }
        })
        if knowsRoom, let room, isAccepted(request, room: room) { return true }
        if !key.isEmpty { replace(key: key) }
        held.append(request)
        settle()
        return false
    }

    private func isAccepted(_ request: AIConsentRequest, room: RoomAIState) -> Bool {
        store.hasAccepted(request.kind, providers: request.companies(room))
    }

    private func isAnswered(_ request: AIConsentRequest, by declined: AIConsentPrompt) -> Bool {
        guard knowsRoom, let room, request.kind == declined.kind else { return false }
        for company in request.companies(room) {
            if !declined.providers.contains(company) && !store.hasAccepted(request.kind, providers: [company]) { return false }
        }
        return true
    }

    private func settle() {
        while knowsRoom {
            guard let room, let request = held.first(where: { item in prompt == nil || isAccepted(item, room: room) }) else { return }
            held.removeAll { item in item === request }
            if isAccepted(request, room: room) {
                request.finish(AIConsentAnswer.yes)
            } else {
                nextId += 1
                asked = request
                prompt = AIConsentPrompt(id: nextId, kind: request.kind, host: request.host ?? openHost(),
                                         providers: request.companies(room))
            }
        }
        for request in held where request.host != nil && !request.isTimed { limitWait(request) }
    }

    private func limitWait(_ request: AIConsentRequest) {
        request.isTimed = true
        let delay = sleep
        Task { @MainActor [weak self] in
            await delay(AIConsentPresenter.settingsWaitMillis)
            request.isTimed = false
            guard let self, !self.knowsRoom else { return }
            self.drop([request])
        }
    }

    private func replace(key: String) {
        let older = held.filter { request in request.key == key }
        if asked?.key == key { close() }
        drop(older)
    }

    private func drop(_ requests: [AIConsentRequest], as answer: AIConsentAnswer = AIConsentAnswer.neverAsked) {
        for request in requests {
            guard held.contains(where: { item in item === request }) else { continue }
            held.removeAll { item in item === request }
            request.finish(answer)
        }
    }

    private func close() {
        let request = asked
        asked = nil
        prompt = nil
        request?.finish(AIConsentAnswer.no)
    }
}
