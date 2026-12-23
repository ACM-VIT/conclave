#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct LiveNotesNoticeTests {
    private func inputs(_ notes: LiveNotesState = .live, providers: String = "Sarvam,Anthropic", isAttendee: Bool = false,
                        isScreenSharing: Bool = false, agreed: String = "") -> StageNoticeInputs {
        StageNoticeInputs.make(callSession: 1, isAttendee: isAttendee, localUserId: "you", participantCount: 4,
                               hasInitialPresenceSnapshot: true, isScreenSharing: isScreenSharing,
                               liveNotesProviders: notes == .live ? providers : "", agreedLiveNotesProviders: agreed)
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
        _ = center.applyState(inputs(agreed: "Sarvam,Anthropic"), nowMillis: 0)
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
        viewModel.shell.aiConsent.applyRoom(AIConsentFixtures.room)
        viewModel.transcriptState.sessionTranscriptModel = "saaras:v3"
        viewModel.transcriptState.sessionQaModel = "claude-opus-5-5"
        #expect(viewModel.makeStageNoticeInputs().liveNotesProviders.isEmpty)
        viewModel.transcriptState.markSessionSnapshot()
        viewModel.transcriptState.applyServerSession(status: "live")
        viewModel.transcriptState.connectionStatus = .connected
        #expect(viewModel.transcriptState.liveNotes == .live)
        #expect(viewModel.makeStageNoticeInputs().liveNotesProviders == "Sarvam,Anthropic")
    }

    #if os(macOS)
    private func companies(_ rig: AISendRig) -> String { rig.viewModel.makeStageNoticeInputs().liveNotesProviders }

    @Test func theNoticeFollowsTheServerAndNotThisPhonesConnection() async throws {
        let rig = AISendRig()
        try await rig.connect()
        try await rig.serverSends(AISendRig.room(captions: AISendRig.sarvam))
        rig.session("live", captions: AISendRig.sarvam)
        #expect(companies(rig) == "Sarvam,OpenAI")
        rig.worker.onClosed?("gone")
        rig.viewModel.transcriptState.recordFailedAttempts(TranscriptPhasePolicy.maxFailedAttempts)
        #expect(rig.viewModel.transcriptState.phase == .unavailable && companies(rig) == "Sarvam,OpenAI")
        rig.viewModel.socketManager.onReconnecting?(1)
        #expect(await settle { rig.viewModel.state.connectionState == .reconnecting })
        #expect(companies(rig) == "Sarvam,OpenAI")
        try await rig.connect()
        rig.session("idle", captions: AISendRig.sarvam)
        #expect(companies(rig).isEmpty)
    }

    @Test func theNoticeNamesTheModelThatHearsPeopleNow() async throws {
        let rig = AISendRig()
        try await rig.connect()
        try await rig.serverSends(AISendRig.room(text: AISendRig.claude))
        rig.session("live", captions: AISendRig.openAITranscribe, hearing: AISendRig.openAITranscribe)
        rig.session("starting", captions: AISendRig.sarvam, hearing: AISendRig.openAITranscribe)
        #expect(companies(rig) == "OpenAI,Anthropic", "the old connection hears people until the new one is open")
        rig.session("live", captions: AISendRig.sarvam, hearing: AISendRig.sarvam)
        #expect(companies(rig) == "Sarvam,Anthropic")
        rig.session("live", captions: AISendRig.sarvam, hearing: NSNull())
        #expect(companies(rig) == "Sarvam,Anthropic", "a lost connection opens again")
        rig.session("paused", captions: AISendRig.sarvam, hearing: NSNull())
        #expect(companies(rig).isEmpty)
    }

    @Test func aMessageFromTheServerIsReadAsAWhole() async throws {
        let rig = AISendRig()
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        var seen: [String] = []
        let refresh = rig.viewModel.transcriptState.onStageInputChanged
        rig.viewModel.transcriptState.onStageInputChanged = {
            seen.append(rig.viewModel.makeStageNoticeInputs().liveNotesProviders)
            refresh?()
        }
        rig.session("live", hearing: NSNull())
        rig.session("starting", captions: AISendRig.sarvam, hearing: NSNull())
        #expect(seen.contains("OpenAI") && seen.last?.isEmpty == true)
        #expect(!seen.contains { $0.contains("Sarvam") }, "nobody at Sarvam hears anything yet")
    }

    @Test func whoeverResumesNotesIsNotToldAgainAboutACompanyTheyJustAgreedTo() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        try rig.runNotes()
        rig.session("paused", controller: "me")
        try await rig.serverSends(AISendRig.room(text: AISendRig.claude))
        rig.viewModel.resumeTranscription()
        try rig.answer(true)
        #expect(rig.worker.sent.last == "session.resume")
        rig.session("live", controller: "me")
        let center = MeetingNoticeCenter()
        _ = center.applyState(rig.viewModel.makeStageNoticeInputs(), nowMillis: 0)
        #expect(companies(rig) == "OpenAI,Anthropic" && center.banner == nil)
    }

    @Test func aStopThatTheServerRefusesDoesNotHideTheNotice() async throws {
        let rig = AISendRig()
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        rig.session("live")
        rig.viewModel.stopTranscription()
        rig.say(["type": "error", "message": "Only the host can stop."])
        #expect(rig.viewModel.transcriptState.sessionStatus == "error" && companies(rig) == "OpenAI")
    }

    @Test func theNoticeWaitsForTheRoomSettingsAndEndsWithTheMeeting() async throws {
        let rig = AISendRig()
        try await rig.connect()
        rig.session("live")
        #expect(companies(rig).isEmpty, "the room may give the notes to somebody else")
        try await rig.serverSends(AISendRig.room(text: AISendRig.claude))
        #expect(companies(rig) == "OpenAI,Anthropic")
        rig.viewModel.leaveRoom()
        #expect(await settle { companies(rig).isEmpty })
    }
    #endif
}
#endif
