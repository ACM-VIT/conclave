#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct LiveNotesToldCompaniesTests {
    private static let sarvam = "saaras:v3"
    private static let openAITranscribe = "gpt-4o-transcribe"
    private static let gpt = "gpt-5.4-mini"

    @MainActor
    private final class Seat {
        let viewModel = isolatedViewModel()
        let center = MeetingNoticeCenter()

        init() {
            viewModel.state.userId = "me"
            viewModel.shell.aiConsent.applyRoom(AIConsentFixtures.room)
        }

        func notes(captions: String, controller: String = "bob") {
            let transcript = viewModel.transcriptState
            transcript.sessionTranscriptModel = captions
            transcript.sessionQaModel = LiveNotesToldCompaniesTests.gpt
            transcript.controllerUserId = controller
            transcript.markSessionSnapshot()
            transcript.connectionStatus = .connected
            transcript.applyServerSession(status: "live")
        }

        func room(captions: String? = nil, minutes: String = "gpt-5.4-mini", textIsOn: Bool = true) throws {
            let transcription = captions.map { #""transcription":{"model":"\#($0)","enabled":true},"# } ?? ""
            let json = #"{"features":{\#(transcription)"minutes":{"model":"\#(minutes)","enabled":\#(textIsOn)},"questions":{"model":"gpt-5.4-mini","enabled":\#(textIsOn)}}}"#
            viewModel.shell.aiConsent.applyRoom(try JSONDecoder().decode(RoomAIState.self, from: Data(json.utf8)))
        }

        func agreeToStart(captions: String, isAccepted: Bool = true) throws -> [String] {
            let consent = viewModel.shell.aiConsent
            let options = TranscriptStartOptions(transcriptModel: captions, qaModel: LiveNotesToldCompaniesTests.gpt)
            _ = consent.allowsLiveNotes(options: options, host: nil, proceed: {})
            let prompt = try #require(consent.prompt)
            consent.accept(id: prompt.id)
            #expect(consent.allowsLiveNotes(options: options, host: nil, proceed: {}))
            if isAccepted { consent.notesAccepted(prompt.providers, startedAt: 0) }
            return prompt.providers
        }

        func notice() -> String? {
            _ = center.applyState(viewModel.makeStageNoticeInputs(), nowMillis: 0)
            return center.aiNotice?.detail
        }

        func tapOK() throws {
            center.dismiss(id: try #require(center.aiNotice).id, nowMillis: 0)
            #expect(notice() == nil)
        }
    }

    @Test func runningCaptionsKeepTheirCompanyUntilTheNotesStartAgain() throws {
        let seat = Seat()
        seat.notes(captions: Self.sarvam)
        try seat.room(captions: Self.openAITranscribe, minutes: "claude-opus-5-5")
        #expect(seat.notice() == "Sarvam,Anthropic,OpenAI")
        try seat.tapOK()
        #expect(try seat.agreeToStart(captions: Self.sarvam) == ["OpenAI", "Anthropic"], "a new start uses the room's choice")
        seat.notes(captions: Self.openAITranscribe)
        #expect(seat.notice() == nil, "all of them were named before")
    }

    @Test func aCaptionCompanyThatTakesOverIsNamed() throws {
        let seat = Seat()
        seat.notes(captions: Self.openAITranscribe)
        #expect(seat.notice() == "OpenAI")
        try seat.tapOK()
        seat.notes(captions: Self.sarvam, controller: "cai")
        #expect(seat.notice() == "Sarvam,OpenAI")
    }

    @Test func whoeverStartedTheNotesIsToldAboutACompanySomebodyElseAdds() throws {
        let seat = Seat()
        #expect(try seat.agreeToStart(captions: Self.sarvam) == ["Sarvam", "OpenAI"])
        seat.notes(captions: Self.sarvam, controller: "me")
        #expect(seat.notice() == nil)
        try seat.room(minutes: "claude-opus-5-5")
        #expect(seat.notice() == "Sarvam,Anthropic,OpenAI")
        try seat.tapOK()
        seat.notes(captions: Self.sarvam, controller: "bob")
        #expect(seat.notice() == nil, "they agreed to these companies themselves")
    }

    @Test func aStartThatLostToSomebodyElseStillSaysThatNotesAreOn() throws {
        let seat = Seat()
        _ = try seat.agreeToStart(captions: Self.sarvam, isAccepted: false)
        seat.notes(captions: Self.sarvam, controller: "bob")
        #expect(seat.notice() == "Sarvam,OpenAI")
    }

    @Test func removingACompanyOrBringingItBackSaysNothing() throws {
        let seat = Seat()
        seat.notes(captions: Self.sarvam)
        try seat.room()
        #expect(seat.notice() == "Sarvam,OpenAI")
        try seat.tapOK()
        try seat.room(textIsOn: false)
        #expect(seat.notice() == nil)
        try seat.room()
        #expect(seat.notice() == nil)
        try seat.room(minutes: "claude-opus-5-5")
        #expect(seat.notice() == "Sarvam,Anthropic,OpenAI")
    }

    @Test func anUnansweredNoticeFollowsTheCompaniesInUse() throws {
        let seat = Seat()
        seat.notes(captions: Self.sarvam)
        try seat.room(textIsOn: false)
        #expect(seat.notice() == "Sarvam")
        try seat.tapOK()
        try seat.room(minutes: "claude-opus-5-5")
        #expect(seat.notice() == "Sarvam,Anthropic,OpenAI")
        try seat.room(textIsOn: false)
        #expect(seat.notice() == nil, "the new companies left before anybody answered")
        try seat.room()
        #expect(seat.notice() == "Sarvam,OpenAI", "nobody has read about OpenAI yet")
    }

    @Test func aProblemOnThisPhoneDoesNotHideWhoIsListening() throws {
        let seat = Seat()
        seat.notes(captions: Self.sarvam)
        for issue in [TranscriptIssue.noPermission, .controlsReconnecting, .server] {
            seat.viewModel.transcriptState.setIssue(issue)
            #expect(seat.notice() == "Sarvam,OpenAI", "\(issue) says nothing about who hears the speech")
        }
        seat.viewModel.transcriptState.applyServerSession(status: "paused")
        #expect(seat.notice() == nil)
    }

    @Test func anotherMeetingStartsWithNobodyTold() throws {
        let seat = Seat()
        seat.notes(captions: Self.sarvam)
        #expect(seat.notice() == "Sarvam,OpenAI")
        try seat.tapOK()
        seat.center.reset()
        #expect(seat.notice() == "Sarvam,OpenAI")
    }
}
#endif
