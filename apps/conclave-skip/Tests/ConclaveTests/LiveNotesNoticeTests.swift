#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct LiveNotesNoticeTests {
    private func inputs(_ notes: LiveNotesState = .live, providers: String = "Sarvam,Anthropic", isAttendee: Bool = false,
                        isScreenSharing: Bool = false, startedByMe: Bool = false) -> StageNoticeInputs {
        StageNoticeInputs.make(callSession: 1, isAttendee: isAttendee, localUserId: "you", participantCount: 4,
                               hasInitialPresenceSnapshot: true, isScreenSharing: isScreenSharing, liveNotes: notes,
                               liveNotesProviders: notes == .live ? providers : "", startedLiveNotes: startedByMe)
    }

    private func stage(_ leaves: @escaping () -> Void = {}) -> StagePresenter {
        let shell = MeetingShellPresenter(defaults: IsolatedDefaults.make())
        shell.onCommand = { command, _ in if command == .leave { leaves() } }
        shell.apply(CTL2LeaveEndTests.joined())
        let stage = StagePresenter(shell: shell)
        stage.sleep = STG5NoticePolicyTests.longSleep
        return stage
    }

    @Test func theNoticeNamesTheProvidersAndWaitsForAnAnswer() throws {
        let center = MeetingNoticeCenter()
        _ = center.applyState(inputs(isScreenSharing: true), nowMillis: 0)
        let notice = try #require(center.banner)
        #expect(notice.kind == NoticeKind.liveNotesStarted && notice.detail == "Sarvam,Anthropic")
        #expect(notice.actions.map(\.id) == [NoticeAction.acknowledge, NoticeAction.leave])
        #expect(notice.needsAnswer && !notice.hasCloseButton && notice.expiresAtMillis == 0)
        #expect(!center.expireIfDue(nowMillis: 3_600_000))
        #expect(center.banner?.id == notice.id, "sharing a screen does not hide it")
    }

    @Test func okShowsItOncePerMeetingUnlessAnotherProviderGetsTheSpeech() throws {
        let stage = stage()
        stage.applyNotices(inputs())
        let first = try #require(stage.banner)
        stage.performNoticeAction(noticeId: first.id, actionId: NoticeAction.acknowledge)
        #expect(stage.banner == nil)
        for state in [LiveNotesState.paused, .live, .off, .live] { stage.applyNotices(inputs(state)) }
        #expect(stage.banner == nil)
        stage.applyNotices(inputs(providers: "OpenAI"))
        #expect(stage.banner?.detail == "OpenAI")
    }

    @Test func whoeverStartedTheNotesIsNotToldAgainWhenSomeoneTakesOver() {
        let center = MeetingNoticeCenter()
        _ = center.applyState(inputs(startedByMe: true), nowMillis: 0)
        #expect(center.banner == nil)
        _ = center.applyState(inputs(), nowMillis: 10)
        #expect(center.banner == nil)
        _ = center.applyState(inputs(providers: "OpenAI"), nowMillis: 20)
        #expect(center.banner?.detail == "OpenAI")
    }

    @Test func leaveOnTheNoticeLeavesTheMeeting() throws {
        var leaves = 0
        let stage = stage { leaves += 1 }
        stage.applyNotices(inputs())
        stage.performNoticeAction(noticeId: try #require(stage.banner).id, actionId: NoticeAction.leave)
        #expect(leaves == 1)
    }

    @Test func aHostNoticeWaitsUntilTheAnswerIsGiven() throws {
        let center = MeetingNoticeCenter()
        _ = center.applyState(inputs(), nowMillis: 0)
        _ = center.post(StageEvent.make(kind: StageEventKind.hostNotice, userId: "r1", name: "Avery", serverText: "Five minutes",
                                        detail: "info"), nowMillis: 10)
        let notes = try #require(center.banner)
        #expect(notes.kind == NoticeKind.liveNotesStarted)
        center.dismiss(id: notes.id, nowMillis: 20_000)
        #expect(center.banner?.kind == NoticeKind.hostNotice)
    }

    @Test func webinarAttendeesWhoCannotSpeakAreNotAsked() {
        let center = MeetingNoticeCenter()
        _ = center.applyState(inputs(isAttendee: true), nowMillis: 0)
        #expect(center.banner == nil)
    }

    @Test func thePersonIsToldWhoGetsTheirSpeechWhenNotesAreOn() async {
        let viewModel = isolatedViewModel()
        viewModel.transcriptState.sessionTranscriptModel = "saaras:v3"
        viewModel.transcriptState.sessionQaModel = "claude-opus-5-5"
        #expect(viewModel.makeStageNoticeInputs().liveNotesProviders.isEmpty)
        viewModel.transcriptState.markSessionSnapshot()
        viewModel.transcriptState.sessionStatus = "live"
        viewModel.transcriptState.connectionStatus = .connected
        #expect(viewModel.transcriptState.liveNotes == .live)
        #expect(viewModel.makeStageNoticeInputs().liveNotesProviders == "Sarvam,Anthropic")
        #expect(!viewModel.makeStageNoticeInputs().startedLiveNotes)
        viewModel.state.userId = "seat-you"
        viewModel.transcriptState.controllerUserId = "seat-you"
        #expect(viewModel.makeStageNoticeInputs().startedLiveNotes)
    }
}
#endif
