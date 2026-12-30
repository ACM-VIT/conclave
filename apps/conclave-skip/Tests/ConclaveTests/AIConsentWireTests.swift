#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct AIConsentWireTests {
    private static let sheet = ["Anthropic", "Sarvam"]

    private func running(notes: [String] = ["OpenAI"], assistant: [String] = ["OpenAI"]) async throws -> AISendRig {
        let rig = AISendRig(notes: notes, assistant: assistant)
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        return rig
    }

    private func send(_ request: String, from rig: AISendRig, notes: Any? = nil) {
        switch request {
        case "session.start":
            rig.viewModel.startTranscription()
        case "session.takeover":
            rig.session("takeover_needed", startedAt: notes)
            rig.viewModel.startTranscription()
        case "session.resume":
            rig.session("paused", startedAt: notes)
            rig.viewModel.resumeTranscription()
        case "qa.ask":
            rig.session("live", startedAt: notes)
            rig.viewModel.askTranscript("What did we decide?")
        default:
            rig.session("live", startedAt: notes)
            rig.viewModel.refreshTranscriptMinutes()
        }
    }

    private func refused(_ refusal: [String: Any], notes: [String] = ["OpenAI"]) async throws -> AISendRig {
        let rig = try await running(notes: notes)
        send(try #require(refusal["request"] as? String), from: rig, notes: refusal["notesStartedAt"])
        try refuse(refusal, from: rig)
        return rig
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
        fields["notesStartedAt"] = nil
        return fields as NSDictionary
    }

    @Test func aQuestionThatWasAnsweredIsNeverSentAgain() async throws {
        for reply in ["qa.delta", "qa.final"] {
            let rig = try await running(assistant: ["OpenAI", "Anthropic"])
            send("qa.ask", from: rig)
            let id = try #require(rig.worker.messages.last?["id"] as? String)
            rig.say(["type": reply, "id": id, "question": "What did we decide?", "answer": "Monday."])
            rig.say(["type": "consent.required", "code": "ai_consent_required", "companies": ["sarvam"], "request": "qa.ask", "requestId": id])
            #expect(rig.worker.sent == ["qa.ask"] && rig.consent.prompt == nil, "\(reply)")
        }
    }

    @Test func thePhoneKnowsEveryCompanyTheServerCanName() throws {
        #expect(AICompany.allCases.map(\.rawValue) == (try SafetyWire.load().companies))
    }

    @Test func everyRequestToAnAICompanyCarriesWhatThePersonAgreedTo() async throws {
        try await AssistantWire.install()
        let wire = try SafetyWire.load()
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
        for refusal in try SafetyWire.load().notesRefusals {
            let request = try #require(refusal["request"] as? String)
            let rig = try await refused(refusal)
            #expect(rig.consent.prompt?.providers == Self.sheet, "\(request)")
            #expect(rig.consent.prompt?.kind == (request == "qa.ask" ? .assistant : request == "minutes.refresh" ? .minutes : .liveNotes))
            #expect(rig.worker.sent == [request], "nothing goes out before the answer")
            try rig.answer(true)
            #expect(rig.worker.sent == [request, request] && rig.consent.prompt == nil, "\(request)")
            let first = rig.worker.messages.first
            let second = rig.worker.messages.last
            #expect(rest(first) == rest(second), "the same request, not a new one")
            #expect(companies(second) == ["sarvam", "openai", "anthropic"], "\(request)")
            #expect(first?["notesStartedAt"] == nil, "only the answer to a refusal names the notes it was asked about")
            #expect(second?["notesStartedAt"] as? NSObject == refusal["notesStartedAt"] as? NSObject, "\(request)")
        }
    }

    @Test func theSheetClosesWhenTheNotesItAsksAboutAreGone() async throws {
        for refusal in try SafetyWire.load().notesRefusals {
            let request = try #require(refusal["request"] as? String)
            for (status, startedAt) in [("live", 1_766_500_099_000 as Any), ("idle", NSNull())] where !(request == "session.start" && status == "idle") {
                let rig = try await refused(refusal)
                #expect(rig.consent.prompt != nil)
                rig.session(status, startedAt: startedAt)
                #expect(rig.consent.prompt == nil, "\(request) was about other notes than the \(status) ones")
                try await rig.serverSends(AISendRig.room(assistant: AISendRig.claude))
                #expect(rig.worker.sent == [request] && rig.consent.prompt == nil)
                #expect(rig.viewModel.transcriptState.sessionStatus == status)
            }
        }
    }

    @Test func theSheetStaysWhileTheSameNotesGoOn() async throws {
        for refusal in try SafetyWire.load().notesRefusals where refusal["request"] as? String != "session.start" {
            let request = try #require(refusal["request"] as? String)
            let rig = try await refused(refusal)
            let status = rig.viewModel.transcriptState.serverSessionStatus
            rig.session(status, text: AISendRig.claude, startedAt: refusal["notesStartedAt"])
            #expect(rig.consent.prompt != nil, "\(request)")
            try rig.answer(true)
            #expect(rig.worker.sent == [request, request])
        }
    }

    @Test func aChatQuestionIsNotAboutTheNotesAndLeavingClosesEverySheet() async throws {
        let rig = try await running(assistant: [])
        rig.session("live", startedAt: 1_766_500_000_000)
        #expect(rig.viewModel.chat.send(text: "@Conclave when do we ship?") == .held)
        #expect(rig.consent.prompt?.kind == .assistant)
        rig.session("idle", startedAt: NSNull())
        #expect(rig.consent.prompt?.kind == .assistant)
        rig.viewModel.leaveRoom()
        #expect(await settle { rig.consent.prompt == nil })
    }

    @Test func aQuestionForNotesThatEndedGoesBackToItsField() async throws {
        let rig = try await running(assistant: [])
        rig.session("live", startedAt: 1_766_500_000_000)
        rig.viewModel.shell.transcript.apply(rig.viewModel.makeTranscriptInputs())
        #expect(rig.viewModel.shell.transcript.askQuestion("Who owns the deck?"))
        #expect(rig.consent.prompt?.kind == .assistant && rig.viewModel.shell.transcript.drafts.ask.isEmpty)
        rig.session("live", startedAt: 1_766_500_099_000)
        #expect(rig.consent.prompt == nil && rig.viewModel.shell.transcript.drafts.ask == "Who owns the deck?")
        #expect(rig.sentToWorker.isEmpty)
    }

    @Test func aNoToTheServersCompaniesSendsNothingMore() async throws {
        for refusal in try SafetyWire.load().notesRefusals {
            let request = try #require(refusal["request"] as? String)
            let rig = try await running()
            rig.session("idle", startedAt: NSNull())
            send(request, from: rig)
            let before = rig.viewModel.transcriptState.serverSessionStatus
            try refuse(refusal, from: rig)
            #expect(request != "session.start" || rig.viewModel.transcriptState.phase == .idle, "notes that never ran did not end")
            try rig.answer(false)
            #expect(rig.worker.sent == [request], "\(request)")
            #expect(rig.viewModel.transcriptState.sessionStatus == before, "\(request) changed nothing at the server")
            #expect(rig.viewModel.transcriptState.unsentQuestionIds.count == (request == "qa.ask" ? 1 : 0))
        }
    }

    @Test func aRefusalThatAnotherYesCannotSolveIsAnError() async throws {
        let wire = try SafetyWire.load()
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
        let refusal = try #require(try SafetyWire.load().notesRefusals.first)
        let rig = try await running()
        send("session.start", from: rig)
        rig.say(refusal)
        #expect(rig.consent.prompt == nil && rig.viewModel.transcriptState.sessionStatus == "starting")
    }

    @Test func aRefusedStartIsNotRepeatedOverSomebodyElsesNotes() async throws {
        let refusal = try #require(try SafetyWire.load().notesRefusals.first)
        let rig = try await running()
        send("session.start", from: rig)
        try refuse(refusal, from: rig)
        rig.session("live", controller: "bob")
        #expect(rig.consent.prompt == nil && rig.worker.sent == ["session.start"])
    }

    @Test func aYesToTheServersCompanyCountsAsTold() async throws {
        let wire = try SafetyWire.load()
        for (answers, notice) in [([wire.notesAccepted], nil), (wire.unreadableAcceptances, "Sarvam,Anthropic")] {
            let rig = try await running()
            send("session.start", from: rig)
            try refuse(try #require(wire.notesRefusals.first), from: rig)
            try rig.answer(true)
            for answer in answers { rig.say(answer) }
            rig.session("live", controller: "me", hearing: AISendRig.sarvam, startedAt: wire.notesAccepted["notesStartedAt"])
            try await rig.serverSends(AISendRig.room(captions: AISendRig.sarvam, text: AISendRig.claude))
            #expect(rig.viewModel.makeStageNoticeInputs().liveNotesProviders == "Sarvam,Anthropic")
            #expect(rig.viewModel.stage.aiNotice?.detail == notice)
        }
    }

    @Test func aYesToMinutesDoesNotCoverSpeech() {
        let store = AIConsentStore(defaults: IsolatedDefaults.make())
        store.accept(.minutes, providers: ["Anthropic"])
        #expect(store.hasAccepted(.minutes, providers: ["Anthropic"]) && !store.hasAccepted(.liveNotes, providers: ["Anthropic"]))
        store.accept(.liveNotes, providers: ["OpenAI"])
        #expect(store.hasAccepted(.minutes, providers: ["Anthropic", "OpenAI"]), "speech covers the notes written from it")
        #expect(!store.hasAccepted(.assistant, providers: ["OpenAI"]))
    }

    @Test func theNextPersonOnThisPhoneIsAskedAgain() {
        let priya = AppState.User(id: "priya", name: "Priya", provider: .google)
        let changes: [(AppState) -> Void] = [
            { $0.clearAuthentication(signOutRemote: false) },
            { $0.setAuthenticatedUser(AppState.User(id: "avery", name: "Avery", provider: .apple)) },
            { $0.setGuestUser(AppState.User(id: "guest-1", name: "Sam")) },
        ]
        for change in changes {
            let defaults = IsolatedDefaults.make()
            let store = AIConsentStore(defaults: defaults)
            let everyone = AICompany.allCases.map(\.label)
            let app = AppState(defaults: defaults)
            app.setAuthenticatedUser(priya)
            for kind in AIConsentKind.allCases { store.accept(kind, providers: everyone) }
            app.setAuthenticatedUser(AppState.User(id: "priya", name: "Priya N.", provider: .google))
            #expect(AppState(defaults: defaults).currentUser?.id == "priya")
            #expect(AIConsentKind.allCases.allSatisfy { store.hasAccepted($0, providers: everyone) })
            change(app)
            #expect(AIConsentKind.allCases.allSatisfy { kind in !everyone.contains { store.hasAccepted(kind, providers: [$0]) } })
        }
    }

    @Test func aYesGivenWhileSignedOutIsNotTheNextAccounts() {
        let defaults = IsolatedDefaults.make()
        let store = AIConsentStore(defaults: defaults)
        let app = AppState(defaults: defaults)
        app.setAuthenticatedUser(AppState.User(id: "priya", name: "Priya", provider: .google))
        app.clearAuthentication(signOutRemote: false)
        store.accept(.assistant, providers: ["OpenAI"])
        app.setAuthenticatedUser(AppState.User(id: "avery", name: "Avery", provider: .apple))
        #expect(!store.hasAccepted(.assistant, providers: ["OpenAI"]))
    }

    private func assistantRefusal() throws -> String {
        var answer = try SafetyWire.load().assistantRefusal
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
