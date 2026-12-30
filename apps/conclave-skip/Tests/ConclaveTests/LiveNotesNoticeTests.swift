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
        let notice = try #require(center.aiNotice)
        #expect(notice.kind == NoticeKind.liveNotesStarted && notice.detail == "Sarvam,Anthropic")
        #expect(notice.actions.map(\.id) == [NoticeAction.acknowledge, NoticeAction.leave])
        #expect(notice.needsAnswer && !notice.hasCloseButton && notice.expiresAtMillis == 0)
        #expect(!center.expireIfDue(nowMillis: 3_600_000))
        #expect(center.aiNotice?.id == notice.id && center.banner?.kind == NoticeKind.sharing)
    }

    @Test func okShowsItOncePerMeetingUnlessAnotherProviderGetsTheSpeech() throws {
        let stage = stage()
        stage.applyNotices(inputs())
        let first = try #require(stage.aiNotice)
        stage.performNoticeAction(noticeId: first.id, actionId: NoticeAction.acknowledge)
        #expect(stage.aiNotice == nil)
        for state in [LiveNotesState.paused, .live, .off, .live] { stage.applyNotices(inputs(state)) }
        #expect(stage.aiNotice == nil)
        stage.applyNotices(inputs(providers: "OpenAI"))
        #expect(stage.aiNotice?.detail == "OpenAI")
    }

    @Test func aYesCountsWhileItsNotesRunAndAnOKForTheWholeMeeting() throws {
        let center = MeetingNoticeCenter()
        _ = center.applyState(inputs(agreed: "Sarvam,Anthropic"), nowMillis: 0)
        #expect(center.aiNotice == nil)
        _ = center.applyState(inputs(providers: "OpenAI", agreed: "Sarvam,Anthropic"), nowMillis: 10)
        #expect(center.aiNotice?.detail == "OpenAI")
        _ = center.applyState(inputs(), nowMillis: 20)
        center.dismiss(id: try #require(center.aiNotice).id, nowMillis: 30)
        _ = center.applyState(inputs(), nowMillis: 40)
        #expect(center.aiNotice == nil)
    }

    @Test func leaveOnTheNoticeLeavesTheMeeting() throws {
        var leaves = 0
        let stage = stage { leaves += 1 }
        stage.applyNotices(inputs())
        stage.performNoticeAction(noticeId: try #require(stage.aiNotice).id, actionId: NoticeAction.leave)
        #expect(leaves == 1)
    }

    private func busy(_ providers: String, agreed: String = "", pending: [String] = ["w1"], recovering: Bool = false) -> StageNoticeInputs {
        StageNoticeInputs.make(callSession: 1, isHost: true, localUserId: "you", participantCount: 4, hasInitialPresenceSnapshot: true,
                               isRecovering: recovering, reconnectAttempt: recovering ? 2 : 0, reconnectAttemptLimit: 5,
                               pendingUserIds: pending, pendingFirstName: pending.isEmpty ? "" : "Sam",
                               liveNotesProviders: providers, agreedLiveNotesProviders: agreed)
    }

    @Test func aWaitingGuestAndANewCompanyAreShownTogether() throws {
        let stage = stage()
        stage.applyNotices(busy("Sarvam,OpenAI", agreed: "Sarvam,OpenAI"))
        #expect(stage.banner?.kind == NoticeKind.knock && stage.aiNotice == nil)
        stage.applyNotices(busy("Sarvam,Anthropic,OpenAI", agreed: "Sarvam,OpenAI"))
        let notice = try #require(stage.aiNotice)
        #expect(notice.detail == "Sarvam,Anthropic,OpenAI" && notice.needsAnswer)
        #expect(stage.banner?.kind == NoticeKind.knock, "the guest is still announced")
        #expect(stage.banner?.actions.map(\.id) == [NoticeAction.view, NoticeAction.admit])
        stage.performNoticeAction(noticeId: notice.id, actionId: NoticeAction.acknowledge)
        #expect(stage.aiNotice == nil && stage.banner?.kind == NoticeKind.knock)
    }

    @Test func answeringTheOtherBannerLeavesTheNotice() throws {
        var commands: [String] = []
        let stage = stage()
        stage.onNoticeCommand = { commands.append($0.actionId) }
        stage.applyNotices(busy("Sarvam"))
        stage.performNoticeAction(noticeId: try #require(stage.banner).id, actionId: NoticeAction.admit)
        #expect(commands == [NoticeAction.admit] && stage.aiNotice?.detail == "Sarvam")
        stage.applyNotices(busy("Sarvam", pending: []))
        #expect(stage.banner == nil && stage.aiNotice?.detail == "Sarvam")
    }

    @Test func noOtherBannerHidesTheNotice() throws {
        let every = StageNoticeInputs.make(callSession: 1, isHost: true, localUserId: "you", isOffline: true, isCaptivePortal: true,
                                           isRecovering: true, reconnectAttempt: 2, hasServerRestartNotice: true,
                                           isRecapPosting: true, isOnHold: true, pendingUserIds: ["w1"], pendingFirstName: "Sam",
                                           isScreenSharing: true, shareIssue: MeetingNoticePolicy.shareIssueRestoreFailed,
                                           shareIssueSerial: 1, liveNotesProviders: "Sarvam", catchUpMinutes: 3, isAudioOnly: true,
                                           connectionQuality: .emergency, cameraPermissionRevoked: true,
                                           microphonePermissionRevoked: true, showsNotificationsPrime: true)
        for platform in [NoticePlatform.ios, NoticePlatform.android] {
            let center = MeetingNoticeCenter(platform: platform)
            _ = center.post(StageEvent.make(kind: StageEventKind.hostNotice, userId: "r1", name: "Avery", serverText: "Five minutes",
                                            detail: "info"), nowMillis: 0)
            _ = center.applyState(every, nowMillis: 10)
            #expect(center.banner?.priority ?? 99 <= 2 && center.aiNotice?.detail == "Sarvam", "\(platform)")
            let candidates = MeetingNoticePolicy.bannerCandidates(every, hostNotice: center.banner, currentPanel: "", platform: platform)
            #expect(!candidates.contains { $0.kind == NoticeKind.liveNotesStarted }, "it never waits for its turn")
        }
    }

    @Test func webinarAttendeesWhoCannotSpeakAreNotAsked() {
        let center = MeetingNoticeCenter()
        _ = center.applyState(inputs(isAttendee: true), nowMillis: 0)
        #expect(center.aiNotice == nil)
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
        rig.viewModel.socketManager.onDisconnected?("transport close")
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
        rig.accepts(["openai", "anthropic"], startedAt: 1_000)
        rig.session("live", controller: "me")
        #expect(companies(rig) == "OpenAI,Anthropic" && notice(rig) == nil)
    }

    private func notice(_ rig: AISendRig) -> String? {
        let center = MeetingNoticeCenter()
        _ = center.applyState(rig.viewModel.makeStageNoticeInputs(), nowMillis: 0)
        return center.aiNotice?.detail
    }

    private func seated(assistant: [String] = []) async throws -> AISendRig {
        let rig = AISendRig(assistant: assistant)
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        return rig
    }

    @Test func aHostWhoResumesSomebodyElsesNotesIsNotToldAgain() async throws {
        let rig = try await seated()
        rig.session("paused", controller: "bob", startedAt: 1_000)
        rig.viewModel.resumeTranscription()
        try rig.answer(true)
        #expect(rig.worker.sent == ["session.resume"])
        rig.accepts(["openai"], startedAt: 1_000)
        rig.session("live", controller: "bob", startedAt: 1_000)
        #expect(companies(rig) == "OpenAI" && notice(rig) == nil, "they just said yes to it for these notes")
        try await rig.serverSends(AISendRig.room(text: AISendRig.claude))
        #expect(notice(rig) == "OpenAI,Anthropic")
    }

    @Test func aResumeThatCameSecondTakesTheNoticeAway() async throws {
        let rig = try await seated()
        rig.session("paused", controller: "bob", startedAt: 1_000)
        rig.session("live", controller: "bob", startedAt: 1_000)
        #expect(rig.viewModel.stage.aiNotice?.detail == "OpenAI")
        rig.accepts(["openai"], startedAt: 1_000)
        #expect(rig.viewModel.stage.aiNotice == nil, "no other message follows this one")
    }

    @Test func aYesForEarlierNotesSaysNothingAboutTheNextOnes() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        try rig.runNotes()
        #expect(companies(rig) == "OpenAI" && rig.viewModel.stage.aiNotice == nil)
        rig.session("idle", startedAt: NSNull())
        rig.session("live", controller: "bob", startedAt: 2_000)
        #expect(rig.viewModel.stage.aiNotice?.detail == "OpenAI", "bob started these")
    }

    @Test func whoeverStartedOrTookOverIsNotToldAgainWhenSomebodyElseTakesOver() async throws {
        for status in ["idle", "takeover_needed"] {
            let rig = try await seated()
            rig.session(status, controller: "bob", startedAt: status == "idle" ? NSNull() : 1_000)
            rig.viewModel.startTranscription()
            try rig.answer(true)
            rig.accepts(["openai"], startedAt: 1_000)
            rig.session("starting", controller: "me", startedAt: 1_000)
            rig.session("live", controller: "cai", startedAt: 1_000)
            #expect(companies(rig) == "OpenAI" && notice(rig) == nil, "\(status)")
        }
    }

    @Test func aYesWhoseRequestWasNotAcceptedDoesNotCount() async throws {
        let rig = try await seated()
        rig.viewModel.startTranscription()
        try rig.answer(true)
        rig.session("live", controller: "me", startedAt: 1_000)
        #expect(notice(rig) == "OpenAI", "these notes were started from another device")
        rig.say(["type": "error", "message": "Transcript is already controlled."])
        rig.session("live", controller: "me", startedAt: 1_000)
        #expect(notice(rig) == "OpenAI")

        let host = try await seated()
        host.session("paused", controller: "bob", startedAt: 1_000)
        host.viewModel.resumeTranscription()
        try host.answer(true)
        host.say(["type": "error", "message": "Only the controller, host, or admin can pause."])
        host.session("live", controller: "bob", startedAt: 1_000)
        #expect(notice(host) == "OpenAI", "bob resumed the notes")
    }

    @Test func aYesToAChatQuestionSaysNothingAboutTheSpeech() async throws {
        let rig = try await seated(assistant: ["OpenAI"])
        rig.session("live", controller: "me")
        #expect(notice(rig) == "OpenAI")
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
