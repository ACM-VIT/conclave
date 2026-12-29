#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct AIConsentGamesTests {
    private struct Started: Decodable, Equatable {
        let gameId: String
        let options: [String: GameConfigValue]?
        let agreedCompanies: [String]
    }

    @MainActor
    private final class Rig {
        let viewModel: MeetingViewModel
        let snapshots: [String: Any]
        private(set) var starts: [Started] = []
        private(set) var moves: [[String]] = []
        var answers: [[String: Any]] = []

        var consent: AIConsentPresenter { viewModel.shell.aiConsent }
        var activities: ActivitiesPresenter { viewModel.activitySession.activities }
        var games: GameStagePresenter { viewModel.activitySession.games }

        init(agreed: [AICompany] = [], defaults: UserDefaults = IsolatedDefaults.make(), viewer: String = "host") throws {
            AIConsentStore(defaults: defaults).accept(.gameQuestions, providers: agreed.map(\.label))
            let url = try #require(Bundle.module.url(forResource: "LongShotFixtures", withExtension: "json"))
            let root = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
            snapshots = try #require(root["snapshots"] as? [String: Any])
            viewModel = isolatedViewModel(defaults: defaults)
            viewModel.state = MeetingState(userId: viewer, sessionId: "s")
            viewModel.state.roomId = "room-a"
            viewModel.state.isAdmin = true
            viewModel.state.connectionState = .joined
            viewModel.state.gameCatalog = [try JSONDecoder().decode(GameCatalogEntry.self,
                                                                    from: JSONSerialization.data(withJSONObject: try #require(root["catalog"])))]
            viewModel.activitySession.applyActivities(viewModel.makeActivitiesInputs())
            viewModel.socketManager.testAck = { [weak self] event, request in
                guard let self else { throw CancellationError() }
                if event == "game:move" {
                    self.moves.append(try JSONDecoder().decode(Started.self, from: request).agreedCompanies)
                    return Data(#"{"success":true}"#.utf8)
                }
                self.starts.append(try JSONDecoder().decode(Started.self, from: request))
                let answer: [String: Any] = self.answers.isEmpty ? ["success": true, "gameId": "long-shot"] : self.answers.removeFirst()
                return try JSONSerialization.data(withJSONObject: answer)
            }
        }

        func refusal(_ companies: [AICompany]? = nil) throws -> [String: Any] {
            var answer = try SafetyWire.load().gameQuestionsRefusal
            if let companies { answer["companies"] = companies.map(\.rawValue) }
            answer["success"] = false
            return answer
        }

        func startWithTopic() {
            activities.beginSetup("long-shot")
            activities.setText("topic", text: "Deep sea animals")
            activities.startGame()
        }

        func answer(_ accepted: Bool) throws {
            let id = try #require(consent.prompt).id
            if accepted { consent.accept(id: id) } else { consent.cancel(id: id) }
        }

        func serverSends(_ name: String, instanceId: String? = nil, company: AICompany? = .cloudflare) throws {
            let snapshot = try #require(snapshots[name] as? [String: Any])
            var state = try #require(snapshot["public"] as? [String: Any])
            if let instanceId { state["instanceId"] = instanceId }
            state["answersGoTo"] = company?.rawValue
            viewModel.state.gamePublicState = try JSONDecoder().decode(GamePublicState.self, from: JSONSerialization.data(withJSONObject: state))
        }
    }

    @Test func aTopicGameAsksAboutEveryCompanyOnceAndThenStartsWithTheSameChoices() async throws {
        let rig = try Rig()
        rig.answers = [try rig.refusal()]
        rig.startWithTopic()
        #expect(await settle { rig.consent.prompt != nil })
        #expect(rig.consent.prompt?.kind == .gameQuestions && rig.consent.prompt?.providers == ["OpenAI", "Cloudflare"])
        #expect(rig.starts.map(\.agreedCompanies) == [[]] && !rig.activities.hasLiveTimers, "waiting for a person is not a slow start")
        try rig.answer(true)
        #expect(await settle { rig.starts.count == 2 })
        #expect(rig.starts[1].agreedCompanies == ["openai", "cloudflare"] && rig.starts[1].options == rig.starts[0].options)
        #expect(rig.starts[0].options?["topic"]?.stringValue == "Deep sea animals")
        #expect(rig.consent.prompt == nil && rig.activities.setup?.phase == .starting)

        let next = try Rig(agreed: [.openai, .cloudflare])
        next.startWithTopic()
        #expect(await settle { next.starts.count == 1 })
        #expect(next.starts[0].agreedCompanies == ["openai", "cloudflare"] && next.consent.prompt == nil)
        #expect(next.consent.agreed(.gameAnswers).isEmpty && next.consent.agreed(.assistant).isEmpty, "a yes is for one use")
    }

    @Test func cancelStartsNothingShowsNoErrorAndKeepsTheTopic() async throws {
        let rig = try Rig()
        rig.answers = [try rig.refusal()]
        rig.startWithTopic()
        #expect(await settle { rig.consent.prompt != nil })
        try rig.answer(false)
        #expect(await settle { rig.activities.setup?.phase == .idle && !rig.viewModel.state.isGameActionInFlight })
        #expect(rig.starts.count == 1 && !rig.activities.hasLiveTimers && rig.viewModel.state.gameErrorMessage == nil)
        #expect(rig.activities.draftText("topic") == "Deep sea animals" && rig.activities.snapshot.inlineError == .none)
        rig.answers = [try rig.refusal()]
        rig.activities.startGame()
        #expect(await settle { rig.consent.prompt?.kind == .gameQuestions }, "the same person can change their mind")
    }

    @Test func theQuestionClosesWithoutAnErrorWhenAnotherHostStartsFirst() async throws {
        let rig = try Rig()
        rig.answers = [try rig.refusal()]
        rig.startWithTopic()
        #expect(await settle { rig.consent.prompt != nil })
        try rig.serverSends("classic-results")
        #expect(rig.consent.prompt?.kind == .gameQuestions, "a finished game is not a new one")
        let closes = rig.activities.dismissSignal
        try rig.serverSends("fuse-lobby", company: nil)
        #expect(await settle { !rig.viewModel.state.isGameActionInFlight })
        #expect(rig.consent.prompt == nil && rig.activities.setup?.phase == .idle && rig.starts.count == 1)
        #expect(rig.viewModel.state.gameErrorMessage == nil && rig.consent.agreed(.gameQuestions).isEmpty)
        #expect(rig.activities.dismissSignal == closes + 1)
    }

    @Test func aRefusalForCompaniesThatWereSentIsAnErrorAndNotAQuestion() async throws {
        let rig = try Rig(agreed: [.openai, .cloudflare])
        rig.answers = [try rig.refusal()]
        rig.startWithTopic()
        #expect(await settle { rig.activities.setup?.phase == .failed })
        #expect(rig.consent.prompt == nil && rig.starts.count == 1)
        #expect(rig.activities.setup?.failureServerText == AIConsentRefusal.unsolvedMessage)
    }

    @Test func cancellingARematchLeavesTheResultsAsTheyWere() async throws {
        let rig = try Rig()
        try rig.serverSends("classic-results")
        rig.answers = [try rig.refusal([.openai])]
        rig.games.rematch()
        #expect(rig.games.results.rematchPending)
        #expect(await settle { rig.consent.prompt?.providers == ["OpenAI"] })
        try rig.answer(false)
        #expect(await settle { !rig.games.results.rematchPending })
        #expect(rig.games.results.canRematch && rig.viewModel.state.gameErrorMessage == nil && rig.starts.count == 1)
    }

    @Test func longShotAsksPlayersOnlyWhileNoClockRuns() throws {
        let rig = try Rig()
        try rig.serverSends("classic-lobby")
        #expect(rig.consent.prompt?.kind == .gameAnswers && rig.consent.prompt?.providers == ["Cloudflare"])
        for running in ["classic-ready", "classic-prompt-open"] {
            try rig.serverSends(running)
            #expect(rig.consent.prompt == nil, "\(running)")
        }
        #expect(!rig.games.countsListedOnly, "a sheet that closes by itself is not a no")
        try rig.serverSends("classic-reveal")
        #expect(rig.consent.prompt?.kind == .gameAnswers)
        try rig.answer(true)
        #expect(rig.consent.prompt == nil && !rig.games.countsListedOnly)
        try rig.serverSends("classic-ready-seated")
        try rig.serverSends("classic-reveal-no-answer")
        #expect(rig.consent.prompt == nil)

        for (viewer, name) in [("host", "classic-results"), ("watch", "classic-lobby"), ("watch", "classic-reveal"), ("host", "fuse-turn")] {
            let other = try Rig(viewer: viewer)
            try other.serverSends(name)
            #expect(other.consent.prompt == nil, "\(viewer) \(name)")
        }
        let late = try Rig(viewer: "late")
        try late.serverSends("classic-prompt-miss")
        #expect(late.consent.prompt?.kind == .gameAnswers, "someone who waits for the next round has no clock")
        let unjudged = try Rig()
        try unjudged.serverSends("classic-lobby", company: nil)
        #expect(unjudged.consent.prompt == nil)
    }

    @Test func playWithoutCountsForThisGameAndCompanyAndOutlivesTheApp() async throws {
        let defaults = IsolatedDefaults.make()
        let rig = try Rig(defaults: defaults)
        try rig.serverSends("classic-lobby")
        try rig.answer(false)
        #expect(rig.consent.prompt == nil && rig.games.countsListedOnly)

        AIConsentStore(defaults: defaults).accept(.gameAnswers, providers: ["Cloudflare"])
        let restarted = try Rig(defaults: defaults)
        try restarted.serverSends("classic-prompt-open")
        #expect(restarted.games.countsListedOnly, "a yes given elsewhere does not undo it")
        restarted.viewModel.sendGameMove(type: "answer", payloadJSON: #"{"text":"Modula-2"}"#, requestId: "r1")
        #expect(await settle { restarted.moves.count == 1 })
        #expect(restarted.moves == [[]])

        try restarted.serverSends("classic-reveal", company: .typesafe)
        #expect(restarted.consent.prompt?.providers == ["TypeSafe"] && !restarted.games.countsListedOnly)
        try restarted.answer(false)
        try restarted.serverSends("classic-reveal")
        #expect(restarted.games.countsListedOnly && restarted.consent.prompt == nil)

        try restarted.serverSends("classic-lobby", instanceId: "game-next")
        #expect(restarted.consent.prompt == nil && !restarted.games.countsListedOnly, "the kept yes counts in the next game")
        restarted.viewModel.sendGameMove(type: "answer", payloadJSON: #"{"text":"Modula-2"}"#, requestId: "r2")
        #expect(await settle { restarted.moves.count == 2 })
        #expect(restarted.moves[1] == ["cloudflare"])

        try restarted.serverSends("classic-lobby", instanceId: "game-next", company: .typesafe)
        try restarted.answer(false)
        try restarted.serverSends("classic-reveal")
        #expect(restarted.games.countsListedOnly && restarted.consent.prompt == nil, "a no in the next game keeps the no in this one")
        restarted.viewModel.sendGameMove(type: "answer", payloadJSON: #"{"text":"Modula-2"}"#, requestId: "r3")
        #expect(await settle { restarted.moves.count == 3 })
        #expect(restarted.moves[2] == [])
    }

    @Test func theAnswersQuestionWaitsUntilThePanelThatStartedTheGameIsGone() async throws {
        let rig = try Rig()
        let panels = rig.viewModel.shell.panels
        panels.present(.activities, from: .call)
        let shown = try #require(panels.snapshot.current)
        rig.startWithTopic()
        #expect(await settle { rig.starts.count == 1 })
        try rig.serverSends("classic-lobby")
        #expect(rig.consent.prompt == nil)
        panels.dismiss(cancelPending: true)
        #expect(rig.consent.prompt == nil)
        panels.didDismiss(session: panels.snapshot.session, presentationID: shown.presentationID)
        #expect(rig.consent.prompt?.host == .stage)
    }

    @Test(arguments: [false, true]) func aQuestionThatWaitedForAnotherOneOpensAfterThePanelIsGone(movesOn: Bool) throws {
        let rig = try Rig()
        let panels = rig.viewModel.shell.panels
        panels.present(.chat, from: .call)
        let shown = try #require(panels.snapshot.current)
        var picture: [AIConsentAnswer] = []
        rig.consent.ask(.chatImages, companies: [.openai], host: .chat, answered: { answer in picture.append(answer) })
        try rig.serverSends("classic-lobby")
        #expect(rig.consent.prompt?.kind == .chatImages)
        if movesOn { panels.present(.participants, from: .call) } else { panels.dismiss(cancelPending: true) }
        #expect(picture == [.neverAsked] && rig.consent.prompt == nil, "nothing opens while a panel is closing")
        panels.didDismiss(session: panels.snapshot.session, presentationID: shown.presentationID)
        #expect(rig.consent.prompt?.kind == .gameAnswers && rig.consent.prompt?.host == (movesOn ? .panel : .stage))
        #expect(!rig.games.countsListedOnly)
    }

    @Test func anAssistantQuestionThatArrivesWhileAPanelClosesWaitsForIt() async throws {
        let rig = try Rig()
        let room = RoomAIState(assistantModel: "claude-opus-5-5", features: nil)
        rig.viewModel.socketManager.testRoomAI = { room }
        rig.consent.applyRoom(room)
        let panels = rig.viewModel.shell.panels
        panels.present(.chat, from: .call)
        let shown = try #require(panels.snapshot.current)
        panels.present(.participants, from: .call)
        var answer: AIConsentAnswer? = nil
        Task { answer = await rig.consent.confirmsAssistant(named: ["Anthropic"]) }
        for _ in 0..<20 { await Task.yield() }
        #expect(rig.consent.prompt == nil)
        panels.didDismiss(session: panels.snapshot.session, presentationID: shown.presentationID)
        #expect(await settle { rig.consent.prompt?.host == .panel })
        try rig.answer(true)
        #expect(await settle { answer == .yes })
    }

    @Test func aQuestionInAPanelMovesToTheStageWhenThePanelCloses() throws {
        let rig = try Rig()
        let panels = rig.viewModel.shell.panels
        panels.present(.participants, from: .call)
        let shown = try #require(panels.snapshot.current)
        try rig.serverSends("classic-lobby")
        #expect(rig.consent.prompt?.host == .panel)
        panels.dismiss(cancelPending: true)
        #expect(rig.consent.prompt == nil && !rig.games.countsListedOnly)
        panels.didDismiss(session: panels.snapshot.session, presentationID: shown.presentationID)
        #expect(rig.consent.prompt?.host == .stage)
    }
}
#endif
