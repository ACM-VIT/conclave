#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct AIConsentTests {
    private let claude = "claude-opus-5-5"
    private let gpt = "gpt-5.4-mini"
    private let sarvam = "saaras:v3"
    private let openAITranscribe = "gpt-4o-transcribe"

    private func room(_ json: String) throws -> RoomAIState {
        try JSONDecoder().decode(RoomAIState.self, from: Data(json.utf8))
    }

    private func consent(_ defaults: UserDefaults = IsolatedDefaults.make()) -> AIConsentPresenter {
        let presenter = AIConsentPresenter(defaults: defaults)
        presenter.applyRoom(AIConsentFixtures.room)
        return presenter
    }

    private func options(_ transcript: String, _ qa: String) -> TranscriptStartOptions {
        TranscriptStartOptions(transcriptModel: transcript, qaModel: qa)
    }

    @Test func everyCompanyThatGetsTheSpeechOrTheTextIsNamedOnce() throws {
        let policy = AIProviderPolicy.self
        let plain = AIConsentFixtures.room
        #expect(policy.liveNotes(room: plain, transcriptModel: openAITranscribe, qaModel: gpt) == ["OpenAI"])
        #expect(policy.liveNotes(room: plain, transcriptModel: sarvam, qaModel: claude) == ["Sarvam", "Anthropic"])
        #expect(policy.liveNotes(room: plain, transcriptModel: sarvam, qaModel: gpt) == ["Sarvam", "OpenAI"])
        let host = try room(#"{"assistantModel":"claude-opus-5-5","features":{"assistant":null,"transcription":{"model":"saaras:v3","enabled":true},"minutes":{"model":"claude-opus-5-5","enabled":true},"questions":{"model":"gpt-5.4-mini","enabled":true}}}"#)
        #expect(policy.startingLiveNotes(room: host, options: options(openAITranscribe, gpt)) == ["Sarvam", "Anthropic", "OpenAI"])
        #expect(policy.liveNotes(room: host, transcriptModel: openAITranscribe, qaModel: gpt) == ["OpenAI", "Anthropic"],
                "captions that already run stay with the model they started with")
        #expect(policy.assistant(room: host) == ["Anthropic"])
        #expect(policy.questions(room: host, qaModel: claude) == ["OpenAI"])
        let quiet = try room(#"{"assistantModel":null,"features":{"minutes":{"model":"claude-opus-5-5","enabled":false},"questions":{"model":"claude-opus-5-5","enabled":false}}}"#)
        #expect(policy.liveNotes(room: quiet, transcriptModel: sarvam, qaModel: gpt) == ["Sarvam"])
        #expect(policy.assistant(room: plain) == ["OpenAI"])
        #expect(policy.decoded(policy.encoded(["Sarvam", "Anthropic"])) == ["Sarvam", "Anthropic"] && policy.decoded("").isEmpty)
    }

    @Test func theSettingsAnswerFromTheServerIsRead() throws {
        let data = Data(#"{"state":{"enabled":true,"assistantModel":"claude-opus-5-5","features":{"assistant":{"model":"gpt-5.4-mini","enabled":true}}},"other":1}"#.utf8)
        let state = try JSONDecoder().decode(RoomAISettingsResponse.self, from: data).state
        #expect(AIProviderPolicy.assistant(room: state) == ["OpenAI"])
    }

    @Test func liveNotesAskOnceForEachProviderOnThisDevice() throws {
        let defaults = IsolatedDefaults.make()
        let first = consent(defaults)
        var started = 0
        #expect(!first.allowsLiveNotes(options: options(openAITranscribe, gpt), host: .transcript, proceed: { started += 1 }))
        let prompt = try #require(first.prompt(on: .transcript))
        #expect(prompt.kind == .liveNotes && prompt.providers == ["OpenAI"] && first.prompt(on: .chat) == nil)
        first.cancel(id: prompt.id)
        #expect(first.prompt == nil && started == 0)
        #expect(!first.allowsLiveNotes(options: options(openAITranscribe, gpt), host: .transcript, proceed: { started += 1 }), "cancel is not a yes")
        first.accept(id: prompt.id)
        #expect(started == 0, "a stale sheet cannot accept the next one")
        first.accept(id: try #require(first.prompt).id)
        #expect(started == 1 && first.prompt == nil)

        let later = consent(defaults)
        #expect(later.allowsLiveNotes(options: options(openAITranscribe, gpt), proceed: {}))
        #expect(!later.allowsLiveNotes(options: options(sarvam, gpt), proceed: {}))
        #expect(later.prompt?.providers == ["Sarvam", "OpenAI"], "a new provider asks again and names everyone")
        #expect(!later.allowsAssistant(host: .chat, proceed: {}), "a yes to live notes is not a yes to a question")
    }

    @Test func aQuestionWaitsForTheAnswerAndThenGoesOutOnce() throws {
        let gate = consent()
        let chat = ChatPoliciesTests.presenter(ChatPoliciesTests.inputs([]), aiConsent: gate)
        var log: [ChatCommandRequest] = []
        chat.onCommand = { log.append($0) }
        #expect(chat.send(text: "hello") == .dispatched && gate.prompt == nil)
        log = []
        #expect(chat.send(text: "@Conclave summarize") == .awaitingConsent)
        #expect(log.isEmpty && gate.prompt(on: .chat)?.kind == .assistant)
        gate.cancel(id: try #require(gate.prompt).id)
        #expect(log.isEmpty)

        var resumed = 0
        #expect(chat.send(text: "@Conclave summarize", afterConsent: { resumed += 1 }) == .awaitingConsent)
        gate.accept(id: try #require(gate.prompt).id)
        #expect(resumed == 1 && log.isEmpty, "the composer sends its own draft again")
        #expect(chat.send(text: "@Conclave summarize") == .dispatched && log.count == 1)
    }

    @Test func aQuestionSentWithoutAComposerResumesByItself() throws {
        let gate = consent()
        let chat = ChatPoliciesTests.presenter(ChatPoliciesTests.inputs([]), aiConsent: gate)
        var log: [ChatCommandRequest] = []
        chat.onCommand = { log.append($0) }
        #expect(chat.send(text: "@Conclave summarize") == .awaitingConsent)
        gate.accept(id: try #require(gate.prompt).id)
        #expect(log.count == 1)
    }

    @Test func liveNotesStartOnlyAfterTheAnswerForGuestsToo() throws {
        let gate = consent()
        let keys = RoomAIPresenter()
        let state = try room(#"{"features":{"transcription":{"model":"saaras:v3"},"minutes":{"model":"claude-opus-5-5"},"# +
            #""questions":{"model":"claude-opus-5-5"}},"sarvam":{"source":"room"},"anthropic":{"source":"room"}}"#)
        keys.applyRoom(state)
        gate.applyRoom(state)
        let driver = TranscriptFixtureDriver(fixture: .idle, presenter: TranscriptPresenter(aiConsent: gate, roomAI: keys))
        let transcript = driver.presenter
        #expect(transcript.snapshot.offersStart)
        #expect(!transcript.start())
        #expect(transcript.callLog.isEmpty)
        let prompt = try #require(gate.prompt(on: .transcript))
        #expect(prompt.providers == ["Sarvam", "Anthropic"])
        gate.accept(id: prompt.id)
        #expect(transcript.callLog == ["start"])
    }

    @Test func closingThePanelDropsAnUnansweredSheet() {
        let gate = consent()
        let transcript = TranscriptPresenter(aiConsent: gate)
        _ = gate.allowsLiveNotes(options: options(sarvam, gpt), host: .transcript, proceed: { Issue.record("nobody said yes") })
        transcript.panelDidClose()
        #expect(gate.prompt == nil)
        _ = gate.allowsAssistant(host: .stage, proceed: {})
        transcript.panelDidClose()
        #expect(gate.prompt?.host == .stage, "a sheet on the stage outlives the panel")
        gate.reset()
        #expect(gate.prompt == nil && gate.room == nil && !gate.knowsRoom)
    }

    @Test func aTapThatWaitsForTheSettingsEndsWithItsPanelOrAfterTenSeconds() async throws {
        let gate = AIConsentPresenter(defaults: AIConsentFixtures.acceptedDefaults())
        var waits: [Double] = []
        gate.sleep = { waits.append($0) }
        #expect(!gate.allowsAssistant(host: .chat, proceed: { Issue.record("the tap is out of date") }))
        #expect(await settle { waits == [AIConsentPresenter.settingsWaitMillis] })
        gate.sleep = { _ in try? await Task.sleep(for: .seconds(3_600)) }
        #expect(!gate.allowsAssistant(host: .stage, proceed: { Issue.record("the panel closed") }))
        gate.hostDidClose(.stage)
        var sent = 0
        #expect(!gate.allowsAssistant(host: .transcript, proceed: { Issue.record("a second tap replaces the first") }))
        #expect(!gate.allowsAssistant(host: .transcript, proceed: { sent += 1 }))
        await Task.yield()
        gate.applyRoom(AIConsentFixtures.room)
        #expect(sent == 1 && gate.prompt == nil)
    }

    @Test func aRecapBeforeEndingAsksFirstAndTheMeetingStaysOpen() throws {
        let host = CTL2LeaveEndTests.Harness(CTL2LeaveEndTests.joined(isAdmin: true), defaults: IsolatedDefaults.make())
        var recaps: [RecapCommandKind] = []
        host.controls.onRecap = { recaps.append($0); return true }
        host.controls.applyRecap(RecapControlsState(offersRecap: true, isPostingBeforeEnd: false))
        _ = host.controls.selectLeaveMenuItem(LeaveControlPolicy.endItemId)
        #expect(host.controls.confirmEndForEveryone(id: host.leave.confirmationId, postRecap: true) == .dispatched)
        #expect(recaps.isEmpty && host.endCommands == 0 && host.leave.confirmationId == 0)
        let prompt = try #require(host.shell.aiConsent.prompt(on: .stage))
        host.shell.aiConsent.accept(id: prompt.id)
        #expect(recaps == [.postAndEnd] && host.endCommands == 0)
    }

    @Test func aRoomChangeIsReportedOnlyWhenItChangesSomething() throws {
        let gate = consent()
        let state = try room(#"{"assistantModel":"claude-opus-5-5"}"#)
        #expect(gate.applyRoom(state) && !gate.applyRoom(state))
        _ = gate.allowsAssistant(host: .chat, proceed: {})
        #expect(gate.prompt?.providers == ["Anthropic"])
    }
}
#endif
