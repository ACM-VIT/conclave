#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct AIHeldMessageTests {
    @MainActor
    private final class Chat {
        let consent: AIConsentPresenter
        let presenter: ChatPresenter
        let key = ChatComposerPolicy.draftKey(roomId: "room-a", privateToUserId: "")
        private(set) var sent: [ChatCommandRequest] = []

        init(agreed: Bool = false) {
            consent = AIConsentPresenter(defaults: agreed ? AIConsentFixtures.acceptedDefaults() : IsolatedDefaults.make())
            consent.sleep = { _ in try? await Task.sleep(for: .seconds(3_600)) }
            presenter = ChatPoliciesTests.presenter(ChatPoliciesTests.inputs([ChatPoliciesTests.peer("s-1", "Ship it?", at: 0),
                                                                              ChatPoliciesTests.peer("s-2", "Lunch?", at: 1)]),
                                                    aiConsent: consent)
            presenter.onCommand = { [weak self] in self?.sent.append($0) }
        }

        var texts: [String] { sent.map(\.text) }

        func answer(_ accepted: Bool) throws {
            let id = try #require(consent.prompt).id
            if accepted { consent.accept(id: id) } else { consent.cancel(id: id) }
        }

        func takeBack(into draft: String = "") -> String { presenter.takeReturnedMessage(draft: draft, key: key) }
    }

    private func room(captions: String = "gpt-4o-transcribe", text: String = "gpt-5.4-mini") throws -> RoomAIState {
        let json = #"{"features":{"transcription":{"model":"\#(captions)"},"minutes":{"model":"\#(text)"},"questions":{"model":"\#(text)"},"assistant":{"model":"\#(text)"}}}"#
        return try JSONDecoder().decode(RoomAIState.self, from: Data(json.utf8))
    }

    @Test func sendFixesTheTextAndTheReplyAndLeavesTheComposerFree() throws {
        let chat = Chat()
        chat.presenter.beginReply(rowId: "s-1")
        #expect(chat.presenter.send(text: "@Conclave first") == .held)
        #expect(chat.presenter.composer.reply == nil, "the composer is free for the next message")
        chat.presenter.beginReply(rowId: "s-2")
        #expect(chat.presenter.send(text: "to everyone") == .dispatched)
        chat.presenter.beginReply(rowId: "s-2")
        chat.consent.applyRoom(try room())
        try chat.answer(true)
        #expect(chat.texts == ["to everyone", "@Conclave first"])
        #expect(chat.sent.last?.messageId == "s-1", "the answer to the sheet sends what was on the screen at the tap")
        #expect(chat.presenter.composer.reply?.messageId == "s-2" && chat.presenter.returnedMessage == nil)
    }

    @Test func aNoGivesTheMessageBackToAnEmptyComposer() throws {
        let chat = Chat()
        chat.consent.applyRoom(try room())
        chat.presenter.beginReply(rowId: "s-1")
        #expect(chat.presenter.send(text: "@Conclave first") == .held)
        try chat.answer(false)
        #expect(chat.sent.isEmpty && chat.takeBack() == "@Conclave first")
        #expect(chat.presenter.composer.reply?.messageId == "s-1")
        #expect(chat.takeBack().isEmpty, "once")
    }

    @Test func aNewDraftIsNeverReplaced() throws {
        for writes in ["text", "reply"] {
            let chat = Chat()
            chat.consent.applyRoom(try room())
            #expect(chat.presenter.send(text: "@Conclave first") == .held)
            if writes == "reply" { chat.presenter.beginReply(rowId: "s-2") }
            try chat.answer(false)
            #expect(chat.takeBack(into: writes == "text" ? "next" : "").isEmpty, "\(writes)")
            #expect(chat.takeBack().isEmpty && chat.sent.isEmpty)
        }
    }

    @Test func everyQuestionThatWaitsIsSentOnceAndInOrder() throws {
        let chat = Chat()
        #expect(chat.presenter.send(text: "@Conclave one") == .held)
        #expect(chat.presenter.send(text: "@Conclave two") == .held)
        chat.consent.applyRoom(try room())
        #expect(chat.consent.prompt(on: .chat)?.providers == ["OpenAI"] && chat.sent.isEmpty)
        try chat.answer(true)
        #expect(chat.texts == ["@Conclave one", "@Conclave two"] && chat.consent.prompt == nil)
    }

    @Test func oneNoAnswersEveryQuestionForTheSameCompany() throws {
        let chat = Chat()
        #expect(chat.presenter.send(text: "@Conclave one") == .held)
        #expect(chat.presenter.send(text: "@Conclave two") == .held)
        chat.consent.applyRoom(try room())
        try chat.answer(false)
        #expect(chat.consent.prompt == nil && chat.sent.isEmpty && chat.takeBack() == "@Conclave one")
    }

    @Test func aMessageThatNobodyAnswersComesBack() async throws {
        let late = Chat(agreed: true)
        late.consent.sleep = { _ in }
        #expect(late.presenter.send(text: "@Conclave late") == .held)
        #expect(await settle { late.presenter.returnedMessage != nil })
        late.consent.applyRoom(try room())
        #expect(late.sent.isEmpty && late.takeBack() == "@Conclave late", "ten seconds without the room settings")

        let closed = Chat()
        closed.consent.applyRoom(try room())
        #expect(closed.presenter.send(text: "@Conclave closed") == .held)
        closed.consent.hostDidClose(.chat)
        #expect(closed.takeBack() == "@Conclave closed", "the panel closed")

        let locked = Chat()
        locked.consent.applyRoom(try room())
        #expect(locked.presenter.send(text: "@Conclave locked") == .held)
        locked.presenter.apply(ChatPoliciesTests.inputs([], gate: .locked, isLocked: true), change: .gate)
        try locked.answer(true)
        #expect(locked.sent.isEmpty && locked.takeBack() == "@Conclave locked", "the host locked the chat meanwhile")
    }

    @Test func aMessageFromAnotherModeWaitsInItsOwnDraft() throws {
        let chat = Chat()
        chat.consent.applyRoom(try room())
        #expect(chat.presenter.send(text: "@Conclave first") == .held)
        chat.presenter.setPrivateTo(userId: ChatPoliciesTests.avery)
        try chat.answer(false)
        #expect(chat.presenter.takeReturnedMessage(draft: "", key: chat.presenter.composer.draftKey).isEmpty)
        #expect(chat.presenter.drafts.text(for: chat.key) == "@Conclave first")
    }

    @Test func aMessageDoesNotFollowThePersonIntoTheNextMeeting() throws {
        let chat = Chat()
        chat.consent.applyRoom(try room())
        #expect(chat.presenter.send(text: "@Conclave first") == .held)
        chat.presenter.reset()
        chat.consent.reset()
        #expect(chat.presenter.returnedMessage == nil && chat.sent.isEmpty)
    }

    @Test func aSecondSheetWaitsForTheFirst() throws {
        let chat = Chat()
        chat.consent.applyRoom(try room(captions: "saaras:v3"))
        #expect(chat.presenter.send(text: "@Conclave first") == .held)
        var started = 0
        #expect(!chat.consent.allowsLiveNotes(options: TranscriptStartOptions(), host: nil, proceed: { started += 1 }))
        #expect(chat.consent.prompt?.kind == .assistant, "a takeover after a reconnect does not close an open question")
        try chat.answer(true)
        #expect(chat.texts == ["@Conclave first"] && chat.consent.prompt?.kind == .liveNotes && started == 0)
        try chat.answer(true)
        #expect(started == 1 && chat.consent.prompt == nil)
    }

    @Test func aQuestionAboutTheNotesIsFixedAtTheTapToo() throws {
        let gate = AIConsentPresenter(defaults: IsolatedDefaults.make())
        gate.applyRoom(AIConsentFixtures.room)
        let driver = TranscriptFixtureDriver(fixture: .ask, presenter: TranscriptPresenter(aiConsent: gate))
        let transcript = driver.presenter
        var asked: [String] = []
        transcript.onCommand = { asked.append($0.text); return true }
        transcript.drafts.ask = "What did we decide?"
        #expect(transcript.askQuestion(transcript.drafts.ask), "the composer gives the question away")
        #expect(transcript.drafts.ask.isEmpty && asked.isEmpty)
        transcript.drafts.ask = "And who"
        gate.accept(id: try #require(gate.prompt(on: .transcript)).id)
        #expect(asked == ["What did we decide?"] && transcript.drafts.ask == "And who" && transcript.askReturns == 0)
    }

    @Test func aRefusedQuestionAboutTheNotesComesBackOnlyToAnEmptyComposer() throws {
        for next in ["", "And who"] {
            let gate = AIConsentPresenter(defaults: IsolatedDefaults.make())
            gate.applyRoom(AIConsentFixtures.room)
            let transcript = TranscriptFixtureDriver(fixture: .ask, presenter: TranscriptPresenter(aiConsent: gate)).presenter
            transcript.onCommand = { _ in Issue.record("nobody said yes"); return true }
            _ = transcript.askQuestion("What did we decide?")
            transcript.drafts.ask = next
            gate.cancel(id: try #require(gate.prompt(on: .transcript)).id)
            #expect(transcript.drafts.ask == (next.isEmpty ? "What did we decide?" : next))
            #expect(transcript.askReturns == (next.isEmpty ? 1 : 0))
        }
    }

    @Test func aSuggestedQuestionIsAskedOnceAndLeavesTheComposerAlone() throws {
        for draft in ["", "And who"] {
            let gate = AIConsentPresenter(defaults: IsolatedDefaults.make())
            gate.applyRoom(AIConsentFixtures.room)
            let transcript = TranscriptFixtureDriver(fixture: .liveController, presenter: TranscriptPresenter(aiConsent: gate)).presenter
            var asked: [String] = []
            transcript.onCommand = { asked.append($0.text); return true }
            transcript.drafts.ask = draft
            transcript.askSuggestion("Summarize the discussion")
            gate.cancel(id: try #require(gate.prompt(on: .transcript)).id)
            #expect(asked.isEmpty && transcript.drafts.ask == draft && transcript.askReturns == 0)
            transcript.askSuggestion("Summarize the discussion")
            transcript.askSuggestion("Summarize the discussion")
            transcript.askSuggestion("What are the action items?")
            gate.accept(id: try #require(gate.prompt(on: .transcript)).id)
            #expect(asked == ["What are the action items?"] && gate.prompt(on: .transcript) == nil)
            #expect(transcript.drafts.ask == draft && transcript.askReturns == 0)
        }
    }

    @Test func aStartNeverGoesToACompanyThePersonDidNotAgreeTo() throws {
        let gate = AIConsentPresenter(defaults: IsolatedDefaults.make())
        let keys = RoomAIPresenter()
        let openAI = try AISendRig.room()
        gate.applyRoom(openAI)
        keys.applyRoom(openAI)
        let transcript = TranscriptFixtureDriver(fixture: .idle, presenter: TranscriptPresenter(aiConsent: gate, roomAI: keys)).presenter
        var started: [TranscriptStartOptions] = []
        transcript.onCommand = { started.append($0.options); return true }
        #expect(!transcript.start() && started.isEmpty)
        let asked = try #require(gate.prompt(on: .transcript))
        let sarvam = try AISendRig.room(captions: AISendRig.sarvam)
        keys.applyRoom(sarvam)
        gate.applyRoom(sarvam)
        gate.accept(id: asked.id)
        #expect(started.isEmpty, "the yes was for the company on the sheet")
        gate.accept(id: try #require(gate.prompt(on: .transcript)).id)
        #expect(started.map(\.transcriptModel) == [AISendRig.sarvam])
    }

    @Test func aStartDoesNotTurnIntoATakeoverWhileThePersonReads() throws {
        let gate = AIConsentPresenter(defaults: IsolatedDefaults.make())
        gate.applyRoom(AIConsentFixtures.room)
        let driver = TranscriptFixtureDriver(fixture: .idle, presenter: TranscriptPresenter(aiConsent: gate))
        driver.presenter.onCommand = { _ in Issue.record("the person asked for a start"); return true }
        _ = driver.presenter.start()
        driver.state.applyServerSession(status: "takeover_needed")
        #expect(driver.presenter.snapshot.startKind == .takeover && driver.presenter.snapshot.offersStart)
        gate.accept(id: try #require(gate.prompt(on: .transcript)).id)
    }
}
#endif
