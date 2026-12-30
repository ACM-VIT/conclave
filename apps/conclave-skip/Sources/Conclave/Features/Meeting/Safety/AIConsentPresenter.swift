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
    let asksAbout: [String]
    let companies: (RoomAIState) -> [String]
    let finish: (AIConsentAnswer) -> Void
    var isTimed = false

    init(kind: AIConsentKind, host: AIConsentHost?, key: String, notes: NotesMoment?, asksAbout: [String],
         companies: @escaping (RoomAIState) -> [String], finish: @escaping (AIConsentAnswer) -> Void) {
        self.kind = kind
        self.host = host
        self.key = key
        self.notes = notes
        self.asksAbout = asksAbout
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
    @ObservationIgnored var isPanelMoving: () -> Bool = { false }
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

    func ask(_ kind: AIConsentKind, companies: [AICompany], host: AIConsentHost? = nil,
             answered: @escaping (AIConsentAnswer) -> Void) {
        let labels = companies.map { company in company.label }
        let allowed = allows(kind, host: host, key: kind.rawValue, asksAbout: labels, named: [], notes: nil, companies: { _ in labels },
                             proceed: { answered(AIConsentAnswer.yes) }, refused: answered)
        if allowed { answered(AIConsentAnswer.yes) }
    }

    func whenAgreed<Answer>(_ kind: AIConsentKind, send: ([AICompany]) async throws -> Answer) async throws -> Answer? {
        let sent = agreed(kind)
        do {
            return try await send(sent)
        } catch let refusal as AIConsentRequired {
            guard AIConsentRefusal.canAskAgain(named: refusal.companies, agreed: sent) else { throw AIConsentUnsolved() }
            guard await confirms(kind, companies: refusal.companies) else { return nil }
        }
        return try await whenAgreed(kind, send: send)
    }

    private func confirms(_ kind: AIConsentKind, companies: [AICompany]) async -> Bool {
        let answer: AIConsentAnswer = await withCheckedContinuation { continuation in
            ask(kind, companies: companies, answered: { answer in continuation.resume(returning: answer) })
        }
        return answer == AIConsentAnswer.yes
    }

    func withdraw(_ kind: AIConsentKind) {
        replace(key: kind.rawValue)
        settle()
    }

    func answersCompanies(instanceId: String) -> [AICompany] {
        agreed(AIConsentKind.gameAnswers).filter { company in !store.playsWithout(company, instanceId: instanceId) }
    }

    func playsWithout(_ company: AICompany, instanceId: String) -> Bool {
        store.playsWithout(company, instanceId: instanceId)
    }

    func playWithout(_ company: AICompany, instanceId: String) {
        store.playWithout(company, instanceId: instanceId)
    }

    func untoldAssistants(_ sessions: [String]) -> [String] {
        let told = store.toldAssistants()
        return sessions.filter { session in !told.contains(session) }
    }

    func tellAssistants(_ sessions: [String]) {
        store.tellAssistants(sessions)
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
        close(as: AIConsentAnswer.no)
        drop(refused, as: AIConsentAnswer.no)
        settle()
    }

    func panelsChanged() {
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

    private func allows(_ kind: AIConsentKind, host: AIConsentHost?, key: String, asksAbout: [String] = [], named: [String],
                        notes: NotesMoment?,
                        companies: @escaping (RoomAIState) -> [String], proceed next: @escaping () -> Void,
                        refused: @escaping (AIConsentAnswer) -> Void) -> Bool {
        let answers = store
        let request = AIConsentRequest(kind: kind, host: host, key: key, notes: notes, asksAbout: asksAbout, companies: { room in
            answers.hasAccepted(kind, providers: named) ? companies(room) : named
        }, finish: { answer in
            if answer == AIConsentAnswer.yes { next() } else { refused(answer) }
        })
        if isAccepted(request) { return true }
        if !key.isEmpty { replace(key: key) }
        held.append(request)
        settle()
        return false
    }

    private func askedCompanies(_ request: AIConsentRequest) -> [String]? {
        if !request.asksAbout.isEmpty { return request.asksAbout }
        guard knowsRoom, let room else { return nil }
        return request.companies(room)
    }

    private func isAccepted(_ request: AIConsentRequest) -> Bool {
        guard let companies = askedCompanies(request) else { return false }
        return store.hasAccepted(request.kind, providers: companies)
    }

    private func isAnswered(_ request: AIConsentRequest, by declined: AIConsentPrompt) -> Bool {
        guard request.kind == declined.kind, let companies = askedCompanies(request) else { return false }
        for company in companies {
            if !declined.providers.contains(company) && !store.hasAccepted(request.kind, providers: [company]) { return false }
        }
        return true
    }

    private func settle() {
        while let request = held.first(where: { item in canOpen(item) || isAccepted(item) }) {
            held.removeAll { item in item === request }
            if isAccepted(request) {
                request.finish(AIConsentAnswer.yes)
            } else {
                nextId += 1
                asked = request
                prompt = AIConsentPrompt(id: nextId, kind: request.kind, host: hostNow(request),
                                         providers: askedCompanies(request) ?? [])
            }
        }
        guard !knowsRoom else { return }
        for request in held where request.host != nil && request.asksAbout.isEmpty && !request.isTimed { limitWait(request) }
    }

    private func canOpen(_ request: AIConsentRequest) -> Bool {
        prompt == nil && !isPanelMoving() && askedCompanies(request) != nil
    }

    private func hostNow(_ request: AIConsentRequest) -> AIConsentHost {
        guard let host = request.host, host != AIConsentHost.stage else { return openHost() }
        return host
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

    private func close(as answer: AIConsentAnswer? = nil) {
        guard let request = asked else { return }
        asked = nil
        prompt = nil
        request.finish(answer ?? (request.asksAbout.isEmpty ? AIConsentAnswer.no : AIConsentAnswer.neverAsked))
    }
}
