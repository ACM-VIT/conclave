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

    @Test func anAnswerIsReadAtOnceAndReportedOnlyOnceTheServerHasIt() async throws {
        try await AssistantWire.install()
        for isRecap in [true, false] {
            for posted in [true, false, nil] {
                let rig = AISendRig(assistant: ["OpenAI"])
                try await rig.serverSends(AISendRig.room())
                rig.viewModel.chat.openPanel()
                let socket = rig.viewModel.socketManager
                var isHeld = true
                var hasAnswered = false
                socket.testAnswerIsPosted = {
                    _ = await settle { !isHeld }
                    defer { hasAnswered = true }
                    guard let posted else { throw CancellationError() }
                    return posted
                }
                if isRecap {
                    #expect(rig.viewModel.controls.onRecap?(.postOnly) == true)
                } else {
                    #expect(rig.viewModel.chat.send(text: "@Conclave when do we ship?") == .dispatched)
                }
                #expect(await settle { socket.testPostedAnswers.count == 1 })
                let answer = rig.viewModel.chat.rows.entry(for: try #require(socket.testPostedAnswers.first).id)
                #expect(answer.assistant?.state == .done && answer.row.plainText == "Done.")
                #expect(!answer.row.canReport, "the server has nothing to report yet")
                isHeld = false
                #expect(await settle { hasAnswered })
                #expect(await settle(floor: .milliseconds(100), turns: 200) { answer.row.canReport } == (posted == true),
                        "recap \(isRecap), posted \(String(describing: posted))")
                #expect(!socket.testRelayedAnswers.contains { $0.done }, "each one is sent once")
            }
        }
    }

    @Test func anAnswerTheServerSendsBackCanBeReportedAfterALostConfirmation() async throws {
        try await AssistantWire.install()
        let rig = AISendRig(assistant: ["OpenAI"])
        try await rig.serverSends(AISendRig.room())
        rig.viewModel.chat.openPanel()
        let socket = rig.viewModel.socketManager
        socket.testAnswerIsPosted = { throw CancellationError() }
        #expect(rig.viewModel.chat.send(text: "@Conclave when do we ship?") == .dispatched)
        #expect(await settle { socket.testPostedAnswers.count == 1 })
        let id = try #require(socket.testPostedAnswers.first).id
        #expect(!rig.viewModel.chat.rows.entry(for: id).row.canReport)
        let saved = #"{"roomId":"room-a","messages":[{"id":"\#(id)","userId":"conclave-assistant","content":"Done.","timestamp":1}]}"#
        rig.viewModel.applyChatHistorySnapshot(try JSONDecoder().decode(ChatHistorySnapshotNotification.self, from: Data(saved.utf8)))
        #expect(rig.viewModel.chat.rows.entry(for: id).row.canReport)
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

    private static let taps: [(tap: String, notes: String, sends: String, perform: @MainActor (MeetingViewModel) -> Void)] = [
        ("resume", "paused", "session.resume", { _ = $0.shell.transcript.resume() }),
        ("minutes", "live", "minutes.refresh", { _ = $0.shell.transcript.refreshMinutes() }),
        ("question", "live", "qa.ask", { _ = $0.askTranscript("What did we decide?") }),
        ("start", "idle", "session.start", { $0.startTranscription() }),
        ("takeover", "takeover_needed", "session.takeover", { $0.startTranscription() }),
    ]

    private func tapped(_ perform: (MeetingViewModel) -> Void, notes: String) async throws -> AISendRig {
        let rig = AISendRig(notes: ["OpenAI"], assistant: ["OpenAI"])
        rig.consent.sleep = { _ in try? await Task.sleep(for: .seconds(3_600)) }
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        rig.session(notes)
        rig.viewModel.shell.transcript.panelDidOpen(destination: .none)
        rig.viewModel.socketManager.onDisconnected?("transport close")
        try #require(await settle { rig.viewModel.state.connectionState == .reconnecting })
        perform(rig.viewModel)
        #expect(rig.worker.sent.isEmpty, "nobody knows the company yet")
        return rig
    }

    @Test func aTapInTheNotesPanelGoesOutWhenTheRoomSettingsReturnWhileThePanelIsOpen() async throws {
        for tap in Self.taps {
            let rig = try await tapped(tap.perform, notes: tap.notes)
            try await rig.serverSends(AISendRig.room(assistant: AISendRig.claude))
            #expect(rig.worker.sent == [tap.sends], "\(tap.tap)")
        }
    }

    @Test func aTapInTheNotesPanelEndsWithThePanel() async throws {
        for tap in Self.taps {
            let rig = try await tapped(tap.perform, notes: tap.notes)
            rig.viewModel.shell.transcript.panelDidClose()
            try await rig.serverSends(AISendRig.room(assistant: AISendRig.claude))
            #expect(rig.worker.sent.isEmpty && rig.consent.prompt == nil, "\(tap.tap)")
        }
    }

    @Test func aTapInTheNotesPanelEndsAfterTenSeconds() async throws {
        for tap in Self.taps {
            var waits: [Double] = []
            var isOver = false
            let rig = try await tapped({ viewModel in
                viewModel.shell.aiConsent.sleep = { millis in
                    waits.append(millis)
                    _ = await settle { isOver }
                }
                tap.perform(viewModel)
            }, notes: tap.notes)
            #expect(await settle { !waits.isEmpty }, "\(tap.tap)")
            isOver = true
            _ = await settle(floor: .milliseconds(50), turns: 100) { false }
            try await rig.serverSends(AISendRig.room(assistant: AISendRig.claude))
            #expect(waits == [10_000] && rig.worker.sent.isEmpty, "\(tap.tap)")
        }
    }

    @Test func aRefusalThatComesAfterThePanelClosedIsAskedOnTheStage() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        rig.session("paused")
        rig.viewModel.shell.transcript.panelDidOpen(destination: .none)
        #expect(rig.viewModel.shell.transcript.resume() && rig.worker.sent == ["session.resume"])
        rig.viewModel.shell.transcript.panelDidClose()
        rig.say(["type": "consent.required", "code": "ai_consent_required", "companies": ["anthropic"], "request": "session.resume",
                 "notesStartedAt": NSNull()])
        #expect(rig.consent.prompt(on: .stage)?.providers == ["Anthropic"])
    }

    @Test func aChatQuestionThatOutwaitsTheRoomSettingsFailsAndIsNotSentLater() async throws {
        try await AssistantWire.install()
        for isRecap in [false, true] {
            let rig = AISendRig(assistant: ["OpenAI"])
            var isOver = false
            rig.consent.sleep = { _ in _ = await settle { isOver } }
            rig.viewModel.chat.openPanel()
            let recap = rig.viewModel.recapCoordinator
            let question = "outwaits-" + UUID().uuidString
            if isRecap {
                #expect(rig.viewModel.controls.onRecap?(.postAndEnd) == true)
            } else {
                rig.viewModel.sendChatMessage("@Conclave " + question)
            }
            let sent = isRecap ? recap.requestedAnswerId : question
            #expect(await settle { rig.viewModel.state.chatMessages.count == 2 }, "the answer waits in its row")
            let answer = rig.viewModel.chat.rows.entry(for: try #require(rig.viewModel.state.chatMessages.last).id)
            #expect(answer.assistant?.state == .thinking)
            isOver = true
            #expect(await settle { answer.assistant?.canRetry == true }, "recap \(isRecap)")
            #expect(recap.endCount == 0 && recap.phase == (isRecap ? .failed : .idle))
            try await rig.serverSends(AISendRig.room())
            #expect(await !settle(floor: .milliseconds(100), turns: 200) { !AssistantWire.bodies(with: sent).isEmpty })
        }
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

    @Test func aRejoinWithoutADisconnectAsksForTheRoomSettingsAgain() async throws {
        let call = RejoinHarness()
        call.viewModel.socketManager.testRoomAI = { throw CancellationError() }
        #expect(await call.join())
        call.viewModel.shell.aiConsent.applyRoom(try AISendRig.room())
        #expect(call.viewModel.shell.aiConsent.knowsRoom)
        await call.viewModel.forceRejoinWithFreshToken()
        #expect(!call.viewModel.shell.aiConsent.knowsRoom)
        await call.finish()
    }

    @Test func anAutomaticTakeoverWaitsForTheSettingsOfTheNewConnection() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        try rig.runNotes()
        rig.worker.onClosed?("gone")
        rig.viewModel.socketManager.onDisconnected?("transport close")
        #expect(await settle { rig.viewModel.state.connectionState == .reconnecting })
        try await rig.connect()
        rig.consent.sleep = { _ in }
        rig.viewModel.shell.transcript.panelDidOpen(destination: .none)
        rig.session("takeover_needed", controller: "me")
        #expect(rig.worker.sent.isEmpty && rig.consent.prompt == nil, "the host may have changed the room meanwhile")
        rig.viewModel.shell.transcript.panelDidClose()
        _ = await settle(floor: .milliseconds(50), turns: 100) { false }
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
