#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct StoppedNotesTests {
    private static let firstNotes = 1_766_500_000_000.0
    private static let laterNotes = 1_766_500_900_000.0

    private func call() async throws -> AISendRig {
        let rig = AISendRig(notes: ["OpenAI"], assistant: ["OpenAI"])
        try await rig.connect()
        rig.viewModel.transcriptState.setRelay(.available)
        try await rig.serverSends(AISendRig.room())
        rig.viewModel.shell.transcript.apply(rig.viewModel.makeTranscriptInputs())
        return rig
    }

    private func segment(_ id: String, _ sequence: Int, _ text: String) -> [String: Any] {
        ["itemId": id, "sequence": sequence, "speakerUserId": "avery", "speakerDisplayName": "Avery", "text": text,
         "startMs": Self.firstNotes + Double(sequence) * 1_000.0, "isFinal": true]
    }

    private func hears(_ rig: AISendRig, _ id: String, _ sequence: Int, _ text: String) {
        rig.say(["type": "segment.final", "segment": segment(id, sequence, text)])
    }

    private func isHearing(_ rig: AISendRig, _ id: String, _ sequence: Int, _ text: String) {
        rig.say(["type": "segment.delta", "delta": ["itemId": id, "sequence": sequence, "text": text, "startMs": Self.firstNotes,
                                                    "speaker": ["userId": "avery", "displayName": "Avery"]]])
    }

    private func minutes(_ summary: String) -> [String: Any] {
        ["summary": summary, "topics": [], "decisions": [], "actionItems": [], "openQuestions": [], "followUps": [], "updatedAt": 5.0]
    }

    private func session(_ status: String, startedAt: Double?, controller: String) -> [String: Any] {
        ["status": status, "transcriptModel": AISendRig.openAITranscribe, "qaModel": AISendRig.gpt,
         "controller": startedAt == nil ? NSNull() : ["userId": controller, "displayName": controller],
         "startedAt": startedAt ?? NSNull(), "error": NSNull()]
    }

    private func state(_ rig: AISendRig, _ status: String, startedAt: Double?, controller: String = "bob") {
        rig.say(["type": "session.state", "session": session(status, startedAt: startedAt, controller: controller)])
    }

    private func snapshot(_ rig: AISendRig, _ status: String, startedAt: Double?, segments: [[String: Any]] = [], summary: String = "",
                          controller: String = "bob") {
        rig.say(["type": "snapshot", "session": session(status, startedAt: startedAt, controller: controller), "segments": segments,
                 "partials": [], "minutes": minutes(summary), "minutesStatus": "idle"])
    }

    private func stop(_ rig: AISendRig) { snapshot(rig, "idle", startedAt: nil) }

    private func shown(_ rig: AISendRig) -> [String] {
        let feed = rig.viewModel.shell.transcript.feed
        return feed.rowIds.map { feed.row($0).text }
    }

    private func exported(_ rig: AISendRig) -> String {
        let labels = TranscriptExportLabels(title: "T", summary: "Summary", topics: "", decisions: "", actionItems: "", openQuestions: "",
                                            followUps: "", transcript: "Transcript", speaker: "Speaker")
        return rig.viewModel.shell.transcript.copyText(labels: labels, timeLabel: { _ in "10:41" })
    }

    private func notesWithWords(controller: String = "bob") async throws -> AISendRig {
        let rig = try await call()
        snapshot(rig, "live", startedAt: Self.firstNotes, segments: [segment("a", 4, "Ship on Friday.")], controller: controller)
        rig.say(["type": "minutes.updated", "minutes": minutes("The team ships on Friday.")])
        rig.say(["type": "minutes.status", "status": "generating"])
        return rig
    }

    private func dropsTheConnection(_ rig: AISendRig) async throws {
        rig.worker.onClosed?(nil)
        try await rig.connect()
    }

    @Test(arguments: ["me", "bob"]) func theWordsAndMinutesStayAfterAStop(controller: String) async throws {
        let rig = try await notesWithWords(controller: controller)
        let transcript = rig.viewModel.shell.transcript
        isHearing(rig, "b", 5, "And the deck")
        stop(rig)
        #expect(transcript.snapshot.phase == .ended && transcript.snapshot.body == .content && transcript.snapshot.status == .ended)
        #expect(shown(rig) == ["Ship on Friday. And the deck"])
        #expect(transcript.minutes.summary == "The team ships on Friday." && !transcript.snapshot.minutesUpdating)
        #expect(transcript.snapshot.hasContent && transcript.snapshot.offersStart)
        #expect(exported(rig) == """
        # T

        ## Summary

        The team ships on Friday.

        ## Transcript

        - 10:41 Avery: Ship on Friday.
        - 10:41 Avery: And the deck
        """, "the line that was still open is part of the copy")
    }

    @Test func whatNeedsTheServersCopyIsGoneAndNoCompanyGetsTheKeptWords() async throws {
        try await AssistantWire.install()
        let rig = try await notesWithWords()
        let transcript = rig.viewModel.shell.transcript
        transcript.select(.ask)
        stop(rig)
        #expect(transcript.snapshot.tabs == [.transcript, .minutes] && transcript.tab == .transcript)
        #expect(!transcript.snapshot.offersRecapToChat && !rig.viewModel.makeRecapControlsState().offersRecap)
        #expect(!transcript.snapshot.canRefreshMinutes && !transcript.askQuestion("What did we decide?"))
        let question = "kept-" + UUID().uuidString
        #expect(rig.viewModel.chat.send(text: "@Conclave " + question) == .dispatched)
        #expect(await settle { AssistantWire.bodies(with: question).count == 1 })
        #expect(AssistantWire.bodies(with: question).allSatisfy { !$0.contains("Friday") })
        #expect(rig.worker.sent.isEmpty)
    }

    @Test func anOpenQuestionFailsWithTheStopAndOffersNoRetry() async throws {
        let rig = try await notesWithWords()
        let transcript = rig.viewModel.shell.transcript
        #expect(transcript.askQuestion("When do we ship?"))
        let id = try #require(transcript.ask.rowIds.first)
        #expect(transcript.ask.row(id).state == .thinking)
        stop(rig)
        #expect(transcript.snapshot.tabs == [.transcript, .ask, .minutes], "the question stays readable")
        #expect(transcript.ask.row(id).state == .error && !AskRowPolicy.offersRetry(.error, phase: transcript.snapshot.phase))
        #expect(!transcript.retryAsk(rowId: id) && rig.worker.sent == ["qa.ask"])
    }

    @Test func anAnswerThatTheStopCutsOffStaysReadable() async throws {
        let rig = try await notesWithWords()
        let transcript = rig.viewModel.shell.transcript
        #expect(transcript.askQuestion("When do we ship?"))
        let id = try #require(transcript.ask.rowIds.first)
        rig.say(["type": "qa.delta", "id": id, "question": "When do we ship?", "delta": "On Fri", "answer": "On Fri"])
        #expect(transcript.ask.row(id).state == .streaming)
        stop(rig)
        let row = transcript.ask.row(id)
        #expect(row.state == .error && row.answerText == "On Fri" && !row.blocks.isEmpty)
    }

    @Test(arguments: ["qa.delta", "qa.final"]) func anAnswerThatComesAfterTheStopChangesNothing(type: String) async throws {
        let rig = try await notesWithWords()
        let transcript = rig.viewModel.shell.transcript
        #expect(transcript.askQuestion("When do we ship?"))
        let id = try #require(transcript.ask.rowIds.first)
        stop(rig)
        rig.say(["type": type, "id": id, "question": "When do we ship?", "answer": "There is no transcript.", "status": "done"])
        #expect(transcript.ask.row(id).state == .error && transcript.ask.row(id).answerText.isEmpty)
    }

    @Test func startAfterNotesOnTypedKeysAsksForTheKeyAgain() async throws {
        let rig = try await notesWithWords(controller: "me")
        let transcript = rig.viewModel.shell.transcript
        transcript.panelDidOpen(destination: .transcriptLive)
        rig.say(["type": "session.state", "session": session("idle", startedAt: nil, controller: "me"),
                 "globalProviderKeysAvailable": ["openai": false, "sarvam": false]])
        #expect(transcript.snapshot.body == .content && transcript.canRestart && transcript.restartOptions == nil)

        transcript.restart()
        #expect(transcript.snapshot.body == .startCard && transcript.snapshot.offersStart && rig.worker.sent.isEmpty)
        #expect(transcript.snapshot.hasContent, "the copy stays in the menu while the form is open")
        transcript.panelDidClose()
        #expect(transcript.snapshot.body == .content && shown(rig) == ["Ship on Friday."])

        transcript.restart()
        #expect(transcript.start(options: TranscriptStartOptions(apiKey: "sk", assistantApiKey: nil, transcriptModel: AISendRig.openAITranscribe,
                                                                 qaModel: AISendRig.gpt)))
        rig.say(["type": "error", "message": "That key does not work."])
        #expect(transcript.snapshot.body == .startCard, "a refused key can be typed again")
        state(rig, "starting", startedAt: Self.laterNotes, controller: "me")
        #expect(transcript.snapshot.body == .content && shown(rig).isEmpty)
        state(rig, "live", startedAt: Self.laterNotes, controller: "me")
        hears(rig, "n", 1, "A new topic.")
        stop(rig)
        #expect(transcript.snapshot.body == .content && shown(rig) == ["A new topic."], "the next stop shows the notes, not the form")
    }

    @Test func startWithARoomKeyStartsAtOnce() async throws {
        let rig = try await notesWithWords()
        let transcript = rig.viewModel.shell.transcript
        rig.say(["type": "session.state", "session": session("idle", startedAt: nil, controller: "me"),
                 "globalProviderKeysAvailable": ["openai": true, "sarvam": false]])
        transcript.restart()
        #expect(transcript.snapshot.body == .content && rig.worker.sent == ["session.start"])
    }

    @Test func aStopWhileThisPhoneWasOfflineKeepsItsCopy() async throws {
        let rig = try await notesWithWords()
        try await dropsTheConnection(rig)
        stop(rig)
        #expect(rig.viewModel.shell.transcript.snapshot.phase == .ended && shown(rig) == ["Ship on Friday."])
        try await dropsTheConnection(rig)
        stop(rig)
        #expect(shown(rig) == ["Ship on Friday."], "another reconnect to ended notes changes nothing")
    }

    @Test func newNotesStartEmptyAndNothingOldComesBack() async throws {
        let rig = try await notesWithWords()
        let transcript = rig.viewModel.shell.transcript
        #expect(transcript.askQuestion("When do we ship?"))
        let question = try #require(rig.worker.messages.last?["id"] as? String)
        rig.say(["type": "qa.final", "id": question, "question": "When do we ship?", "answer": "On Friday.", "status": "done"])
        stop(rig)
        hears(rig, "late", 6, "Too late.")
        rig.say(["type": "minutes.updated", "minutes": minutes("Too late.")])
        #expect(shown(rig) == ["Ship on Friday."] && transcript.minutes.summary == "The team ships on Friday.")

        state(rig, "starting", startedAt: Self.laterNotes)
        #expect(shown(rig).isEmpty && !transcript.minutes.hasContent && !transcript.snapshot.hasContent && transcript.ask.isEmpty)
        rig.say(["type": "qa.final", "id": question, "question": "When do we ship?", "answer": "On Friday.", "status": "done"])
        #expect(transcript.ask.isEmpty)
        var captions: [String] = []
        rig.viewModel.transcriptState.onCaptionChanged = { captions.append($0.text) }
        state(rig, "live", startedAt: Self.laterNotes)
        hears(rig, "a", 1, "A new topic.")
        #expect(shown(rig) == ["A new topic."] && captions == ["A new topic."])
    }

    @Test func aMissingStartTimeMeansTheSameNotesOnlyWhileTheyRun() async throws {
        let rig = try await notesWithWords()
        state(rig, "live", startedAt: nil)
        #expect(shown(rig) == ["Ship on Friday."])
        stop(rig)
        #expect(shown(rig) == ["Ship on Friday."])
        state(rig, "starting", startedAt: nil)
        #expect(shown(rig).isEmpty && !rig.viewModel.shell.transcript.minutes.hasContent)
        hears(rig, "s-undated", 1, "Hire a designer.")
        #expect(shown(rig) == ["Hire a designer."])
        stop(rig)
        #expect(shown(rig) == ["Hire a designer."])
        state(rig, "starting", startedAt: nil)
        #expect(shown(rig).isEmpty)
    }

    @Test func aRefusedStartLeavesTheCopy() async throws {
        let rig = try await notesWithWords()
        let transcript = rig.viewModel.shell.transcript
        transcript.panelDidOpen(destination: .transcriptLive)
        stop(rig)
        #expect(transcript.start(options: TranscriptStartOptions()) && rig.worker.sent == ["session.start"])
        rig.say(["type": "error", "message": "Add a key."])
        #expect(shown(rig) == ["Ship on Friday."] && transcript.snapshot.hasContent)
    }

    @Test func otherNotesThatStartedWhileThisPhoneWasOfflineReplaceTheCopy() async throws {
        let rig = try await notesWithWords()
        try await dropsTheConnection(rig)
        snapshot(rig, "live", startedAt: Self.laterNotes, segments: [segment("z", 1, "A new topic.")])
        #expect(shown(rig) == ["A new topic."] && !rig.viewModel.shell.transcript.minutes.hasContent)
    }

    @Test func aTakeoverGoesOnWithTheSameWords() async throws {
        let rig = try await notesWithWords()
        for status in ["takeover_needed", "starting", "live"] { state(rig, status, startedAt: Self.firstNotes, controller: "cara") }
        hears(rig, "b", 5, "And the deck.")
        #expect(shown(rig) == ["Ship on Friday. And the deck."])
        #expect(rig.viewModel.shell.transcript.minutes.summary == "The team ships on Friday.")
    }

    @Test func somebodyWhoJoinsAfterTheStopSeesNothing() async throws {
        let rig = try await call()
        stop(rig)
        let snapshot = rig.viewModel.shell.transcript.snapshot
        #expect(snapshot.phase == .idle && snapshot.body == .startCard && !snapshot.hasContent && shown(rig).isEmpty)
    }

    @Test func notesThatEndWithoutAWordShowTheStartPage() async throws {
        let rig = try await call()
        snapshot(rig, "live", startedAt: Self.firstNotes)
        #expect(rig.viewModel.shell.transcript.snapshot.body == .content)
        stop(rig)
        #expect(rig.viewModel.shell.transcript.snapshot.phase == .ended && rig.viewModel.shell.transcript.snapshot.body == .startCard)
    }

    @Test func theCopyGoesWithTheRoomAndWithTheCall() async throws {
        let moved = try await notesWithWords()
        stop(moved)
        moved.viewModel.socketManager.testTranscriptToken = TranscriptTokenResponse(
            roomId: "room-b", workerUrl: "http://127.0.0.1:9", token: "t", expiresAt: 0,
            capabilities: TranscriptTokenCapabilities(start: true, takeover: true, stop: true, ask: true, relayAudio: false))
        try await dropsTheConnection(moved)
        stop(moved)
        #expect(shown(moved).isEmpty && !moved.viewModel.transcriptState.hasContent)

        let left = try await notesWithWords()
        stop(left)
        await left.viewModel.cleanup()
        #expect(shown(left).isEmpty && !left.viewModel.transcriptState.hasContent && left.viewModel.transcriptState.notes == .none)
    }
}
#endif
