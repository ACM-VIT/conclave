#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct AISendGateTests {
    private static let aiMessages: Set<String> = ["session.start", "session.takeover", "session.resume", "qa.ask", "minutes.refresh"]

    @Test func aQuestionWaitsForTheRoomSettingsAndNamesTheirCompany() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        let question = "waits-" + UUID().uuidString
        #expect(rig.viewModel.chat.send(text: "@Conclave " + question) == .held, "nobody knows the company yet")
        #expect(rig.consent.prompt == nil && rig.viewModel.state.chatMessages.isEmpty)
        try await rig.serverSends(AISendRig.room(assistant: AISendRig.claude))
        #expect(rig.consent.prompt(on: .chat)?.providers == ["Anthropic"])
        #expect(AssistantWire.bodies(with: question).isEmpty)
        try rig.answer(true)
        #expect(await settle { AssistantWire.bodies(with: question).count == 1 })
    }

    @Test func aCompanySwitchedWhileTheQuestionIsOnItsWayIsAskedAbout() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        try await rig.serverSends(AISendRig.room())
        rig.switchesAssistantOnTheWay(to: try AISendRig.room(assistant: AISendRig.claude))
        let question = "switched-" + UUID().uuidString
        #expect(rig.viewModel.chat.send(text: "@Conclave " + question) == .dispatched)
        #expect(await settle { rig.consent.prompt != nil })
        #expect(rig.consent.prompt?.providers == ["Anthropic"])
        try rig.answer(false)
        #expect(await settle { rig.viewModel.state.chatMessages.count == 1 }, "the question stays and the unwritten answer goes")
        #expect(AssistantWire.bodies(with: question).isEmpty)
    }

    @Test func readingTheConsentSheetTakesNoTimeFromTheRecap() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        try await rig.serverSends(AISendRig.room())
        rig.switchesAssistantOnTheWay(to: try AISendRig.room(assistant: AISendRig.claude))
        let recap = rig.viewModel.recapCoordinator
        var clock = 1_000.0
        recap.now = { clock }
        #expect(rig.viewModel.controls.onRecap?(.postAndEnd) == true)
        let answerId = recap.requestedAnswerId
        #expect(await settle { rig.consent.prompt != nil })
        clock += 2 * RecapPolicy.capMillis
        recap.expireIfDue()
        #expect(recap.isPostingBeforeEnd && recap.endCount == 0, "the call goes on while the person reads")
        clock += RecapPolicy.capMillis / 2
        try rig.answer(true)
        #expect(await settle { recap.endCount == 1 })
        #expect(recap.requestedAtMillis == clock, "the recap has all its time after the yes")
        #expect(AssistantWire.bodies(with: answerId).count == 1)
    }

    @Test func aNoToTheRecapNeverEndsTheCallLater() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        try await rig.serverSends(AISendRig.room())
        rig.switchesAssistantOnTheWay(to: try AISendRig.room(assistant: AISendRig.claude))
        let recap = rig.viewModel.recapCoordinator
        var clock = 1_000.0
        recap.now = { clock }
        #expect(rig.viewModel.controls.onRecap?(.postAndEnd) == true)
        #expect(await settle { rig.consent.prompt != nil })
        try rig.answer(false)
        #expect(await settle { !recap.isPostingBeforeEnd })
        clock += 2 * RecapPolicy.capMillis
        recap.expireIfDue()
        #expect(recap.endCount == 0 && recap.phase == .idle && !recap.hasCapTimer)
    }

    @Test func theCallEndsOnlyOnceTheRecapIsInTheChat() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        try await rig.serverSends(AISendRig.room())
        let recap = rig.viewModel.recapCoordinator
        var inTheChat: [String] = []
        recap.endCall = { inTheChat.append(rig.viewModel.state.chatMessages.last?.content ?? "") }
        #expect(rig.viewModel.controls.onRecap?(.postAndEnd) == true)
        AssistantWire.refuse(recap.requestedAnswerId, with: [#"{"error":"Conclave AI is not set up here."}"#])
        #expect(await settle { !recap.isPostingBeforeEnd })
        #expect(recap.phase == .failed && inTheChat.isEmpty, "the host can fix it, try again or end without a recap")
        #expect(rig.viewModel.makeStageNoticeInputs().recapFailure == 1)
        #expect(rig.viewModel.controls.onRecap?(.postAndEnd) == true)
        #expect(await settle { !inTheChat.isEmpty })
        #expect(inTheChat == ["Done."] && recap.phase == .posted)
    }

    @Test func theCallStaysOpenUntilTheServerSaysTheRoomHasTheRecap() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        try await rig.serverSends(AISendRig.room())
        let recap = rig.viewModel.recapCoordinator
        let socket = rig.viewModel.socketManager
        for (answer, ends) in [(false, false), (nil, false), (true, true)] {
            socket.testAnswerIsPosted = {
                guard let answer else { throw CancellationError() }
                return answer
            }
            #expect(rig.viewModel.controls.onRecap?(.postAndEnd) == true)
            let answerId = recap.requestedAnswerId
            #expect(await settle { !recap.isPostingBeforeEnd })
            #expect((recap.endCount == 1) == ends && recap.phase == (ends ? .posted : .failed))
            #expect(socket.testPostedAnswers.last?.id == answerId && socket.testPostedAnswers.last?.done == true)
        }
        #expect(socket.testPostedAnswers.count == 3 && !socket.testRelayedAnswers.contains { $0.done }, "each one is sent once")
    }

    @Test func anOrdinaryAnswerDoesNotWaitForTheServer() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        try await rig.serverSends(AISendRig.room())
        #expect(rig.viewModel.chat.send(text: "@Conclave when do we ship?") == .dispatched)
        #expect(await settle { rig.viewModel.socketManager.testRelayedAnswers.contains { $0.done } })
        #expect(rig.viewModel.socketManager.testPostedAnswers.isEmpty)
    }

    @Test func nothingForAnAICompanyLeavesBeforeTheSettingsAreKnown() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(notes: ["OpenAI"], assistant: ["OpenAI"])
        try await rig.connect()
        let question = "unknown-" + UUID().uuidString
        rig.viewModel.startTranscription()
        rig.session("paused")
        rig.viewModel.resumeTranscription()
        rig.viewModel.askTranscript(question)
        rig.viewModel.refreshTranscriptMinutes()
        rig.viewModel.sendChatMessage("@Conclave " + question)
        #expect(await settle { rig.viewModel.state.chatMessages.count == 2 }, "the answer waits in its row")
        #expect(rig.sentToWorker.filter { Self.aiMessages.contains($0) } == [])
        #expect(AssistantWire.bodies(with: question).isEmpty)
        try await rig.serverSends(AISendRig.room())
        #expect(await settle { AssistantWire.bodies(with: question).count == 1 })
        #expect(rig.sentToWorker == ["session.resume", "qa.ask", "minutes.refresh"], "a start is out of date once notes run")
    }

    @Test func everyMessageToTheNotesServiceNamesItsOwnCompany() async throws {
        let rig = AISendRig()
        try await rig.connect()
        try await rig.serverSends(AISendRig.room(captions: AISendRig.sarvam, text: AISendRig.claude))
        rig.viewModel.startTranscription()
        #expect(rig.consent.prompt?.kind == .liveNotes && rig.consent.prompt?.providers == ["Sarvam", "Anthropic"])
        #expect(rig.viewModel.transcriptState.sessionStatus == "idle", "nothing starts while the person decides")
        rig.session("paused")
        rig.viewModel.resumeTranscription()
        #expect(rig.consent.prompt?.kind == .liveNotes && rig.consent.prompt?.providers == ["OpenAI", "Anthropic"],
                "the last thing asked of the notes replaces the start")
        try rig.answer(false)
        #expect(rig.consent.prompt == nil)
        rig.viewModel.askTranscript("What did we decide?")
        #expect(rig.consent.prompt?.kind == .assistant && rig.consent.prompt?.providers == ["Anthropic"])
        rig.viewModel.refreshTranscriptMinutes()
        #expect(rig.consent.prompt?.kind == .assistant, "the minutes wait for the answer about the question")
        try rig.answer(false)
        #expect(rig.consent.prompt?.kind == .minutes && rig.consent.prompt?.providers == ["Anthropic"])
        #expect(rig.sentToWorker.isEmpty)
        try rig.answer(true)
        #expect(rig.sentToWorker == ["minutes.refresh"])
    }

    @Test func anAutomaticTakeoverToANewCompanyStopsAndAsks() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        try rig.runNotes()
        rig.worker.onClosed?("gone")
        try await rig.serverSends(AISendRig.room(captions: AISendRig.sarvam))
        try await rig.connect()
        rig.session("takeover_needed", controller: "me")
        #expect(rig.worker.sent.isEmpty)
        #expect(rig.consent.prompt(on: .stage)?.providers == ["Sarvam", "OpenAI"])
        try rig.answer(false)
        #expect(rig.worker.sent.isEmpty && rig.viewModel.transcriptState.phase == .takeoverNeeded)
        rig.viewModel.startTranscription()
        try rig.answer(true)
        #expect(rig.worker.sent == ["session.takeover"])
    }

    @Test func anAutomaticTakeoverToAnAgreedCompanyIsSilent() async throws {
        let rig = AISendRig(notes: ["OpenAI", "Sarvam"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        try rig.runNotes()
        rig.worker.onClosed?("gone")
        try await rig.serverSends(AISendRig.room(captions: AISendRig.sarvam))
        try await rig.connect()
        rig.session("takeover_needed", controller: "me")
        #expect(rig.worker.sent == ["session.takeover"] && rig.consent.prompt == nil)
    }

    @Test func onlyTheNotesThisPhoneStartedAreTakenOverByItself() async throws {
        for whose in ["mine", "bob"] {
            let rig = AISendRig(notes: ["OpenAI"])
            try await rig.connect()
            try await rig.serverSends(AISendRig.room())
            rig.viewModel.startTranscription()
            let mine = try #require(rig.worker.messages.first?["requestId"] as? String)
            if whose == "bob" { rig.say(["type": "error", "message": "Transcript is already controlled.", "requestId": mine]) }
            let running = whose == "mine" ? mine : "bobs-start"
            rig.session("live", controller: whose, startedAt: 1_000, requestId: running)
            rig.worker.onClosed?("gone")
            try await rig.connect()
            rig.session("takeover_needed", controller: whose, startedAt: 1_000, requestId: running)
            #expect(rig.worker.sent == (whose == "mine" ? ["session.takeover"] : []), "\(whose)")
        }
    }

    @Test func anAutomaticTakeoverWaitsForTheSettingsOfTheNewConnection() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        try rig.runNotes()
        rig.worker.onClosed?("gone")
        rig.viewModel.socketManager.onReconnecting?(1)
        #expect(await settle { rig.viewModel.state.connectionState == .reconnecting })
        try await rig.connect()
        rig.session("takeover_needed", controller: "me")
        #expect(rig.worker.sent.isEmpty && rig.consent.prompt == nil, "the host may have changed the room meanwhile")
        try await rig.serverSends(AISendRig.room(assistant: AISendRig.claude))
        #expect(rig.worker.sent == ["session.takeover"])
    }

    @Test func aHeldTakeoverIsDroppedWhenSomebodyElseTookOver() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        try rig.runNotes()
        rig.worker.onClosed?("gone")
        try await rig.serverSends(AISendRig.room(captions: AISendRig.sarvam))
        try await rig.connect()
        rig.session("takeover_needed", controller: "me")
        #expect(rig.consent.prompt != nil)
        rig.session("live", captions: AISendRig.sarvam, controller: "bob")
        #expect(rig.consent.prompt == nil && rig.worker.sent.isEmpty)
    }

    @Test func aStartThatWaitedForItsConnectionIsCheckedWhenItIsSent() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        rig.worker.onClosed?("gone")
        rig.viewModel.startTranscription()
        rig.consent.applyRoom(try AISendRig.room(captions: AISendRig.sarvam))
        try await rig.connect()
        #expect(rig.consent.prompt?.providers == ["Sarvam", "OpenAI"] && rig.sentToWorker.isEmpty)
        try rig.answer(true)
        #expect(rig.sentToWorker == ["session.start"])
    }

    @Test func theAudioRelayStartsOnlyForACaptionCompanyThePersonAgreedTo() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        rig.viewModel.startTranscription()
        #expect(rig.worker.sent == ["session.start"])
        rig.session("live", captions: AISendRig.sarvam, controller: "me")
        rig.say(["type": "sfu.relayStartToken", "token": "relay-1", "automatic": false])
        #expect(await settle { rig.consent.prompt != nil })
        #expect(rig.consent.prompt?.providers == ["Sarvam"] && rig.viewModel.socketManager.testRelayTokens.isEmpty)
        try rig.answer(true)
        #expect(await settle { rig.viewModel.socketManager.testRelayTokens.first == "relay-1" })
    }

    @Test func aLostSettingsReplyIsAskedForAgain() async throws {
        let rig = AISendRig()
        let room = try AISendRig.room(assistant: AISendRig.claude)
        var asked = 0
        rig.viewModel.socketManager.testRoomAI = {
            asked += 1
            if asked == 1 { throw CancellationError() }
            return room
        }
        #expect(await settle { rig.consent.room == room })
        #expect(asked == 2)
    }
}
#endif
