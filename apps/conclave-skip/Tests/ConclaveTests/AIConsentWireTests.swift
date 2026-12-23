#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

struct AIConsentWire {
    let companies: [String]
    let agreedLists: [[String]]
    let assistantRefusal: [String: Any]
    let notesRefusals: [[String: Any]]
    let unreadableRefusals: [[String: Any]]

    static func load() throws -> AIConsentWire {
        let url = try #require(Bundle.module.url(forResource: "AIConsentWire", withExtension: "json"))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return AIConsentWire(companies: try #require(json["companies"] as? [String]),
                             agreedLists: try #require(json["agreedLists"] as? [[String]]),
                             assistantRefusal: try #require(json["assistantRefusal"] as? [String: Any]),
                             notesRefusals: try #require(json["notesRefusals"] as? [[String: Any]]),
                             unreadableRefusals: try #require(json["unreadableRefusals"] as? [[String: Any]]))
    }
}

@MainActor
struct AIConsentWireTests {
    private static let sheet = ["Anthropic", "Sarvam"]

    private func running(notes: [String] = ["OpenAI"], assistant: [String] = ["OpenAI"]) async throws -> AISendRig {
        let rig = AISendRig(notes: notes, assistant: assistant)
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        return rig
    }

    private func send(_ request: String, from rig: AISendRig) {
        switch request {
        case "session.start":
            rig.viewModel.startTranscription()
        case "session.takeover":
            rig.session("takeover_needed")
            rig.viewModel.startTranscription()
        case "session.resume":
            rig.session("paused")
            rig.viewModel.resumeTranscription()
        case "qa.ask":
            rig.viewModel.askTranscript("What did we decide?")
        default:
            rig.viewModel.refreshTranscriptMinutes()
        }
    }

    private func refuse(_ refusal: [String: Any], from rig: AISendRig) throws {
        var answer = refusal
        let sent = try #require(rig.worker.messages.last)
        if refusal["requestId"] != nil { answer["requestId"] = try #require((sent["requestId"] ?? sent["id"]) as? String) }
        rig.say(answer)
    }

    private func companies(_ message: [String: Any]?) -> Set<String>? { (message?["agreedCompanies"] as? [String]).map(Set.init) }

    private func rest(_ message: [String: Any]?) -> NSDictionary {
        var fields = message ?? [:]
        fields["agreedCompanies"] = nil
        fields["requestId"] = nil
        return fields as NSDictionary
    }

    @Test func everyRequestToAnAICompanyCarriesWhatThePersonAgreedTo() async throws {
        try await AssistantWire.install()
        let wire = try AIConsentWire.load()
        let rig = try await running(notes: ["Sarvam", "OpenAI"], assistant: ["OpenAI", "Anthropic"])
        for refusal in wire.notesRefusals {
            let request = try #require(refusal["request"] as? String)
            send(request, from: rig)
            let sent = try #require(rig.worker.messages.last)
            #expect(sent["type"] as? String == request)
            #expect(companies(sent) == (request == "qa.ask" ? ["openai", "anthropic"] : ["sarvam", "openai"]), "\(request)")
            #expect(wire.agreedLists.last.map(Set.init)?.isSuperset(of: companies(sent) ?? ["none"]) == true)
            #expect((sent["requestId"] != nil) == request.hasSuffix("start") || request.hasSuffix("takeover"))
        }
        let question = "carries-" + UUID().uuidString
        #expect(rig.viewModel.chat.send(text: "@Conclave " + question) == .dispatched)
        #expect(await settle { AssistantWire.bodies(with: question).count == 1 })
        let body = try JSONSerialization.jsonObject(with: Data(AssistantWire.bodies(with: question)[0].utf8)) as? [String: Any]
        #expect(companies(body) == ["openai", "anthropic"])
    }

    @Test func aRefusedNotesRequestAsksAboutTheServersCompaniesAndGoesOutOnceMore() async throws {
        for refusal in try AIConsentWire.load().notesRefusals {
            let request = try #require(refusal["request"] as? String)
            let rig = try await running()
            send(request, from: rig)
            #expect(rig.worker.sent == [request])
            try refuse(refusal, from: rig)
            #expect(rig.consent.prompt?.providers == Self.sheet, "\(request)")
            #expect(rig.consent.prompt?.kind == (request == "qa.ask" ? .assistant : request == "minutes.refresh" ? .minutes : .liveNotes))
            #expect(rig.worker.sent == [request], "nothing goes out before the answer")
            try rig.answer(true)
            #expect(rig.worker.sent == [request, request] && rig.consent.prompt == nil, "\(request)")
            let first = rig.worker.messages.first
            let second = rig.worker.messages.last
            #expect(rest(first) == rest(second), "the same request, not a new one")
            #expect(companies(second) == ["sarvam", "openai", "anthropic"], "\(request)")
        }
    }

    @Test func aNoToTheServersCompaniesSendsNothingMore() async throws {
        for refusal in try AIConsentWire.load().notesRefusals {
            let request = try #require(refusal["request"] as? String)
            let rig = try await running()
            send(request, from: rig)
            let before = rig.viewModel.transcriptState.serverSessionStatus
            try refuse(refusal, from: rig)
            try rig.answer(false)
            #expect(rig.worker.sent == [request], "\(request)")
            #expect(rig.viewModel.transcriptState.sessionStatus == before, "\(request) changed nothing at the server")
            #expect(rig.viewModel.transcriptState.unsentQuestionIds.count == (request == "qa.ask" ? 1 : 0))
        }
    }

    @Test func aRefusalThatAnotherYesCannotSolveIsAnError() async throws {
        let wire = try AIConsentWire.load()
        for refusal in wire.notesRefusals {
            let request = try #require(refusal["request"] as? String)
            let rig = try await running(notes: ["Sarvam", "OpenAI", "Anthropic"], assistant: ["Sarvam", "OpenAI", "Anthropic"])
            send(request, from: rig)
            try refuse(refusal, from: rig)
            #expect(rig.consent.prompt == nil && rig.worker.sent == [request], "\(request) was sent with these companies")
            let state = rig.viewModel.transcriptState
            if request == "qa.ask" {
                #expect(state.qaMessages.last?.status == .error)
            } else {
                #expect(state.issue == .server && !state.issueServerText.isEmpty && !state.isBusy, "\(request)")
            }
        }
        for refusal in wire.unreadableRefusals {
            let rig = try await running()
            send("session.start", from: rig)
            var answer = refusal
            answer["request"] = "session.start"
            try refuse(answer, from: rig)
            #expect(rig.consent.prompt == nil && !rig.viewModel.transcriptState.isBusy, "a company nobody can name is not guessed")
        }
    }

    @Test func aRefusalForAnOlderRequestSaysNothing() async throws {
        let refusal = try #require(try AIConsentWire.load().notesRefusals.first)
        let rig = try await running()
        send("session.start", from: rig)
        rig.say(refusal)
        #expect(rig.consent.prompt == nil && rig.viewModel.transcriptState.sessionStatus == "starting")
    }

    @Test func aRefusedStartIsNotRepeatedOverSomebodyElsesNotes() async throws {
        let refusal = try #require(try AIConsentWire.load().notesRefusals.first)
        let rig = try await running()
        send("session.start", from: rig)
        try refuse(refusal, from: rig)
        rig.session("live", controller: "bob")
        try rig.answer(true)
        #expect(rig.worker.sent == ["session.start"])
    }

    @Test func aYesToTheServersCompanyCountsAsTold() async throws {
        let refusal = try #require(try AIConsentWire.load().notesRefusals.first)
        let rig = try await running()
        send("session.start", from: rig)
        try refuse(refusal, from: rig)
        try rig.answer(true)
        rig.session("live", controller: "me", hearing: AISendRig.sarvam)
        try await rig.serverSends(AISendRig.room(captions: AISendRig.sarvam, text: AISendRig.claude))
        let center = MeetingNoticeCenter()
        _ = center.applyState(rig.viewModel.makeStageNoticeInputs(), nowMillis: 0)
        #expect(rig.viewModel.makeStageNoticeInputs().liveNotesProviders == "Sarvam,Anthropic")
        #expect(center.aiNotice == nil, "they said yes to both a moment ago")
    }

    @Test func aYesToMinutesDoesNotCoverSpeech() {
        let store = AIConsentStore(defaults: IsolatedDefaults.make())
        store.accept(.minutes, providers: ["Anthropic"])
        #expect(store.hasAccepted(.minutes, providers: ["Anthropic"]) && !store.hasAccepted(.liveNotes, providers: ["Anthropic"]))
        store.accept(.liveNotes, providers: ["OpenAI"])
        #expect(store.hasAccepted(.minutes, providers: ["Anthropic", "OpenAI"]), "speech covers the notes written from it")
        #expect(!store.hasAccepted(.assistant, providers: ["OpenAI"]))
    }

    private func assistantRefusal() throws -> String {
        var answer = try AIConsentWire.load().assistantRefusal
        answer["error"] = "Agree to the AI company first."
        return String(decoding: try JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
    }

    @Test func aRefusedQuestionIsAskedAboutAndSentOnceMoreWithANewPermit() async throws {
        try await AssistantWire.install()
        let rig = try await running()
        var permits = 0
        rig.viewModel.socketManager.testConclaveAuthorization = {
            permits += 1
            return ConclaveAuthorizeResponse(token: "relay-\(permits)", error: nil)
        }
        let question = "refused-" + UUID().uuidString
        AssistantWire.refuse(question, with: [try assistantRefusal()])
        #expect(rig.viewModel.chat.send(text: "@Conclave " + question) == .dispatched)
        #expect(await settle { rig.consent.prompt != nil })
        #expect(rig.consent.prompt?.providers == Self.sheet && AssistantWire.bodies(with: question).count == 1)
        try rig.answer(true)
        #expect(await settle { AssistantWire.bodies(with: question).count == 2 })
        let bodies = try AssistantWire.bodies(with: question).map {
            try JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any]
        }
        #expect(rest(bodies[0]) == rest(bodies[1]))
        #expect(companies(bodies[0]) == ["openai"] && companies(bodies[1]) == ["sarvam", "openai", "anthropic"])
        #expect(AssistantWire.tokens(with: question) == ["Bearer relay-1", "Bearer relay-2"])
        #expect(await settle { rig.viewModel.state.chatMessages.last?.content == "Done." })
    }

    @Test func aNoToARefusedQuestionRemovesTheEmptyAnswer() async throws {
        try await AssistantWire.install()
        let rig = try await running()
        let question = "declined-" + UUID().uuidString
        AssistantWire.refuse(question, with: [try assistantRefusal()])
        #expect(rig.viewModel.chat.send(text: "@Conclave " + question) == .dispatched)
        #expect(await settle { rig.consent.prompt != nil })
        try rig.answer(false)
        #expect(await settle { rig.viewModel.state.chatMessages.count == 1 })
        #expect(AssistantWire.bodies(with: question).count == 1)
    }

    @Test func aQuestionRefusedForACompanyOnItsOwnListEndsWithAnError() async throws {
        try await AssistantWire.install()
        let rig = try await running(assistant: ["Sarvam", "OpenAI", "Anthropic"])
        let question = "stuck-" + UUID().uuidString
        AssistantWire.refuse(question, with: [try assistantRefusal(), try assistantRefusal()])
        #expect(rig.viewModel.chat.send(text: "@Conclave " + question) == .dispatched)
        #expect(await settle { rig.viewModel.state.chatMessages.last?.content == AIConsentRefusal.unsolvedMessage })
        #expect(rig.consent.prompt == nil && AssistantWire.bodies(with: question).count == 1)
    }
}
#endif
