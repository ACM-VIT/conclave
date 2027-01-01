#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct ENT9WebinarLandingTests {
    private static let link = "https://conclave.acmvit.in/w/design-systems-week"
    private static let slug = "design-systems-week"
    private static let t0 = 1793102400000.0

    private func presenter(hooks: ENT9HookRecorder? = nil, clock: ENT9Clock = ENT9Clock(), guestName: String = "Avery",
                           isSignedIn: Bool = false) -> PremeetingPresenter {
        let presenter = PremeetingPresenter()
        presenter.nowMillis = { clock.now }
        presenter.webinarRefetchIntervalMillis = 5
        presenter.apply(PremeetingInputs.make(currentJoinMode: .webinarAttendee, isSignedIn: isSignedIn, accountName: guestName))
        if let hooks {
            presenter.webinarHooks = hooks.hooks
            presenter.onCommand = { [weak hooks] command in
                hooks?.commands.append(command.rawValue)
            }
        }
        return presenter
    }

    private func openLanding(_ presenter: PremeetingPresenter, link: String = ENT9WebinarLandingTests.link) -> Int {
        presenter.handleIncomingURL(link)
        return presenter.path.last?.id ?? -1
    }

    private static func live(requiresInviteCode: Bool = false) -> WebinarLookupAnswer {
        WebinarLookupAnswer(outcome: .found, title: "Design Systems Week", hostName: "ACM-VIT", status: "live",
                            startsAtMillis: t0 - 300000.0, endsAtMillis: t0 + 3300000.0, earlyEntryMinutes: 10,
                            requiresInviteCode: requiresInviteCode, link: "https://conclave.acmvit.in/w/design-systems-week")
    }

    private static func scheduled(startsIn: Double, earlyMinutes: Int) -> WebinarLookupAnswer {
        WebinarLookupAnswer(outcome: .found, title: "Design Systems Week", hostName: "ACM-VIT", status: "scheduled",
                            startsAtMillis: t0 + startsIn, endsAtMillis: t0 + startsIn + 3600000.0,
                            earlyEntryMinutes: earlyMinutes, requiresInviteCode: false, link: "")
    }

    private static func status(_ answer: WebinarLookupAnswer, _ status: String) -> WebinarLookupAnswer {
        WebinarLookupAnswer(outcome: answer.outcome, title: answer.title, hostName: answer.hostName, status: status,
                            startsAtMillis: answer.startsAtMillis, endsAtMillis: answer.endsAtMillis,
                            earlyEntryMinutes: answer.earlyEntryMinutes, requiresInviteCode: answer.requiresInviteCode,
                            link: answer.link)
    }

    private static func inputs(callSession: Int = 1, phase: MeetingPhaseKind, notice: MeetingNoticeKind = .none,
                               noticeText: String = "", outcomeId: Int = 0, outcomeKind: MeetingTerminalOutcomeKind? = nil,
                               serverText: String = "", isWebinarAttendee: Bool = true, admitted: Bool = false,
                               currentRoomId: String = "", guestName: String = "Avery", category: String = "",
                               code: String = "", socketConnected: Bool = false) -> PremeetingInputs {
        PremeetingInputs.make(callSession: callSession, phase: phase, notice: notice, noticeText: noticeText,
                              outcomeId: outcomeId, outcomeKind: outcomeKind, outcomeServerText: serverText,
                              isWebinarAttendee: isWebinarAttendee, hasBeenAdmittedThisSession: admitted,
                              currentRoomId: currentRoomId, currentJoinMode: .webinarAttendee, accountName: guestName,
                              joinFailureCategory: category, joinFailureCode: code, entrySocketConnected: socketConnected)
    }

    private func openAnswered(_ answer: WebinarLookupAnswer, hooks: ENT9HookRecorder, clock: ENT9Clock = ENT9Clock(),
                              guestName: String = "Avery") async -> PremeetingPresenter {
        hooks.answers = [answer]
        hooks.repeatsLastAnswer = true
        let presenter = presenter(hooks: hooks, clock: clock, guestName: guestName)
        let routeId = openLanding(presenter)
        presenter.webinarDidAppear(routeId: routeId)
        _ = await ent9Settle { presenter.webinar?.status != .loading }
        return presenter
    }

    @Test func lookupStatusFollowsTheWebOpenRule() {
        let now = Self.t0
        #expect(WebinarLandingPolicy.lookupStatus(nil, nowMillis: now) == .loading)
        #expect(WebinarLandingPolicy.lookupStatus(WebinarLookupAnswer.lookupFailed, nowMillis: now) == .failed)
        #expect(WebinarLandingPolicy.lookupStatus(WebinarLookupAnswer.unscheduled, nowMillis: now) == .openNow)
        #expect(WebinarLandingPolicy.lookupStatus(Self.live(), nowMillis: now) == .openNow)
        #expect(WebinarLandingPolicy.lookupStatus(Self.status(Self.live(), "ended"), nowMillis: now) == .ended)
        #expect(WebinarLandingPolicy.lookupStatus(Self.status(Self.live(), "CANCELLED"), nowMillis: now) == .cancelled)
        let early = Self.scheduled(startsIn: 761000.0, earlyMinutes: 10)
        #expect(WebinarLandingPolicy.lookupStatus(early, nowMillis: now) == .early)
        #expect(WebinarLandingPolicy.lookupStatus(early, nowMillis: now + 161000.0) == .openNow, "open at start minus 10 min")
        #expect(WebinarLandingPolicy.lookupStatus(early, nowMillis: now + 160999.0) == .early)
        let noStart = Self.scheduled(startsIn: -Self.t0, earlyMinutes: 0)
        #expect(WebinarLandingPolicy.opensAtMillis(noStart) == 0.0)
        #expect(WebinarLandingPolicy.lookupStatus(noStart, nowMillis: now) == .openNow, "no start time is open")
        #expect(WebinarLandingPolicy.openWakeDelayMillis(early, nowMillis: now) == 161000.0)
        #expect(WebinarLandingPolicy.openWakeDelayMillis(Self.live(), nowMillis: now) == nil)
        #expect(WebinarLandingPolicy.openWakeDelayMillis(nil, nowMillis: now) == nil)
    }

    @Test func theLegacyOpenRuleAndTheLandingAgree() {
        let vectors: [(String?, Double?, Int?)] = [("live", nil, nil), ("ended", Self.t0 - 1.0, 0), ("cancelled", nil, nil),
                                                   ("scheduled", Self.t0 + 600000.0, 10), ("scheduled", Self.t0 + 600001.0, 10),
                                                   (nil, Self.t0 + 1.0, nil), (nil, nil, nil)]
        for vector in vectors {
            let webinar = NativeScheduledWebinar(linkSlug: Self.slug, title: nil, hostName: nil, scheduledStartAt: vector.1,
                                                 scheduledEndAt: nil, status: vector.0, earlyEntryMinutes: vector.2,
                                                 requiresInviteCode: nil, webinarLink: nil, clientId: nil)
            let answer = NativeWebinarLookupService.answer(from: webinar)
            #expect(webinar.opensForAttendee(nowMillis: Self.t0) == WebinarLandingPolicy.isOpen(answer, nowMillis: Self.t0),
                    "\(vector)")
        }
    }

    @Test func theCardSaysOneThingAndOffersOneButtonInEveryState() {
        let now = Self.t0
        let live = Self.live()
        func card(_ status: WebinarLandingStatus, _ answer: WebinarLookupAnswer?,
                  failure: WebinarLandingFailure = .none) -> WebinarCard? {
            WebinarLandingPolicy.card(status: status, answer: answer, failure: failure, nowMillis: now)
        }
        let window = Self.scheduled(startsIn: 120000.0, earlyMinutes: 10)
        #expect(card(.loading, nil) == nil, "nothing is claimed before the server answers")
        #expect(card(.early, window) == WebinarCard(title: .startsIn, detail: .opensBefore, button: .addToCalendar))
        #expect(card(.early, Self.scheduled(startsIn: 120000.0, earlyMinutes: 0))
                == WebinarCard(title: .startsIn, detail: .opensAtStart, button: .addToCalendar))
        #expect(card(.openNow, live) == WebinarCard(title: .live, detail: .listenOnly, button: .startWatching))
        #expect(card(.openNow, WebinarLookupAnswer.unscheduled)?.title == .live)
        #expect(card(.openNow, window)?.title == .startingSoon, "the early entry window is not live yet")
        for joining in [WebinarLandingStatus.joining, .almostThere] {
            #expect(card(joining, live) == WebinarCard(title: .live, detail: .listenOnly, button: .joining), "\(joining): only the button changes")
        }
        #expect(card(.waitingForHost, live) == WebinarCard(title: .startingSoon, detail: .hostGettingReady, button: .leave))
        #expect(card(.ended, nil) == WebinarCard(title: .ended, detail: .askForRecording, button: .home))
        #expect(card(.cancelled, nil) == WebinarCard(title: .cancelled, detail: .askForUpdate, button: .home))
        #expect(card(.locked, live) == WebinarCard(title: .locked, detail: .noOneElse, button: .home))
        #expect(card(.full, live) == WebinarCard(title: .full, detail: .noRoom, button: .home))
        #expect(card(.unavailable, live) == WebinarCard(title: .notAvailable, detail: .checkLink, button: .home))
        #expect(card(.failed, live, failure: .lookup) == WebinarCard(title: .couldNotLoad, detail: .checkConnection, button: .tryAgain))
        #expect(card(.failed, live, failure: .join) == WebinarCard(title: .couldNotJoin, detail: .checkConnection, button: .tryAgain))
    }

    @Test func theLegalLineShowsOnlyWhereTheButtonJoins() {
        func card(_ status: WebinarLandingStatus, failure: WebinarLandingFailure = .none) -> WebinarCard? {
            WebinarLandingPolicy.card(status: status, answer: Self.live(), failure: failure, nowMillis: Self.t0)
        }
        for status in [WebinarLandingStatus.openNow, .joining, .almostThere] {
            #expect(card(status)?.asksAgreement == true, "\(status)")
        }
        #expect(card(.failed, failure: .join)?.asksAgreement == true)
        #expect(card(.failed, failure: .lookup)?.asksAgreement == false)
        for status in [WebinarLandingStatus.early, .waitingForHost, .ended, .cancelled, .locked, .full, .unavailable] {
            #expect(card(status)?.asksAgreement == false, "\(status)")
        }
    }

    @Test func aChangeOfWordsIsReadOutAndACountdownIsNot() throws {
        func card(_ status: WebinarLandingStatus) throws -> WebinarCard {
            try #require(WebinarLandingPolicy.card(status: status, answer: Self.live(), failure: .none, nowMillis: Self.t0))
        }
        #expect(try card(.openNow).announces(after: card(.early)))
        #expect(try card(.openNow).announces(after: nil), "the first result after loading is spoken")
        #expect(try card(.ended).announces(after: nil))
        #expect(try !card(.early).announces(after: nil))
        #expect(try card(.waitingForHost).announces(after: card(.joining)))
        #expect(try card(.ended).announces(after: card(.waitingForHost)))
        #expect(try !card(.joining).announces(after: card(.openNow)), "the words are the same, the button says it is joining")
        #expect(try !card(.early).announces(after: card(.openNow)), "a countdown would talk every second")
    }

    @Test func attendeeJoinFailuresMapToTheirStates() {

        #expect(WebinarLandingPolicy.joinFailureStatus(category: "unknown", diagnosticCode: "message.unrecognized",
                                                       serverText: "Webinar is not live.") == .waitingForHost)

        let notLive = MeetingErrorClassifier.classify(serverMessage: "Webinar is not live.", context: .join)
        #expect(notLive.category == .rejectedByServer && notLive.serverText == "Webinar is not live.")
        #expect(WebinarLandingPolicy.joinFailureStatus(category: notLive.category.rawValue, diagnosticCode: notLive.diagnosticCode,
                                                       serverText: notLive.serverText) == .waitingForHost)
        let locked = MeetingErrorClassifier.classify(serverMessage: "Webinar is locked.", context: .join)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: locked.category.rawValue, diagnosticCode: locked.diagnosticCode,
                                                       serverText: locked.serverText) == .locked)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: MeetingErrorCategory.lockedByHost.rawValue,
                                                       diagnosticCode: "message.locked", serverText: "") == .locked)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: "unknown", diagnosticCode: "", serverText: "Webinar is full.") == .full)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: "unknown", diagnosticCode: "",
                                                       serverText: "Webinar is not enabled.") == .unavailable)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: MeetingErrorCategory.roomNotFound.rawValue, diagnosticCode: "",
                                                       serverText: "") == .unavailable)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: MeetingErrorCategory.attendeeOnly.rawValue, diagnosticCode: "",
                                                       serverText: "") == .unavailable)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: MeetingErrorCategory.roomEnded.rawValue, diagnosticCode: "",
                                                       serverText: "") == .ended)
        #expect(WebinarLandingPolicy.joinFailureStatus(category: MeetingErrorCategory.serverUnreachable.rawValue,
                                                       diagnosticCode: "url.unreachable", serverText: "") == .failed)
        #expect(WebinarLandingPolicy.isInviteCodeError("Enter the webinar invite code to join."))
        #expect(!WebinarLandingPolicy.isInviteCodeInvalid("Enter the webinar invite code to join."))
        #expect(WebinarLandingPolicy.isInviteCodeInvalid("Invalid webinar invite code. Check it and try again."))
        #expect(!WebinarLandingPolicy.isInviteCodeError("No room found. Double-check the code and try again."))
    }

    @Test func theNameIsNeededOnlyForAGuestWithoutOneAndCapsAt40() {

        #expect(WebinarLandingPolicy.needsName(isSignedIn: false, accountName: ""))
        #expect(WebinarLandingPolicy.needsName(isSignedIn: false, accountName: "   "))
        #expect(!WebinarLandingPolicy.needsName(isSignedIn: false, accountName: "Avery"))
        #expect(!WebinarLandingPolicy.needsName(isSignedIn: true, accountName: "Avery Chen"))
        let long = String(repeating: "a", count: 45)
        #expect(WebinarLandingPolicy.displayName(isSignedIn: false, accountName: "", nameDraft: long).count <= DisplayNamePolicy.limit)
        #expect(WebinarLandingPolicy.displayName(isSignedIn: false, accountName: "Avery", nameDraft: "Typed") == "Avery")
        #expect(WebinarLandingPolicy.displayName(isSignedIn: false, accountName: "", nameDraft: "  Sam   Lee ") == "Sam Lee")
        #expect(!WebinarLandingPolicy.isPrimaryEnabled(status: .openNow, needsName: true, nameDraft: " ", needsInviteCode: false,
                                                       inviteDraft: "", linkHasInviteCode: false))
        #expect(WebinarLandingPolicy.isPrimaryEnabled(status: .openNow, needsName: true, nameDraft: "Sam", needsInviteCode: false,
                                                      inviteDraft: "", linkHasInviteCode: false))
        #expect(!WebinarLandingPolicy.isPrimaryEnabled(status: .openNow, needsName: false, nameDraft: "", needsInviteCode: true,
                                                       inviteDraft: "", linkHasInviteCode: false))
        #expect(WebinarLandingPolicy.isPrimaryEnabled(status: .openNow, needsName: false, nameDraft: "", needsInviteCode: true,
                                                      inviteDraft: "", linkHasInviteCode: true))
        for status in WebinarLandingStatus.allCases where status != .openNow {
            #expect(!WebinarLandingPolicy.isPrimaryEnabled(status: status, needsName: false, nameDraft: "", needsInviteCode: false,
                                                           inviteDraft: "", linkHasInviteCode: false), "\(status)")
        }
    }

    @Test func onlyWaitingStatesAskTheServerAgain() {
        for status in WebinarLandingStatus.allCases {
            #expect(WebinarLandingPolicy.refetches(status) == [.loading, .early, .openNow, .waitingForHost].contains(status), "\(status)")
            #expect(WebinarLandingPolicy.isJoining(status) == (status == .joining || status == .almostThere))
        }
    }

    @Test func theCountdownRangeIsClampedAndSplitIntoParts() {

        #expect(WebinarLandingPolicy.countdownEndMillis(startsAtMillis: Self.t0, nowMillis: Self.t0 + 5000.0) == Self.t0 + 5000.0)
        #expect(WebinarLandingPolicy.countdownEndMillis(startsAtMillis: Self.t0 + 5000.0, nowMillis: Self.t0) == Self.t0 + 5000.0)
        #expect(WebinarLandingPolicy.countdown(remainingMillis: 761000.0) == WebinarCountdown(hours: 0, minutes: 12, seconds: 41))
        #expect(WebinarLandingPolicy.countdown(remainingMillis: 3725999.0) == WebinarCountdown(hours: 1, minutes: 2, seconds: 5))
        #expect(WebinarLandingPolicy.countdown(remainingMillis: 90000000.0) == WebinarCountdown(hours: 25, minutes: 0, seconds: 0))
        #expect(WebinarLandingPolicy.countdown(remainingMillis: -1.0) == WebinarCountdown(hours: 0, minutes: 0, seconds: 0))
        #expect(WebinarLandingPolicy.eventEndMillis(startsAtMillis: Self.t0, endsAtMillis: Self.t0 + 600000.0) == Self.t0 + 600000.0)
        #expect(WebinarLandingPolicy.eventEndMillis(startsAtMillis: Self.t0, endsAtMillis: 0.0) == Self.t0 + 3600000.0)
        #expect(WebinarLandingPolicy.shareLink(slug: Self.slug, serverLink: " https://example.org/w/x ") == "https://example.org/w/x")
        #expect(WebinarLandingPolicy.shareLink(slug: Self.slug, serverLink: "") == EntryPolicies.recentLink(roomId: Self.slug, isWebinar: true))
    }

    @Test func theLookupProjectionBecomesScalars() throws {
        let json = """
        {"linkSlug":"design-systems-week","title":"  Design Systems Week ","hostName":" ACM-VIT ","scheduledStartAt":1793103161000,
         "scheduledEndAt":1793106761000,"status":"Scheduled","earlyEntryMinutes":-3,"requiresInviteCode":true,
         "webinarLink":"https://conclave.acmvit.in/w/design-systems-week","clientId":"conclave","publicAccess":true}
        """
        let webinar = try JSONDecoder().decode(NativeScheduledWebinar.self, from: Data(json.utf8))
        let answer = NativeWebinarLookupService.answer(from: webinar)
        #expect(answer.outcome == .found)
        #expect(answer.title == "Design Systems Week" && answer.hostName == "ACM-VIT")
        #expect(answer.status == "scheduled")
        #expect(answer.startsAtMillis == 1793103161000.0 && answer.endsAtMillis == 1793106761000.0)
        #expect(answer.earlyEntryMinutes == 0, "a negative window clamps to 0")
        #expect(answer.requiresInviteCode && answer.link == "https://conclave.acmvit.in/w/design-systems-week")
        let bare = try JSONDecoder().decode(NativeScheduledWebinar.self, from: Data("{}".utf8))
        let empty = NativeWebinarLookupService.answer(from: bare)
        #expect(empty.title.isEmpty && empty.startsAtMillis == 0.0 && empty.status.isEmpty && !empty.requiresInviteCode)
        #expect(WebinarLookupAnswer.unscheduled.outcome == .notScheduled && WebinarLookupAnswer.lookupFailed.outcome == .failed)
    }

    @Test func aWebinarLinkOpensTheLandingAndNeverJoinsOnArrival() async {

        let hooks = ENT9HookRecorder()
        hooks.answers = [Self.live()]
        hooks.repeatsLastAnswer = true
        let presenter = presenter(hooks: hooks)
        let routeId = openLanding(presenter)
        #expect(presenter.path.last?.kind == .webinarLanding)
        #expect(presenter.webinar?.routeId == routeId && presenter.webinar?.status == .loading)
        #expect(presenter.webinar?.slug == Self.slug)
        #expect(presenter.lobbyStatus == nil && presenter.lobbyMedia == nil, "no lobby, no preview")
        #expect(presenter.webinarLookupCount == 0 && presenter.liveTaskCount == 0, "nothing runs before the landing is visible")
        presenter.webinarDidAppear(routeId: routeId)
        #expect(await ent9Settle { presenter.webinar?.status == .openNow })
        #expect(presenter.webinar?.title == "Design Systems Week" && presenter.webinar?.hostName == "ACM-VIT")
        #expect(presenter.webinar?.card?.title == .live && presenter.webinar?.card?.button == .startWatching)
        #expect(presenter.webinar?.needsName == false && presenter.webinar?.isPrimaryEnabled == true)
        #expect(presenter.webinar?.nameLimit == 40)
        try? await Task.sleep(nanoseconds: 30_000_000)
        #expect(hooks.joins.isEmpty && presenter.webinarJoinRequestCount == 0, "no join until Start Watching")
        #expect(hooks.commands.isEmpty)
        presenter.startWatching()
        #expect(hooks.joins.count == 1)
        let request = hooks.joins.first
        #expect(request?.slug == Self.slug && request?.displayName == "Avery" && request?.isGuest == true)
        #expect(request?.webinarInviteCode == nil && request?.title == "Design Systems Week")
        #expect(presenter.webinar?.status == .joining && presenter.webinar?.card?.button == .joining)
        presenter.apply(Self.inputs(phase: .entering))
        #expect(presenter.path.last?.kind == .webinarLanding, "no lobby covers the landing while entering")
        #expect(presenter.webinar?.status == .joining)
        presenter.apply(Self.inputs(phase: .entering, socketConnected: true))
        #expect(presenter.webinar?.status == .almostThere)
        presenter.startWatching()
        #expect(hooks.joins.count == 1, "Start Watching does nothing while joining")
    }

    @Test func theNameFieldCapsAt40AndGatesStartWatching() async {

        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(Self.live(), hooks: hooks, guestName: "")
        #expect(presenter.webinar?.status == .openNow && presenter.webinar?.needsName == true)
        #expect(presenter.webinar?.isPrimaryEnabled == false)
        presenter.startWatching()
        #expect(hooks.joins.isEmpty)
        presenter.setWebinarName(String(repeating: "n", count: 41))
        #expect(presenter.webinarNameText.count == 40, "the 41st character is rejected")
        #expect(presenter.webinar?.isPrimaryEnabled == true)
        let published = presenter.snapshotPublishCount
        presenter.setWebinarName(String(repeating: "n", count: 40))
        #expect(presenter.snapshotPublishCount == published, "an unchanged name publishes nothing")
        presenter.startWatching()
        #expect(hooks.joins.first?.displayName.count == 40 && hooks.joins.first?.isGuest == true)
    }

    @Test func joinFailuresAfterStartWatchingShowOnTheLanding() async {
        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(Self.live(), hooks: hooks)
        presenter.startWatching()
        presenter.apply(Self.inputs(phase: .entering))
        presenter.apply(Self.inputs(phase: .outcome, outcomeId: 1, outcomeKind: .joinFailed, serverText: "Webinar is locked.",
                                    category: MeetingErrorCategory.lockedByHost.rawValue, code: "message.locked"))
        #expect(presenter.path.last?.kind == .webinarLanding && presenter.lobbyStatus == nil, "no failed lobby is pushed")
        #expect(presenter.webinar?.card?.title == .locked && presenter.webinar?.card?.button == .home)

        presenter.apply(Self.inputs(callSession: 2, phase: .entering))
        presenter.apply(Self.inputs(callSession: 2, phase: .outcome, outcomeId: 2, outcomeKind: .joinFailed,
                                    category: MeetingErrorCategory.serverUnreachable.rawValue, code: "url.unreachable"))
        #expect(presenter.webinar?.status == .failed && presenter.webinar?.failure == .join)
        #expect(presenter.webinar?.card?.title == .couldNotJoin && presenter.webinar?.card?.button == .tryAgain)
        presenter.retryWebinar()
        #expect(hooks.joins.count == 2)
        #expect(presenter.webinar?.status == .joining, "Try Again shows Getting You In before the session moves")

        presenter.apply(Self.inputs(callSession: 3, phase: .entering))
        presenter.apply(Self.inputs(callSession: 3, phase: .outcome, outcomeId: 3, outcomeKind: .joinFailed,
                                    serverText: "Webinar is full."))
        #expect(presenter.webinar?.status == .full)
        presenter.webinarBackHome()
        #expect(presenter.path.isEmpty && presenter.webinar == nil)
        #expect(hooks.commands.last == PremeetingCommand.dismissOutcome.rawValue)
    }

    @Test func theWaitForTheHostRetriesOnItsOwnOnRefetch() async {
        let hooks = ENT9HookRecorder()
        let clock = ENT9Clock()
        let presenter = await openAnswered(Self.live(), hooks: hooks, clock: clock)
        presenter.startWatching()
        presenter.apply(Self.inputs(phase: .entering))
        presenter.apply(Self.inputs(phase: .outcome, outcomeId: 1, outcomeKind: .joinFailed, serverText: "Webinar is not live.",
                                    category: "unknown", code: "message.unrecognized"))
        #expect(presenter.webinar?.status == .waitingForHost && presenter.webinar?.card?.title == .startingSoon)
        #expect(presenter.webinarTaskCount >= 1, "the refetch keeps running while waiting for the host")
        clock.now += 10.0
        #expect(await ent9Settle { hooks.joins.count == 2 }, "the refetch that reads open retries the join")
        presenter.apply(Self.inputs(callSession: 2, phase: .entering))
        #expect(presenter.webinar?.status == .waitingForHost, "the automatic retry keeps saying it waits")

        presenter.apply(Self.inputs(callSession: 2, phase: .outcome, outcomeId: 2, outcomeKind: .joinFailed,
                                    serverText: "Webinar is not live."))
        hooks.answers = [Self.status(Self.live(), "ended")]
        clock.now += 10.0
        #expect(await ent9Settle { presenter.webinar?.status == .ended })
        #expect(presenter.webinarTaskCount == 0, "ended stops the refetch")
    }

    @Test func formErrorsRevealTheInviteFieldOrSayUnavailable() async {
        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(Self.live(), hooks: hooks)
        presenter.startWatching()
        presenter.apply(Self.inputs(phase: .entering))
        presenter.apply(Self.inputs(phase: .home, notice: .formError, noticeText: "Enter the webinar invite code to join."))
        #expect(presenter.webinar?.status == .openNow && presenter.webinar?.needsInviteCode == true)
        #expect(presenter.webinar?.inviteCodeInvalid == false && presenter.webinar?.isPrimaryEnabled == false)
        presenter.setWebinarInviteCode("SECRET")
        #expect(presenter.webinar?.isPrimaryEnabled == true)
        presenter.startWatching()
        #expect(hooks.joins.last?.webinarInviteCode == "SECRET")
        presenter.apply(Self.inputs(callSession: 2, phase: .entering))
        presenter.apply(Self.inputs(callSession: 2, phase: .home, notice: .formError,
                                    noticeText: "Invalid webinar invite code. Check it and try again."))
        #expect(presenter.webinar?.inviteCodeInvalid == true)
        presenter.setWebinarInviteCode("SECRET2")
        #expect(presenter.webinar?.inviteCodeInvalid == false)
        presenter.startWatching()
        presenter.apply(Self.inputs(callSession: 3, phase: .entering))
        presenter.apply(Self.inputs(callSession: 3, phase: .home, notice: .formError,
                                    noticeText: "No room found. Double-check the code and try again."))
        #expect(presenter.webinar?.card?.title == .notAvailable && presenter.webinar?.card?.button == .home)
    }

    @Test func theLookupSaysWhenAnInviteCodeIsNeededUnlessTheLinkCarriesOne() async {
        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(Self.live(requiresInviteCode: true), hooks: hooks)
        #expect(presenter.webinar?.needsInviteCode == true)
        let withCode = ENT9HookRecorder()
        withCode.answers = [Self.live(requiresInviteCode: true)]
        withCode.repeatsLastAnswer = true
        let linked = self.presenter(hooks: withCode)
        let routeId = openLanding(linked, link: Self.link + "?inviteCode=ABC123")
        linked.webinarDidAppear(routeId: routeId)
        #expect(await ent9Settle { linked.webinar?.status == .openNow })
        #expect(linked.webinar?.needsInviteCode == false && linked.webinar?.isPrimaryEnabled == true)
    }

    @Test func cancelWhileJoiningReturnsToTheLandingAndBackLeaves() async {
        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(Self.live(), hooks: hooks)
        presenter.startWatching()
        presenter.apply(Self.inputs(phase: .entering))
        #expect(presenter.webinar?.status == .joining)
        presenter.cancelJoin()
        #expect(hooks.commands == [PremeetingCommand.leave.rawValue])
        #expect(presenter.webinar?.status == .openNow, "Cancel returns the landing to its lookup state")

        presenter.startWatching()
        presenter.setPath([])
        #expect(hooks.commands.last == PremeetingCommand.leave.rawValue)
        #expect(presenter.webinar == nil && presenter.liveTaskCount == 0)
    }

    @Test func earlyFlipsToOpenOnTheWakeOrOnSceneActive() async {

        let hooks = ENT9HookRecorder()
        let clock = ENT9Clock()
        let presenter = await openAnswered(Self.scheduled(startsIn: 60000.0, earlyMinutes: 0), hooks: hooks, clock: clock)
        #expect(presenter.webinar?.status == .early && presenter.webinar?.card?.title == .startsIn)
        #expect(presenter.webinar?.startsAtMillis == Self.t0 + 60000.0 && presenter.webinar?.card?.button == .addToCalendar)
        #expect(presenter.webinarTaskCount == 2)
        let revision = presenter.webinar?.revision ?? 0
        presenter.webinarSceneDidChange(isActive: false)
        #expect(presenter.webinarTaskCount == 0, "nothing runs while the scene is inactive")
        #expect(presenter.webinar?.revision == revision, "the snapshot never changes for the clock alone")
        clock.now = Self.t0 + 61000.0
        presenter.webinarSceneDidChange(isActive: true)
        #expect(presenter.webinar?.status == .openNow, "the scene-active refresh flips the status at once")
        #expect(WebinarLandingPolicy.countdownEndMillis(startsAtMillis: Self.t0 + 60000.0, nowMillis: clock.now) == clock.now)
    }

    @Test func aFailedLookupOffersTryAgainAndAFailedRefetchKeepsTheAnswer() async {
        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(WebinarLookupAnswer.lookupFailed, hooks: hooks)
        #expect(presenter.webinar?.status == .failed && presenter.webinar?.failure == .lookup)
        #expect(presenter.webinar?.card?.button == .tryAgain && presenter.webinarTaskCount == 0)
        hooks.answers = [Self.live()]
        presenter.retryWebinar()
        #expect(await ent9Settle { presenter.webinar?.status == .openNow })
        let clock = ENT9Clock()
        let other = ENT9HookRecorder()
        let kept = await openAnswered(Self.live(), hooks: other, clock: clock)
        other.answers = [WebinarLookupAnswer.lookupFailed]
        let lookups = kept.webinarLookupCount
        clock.now += 10.0
        #expect(await ent9Settle { kept.webinarLookupCount > lookups })
        #expect(kept.webinar?.status == .openNow, "a failed refetch keeps the last good answer")
    }

    @Test func endedAndCancelledStopTheRefetchAndGoHome() async {
        for status in ["ended", "cancelled"] {
            let hooks = ENT9HookRecorder()
            let presenter = await openAnswered(Self.status(Self.live(), status), hooks: hooks)
            #expect(presenter.webinar?.status.rawValue == status)
            #expect(presenter.webinar?.card?.title.rawValue == status && presenter.webinar?.card?.button == .home)
            #expect(presenter.webinarTaskCount == 0)
            presenter.webinarBackHome()
            #expect(presenter.path.isEmpty && presenter.webinar == nil)
        }
    }

    @Test func tasksStopWhenTheLandingLeaves() async {
        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(Self.live(), hooks: hooks)
        let routeId = presenter.path.last?.id ?? -1
        #expect(presenter.webinarTaskCount == 1)
        presenter.webinarDidDisappear(routeId: routeId)
        #expect(presenter.webinarTaskCount == 0)
        presenter.webinarDidAppear(routeId: routeId)
        #expect(presenter.webinarTaskCount == 1)
        presenter.setPath([])
        #expect(presenter.webinarTaskCount == 0 && presenter.webinar == nil)
        let lookups = presenter.webinarLookupCount
        try? await Task.sleep(nanoseconds: 30_000_000)
        #expect(presenter.webinarLookupCount == lookups, "no lookup after the landing left")
    }

    @Test func theAttendeeCallIsRecordedByTheLandingSlugAndTitle() async {
        let hooks = ENT9HookRecorder()
        let presenter = await openAnswered(Self.live(), hooks: hooks)
        presenter.startWatching()
        presenter.apply(Self.inputs(phase: .entering, currentRoomId: Self.slug))
        presenter.apply(Self.inputs(phase: .inCall, admitted: true, currentRoomId: "internal-room-42"))
        #expect(presenter.root.root == .call)
        let record = presenter.recentRecords.first
        #expect(record?.roomId == Self.slug && record?.title == "Design Systems Week")
        #expect(record?.isWebinar == true && record?.recentRole == .attendee)
        #expect(presenter.home.recents.isEmpty || presenter.home.recents.first?.routeKind == .webinarLanding)
    }

    @Test func everyWebinarFixtureOpensTheLandingThroughTheIntake() {
        let states = PremeetingFixtureState.allCases.filter { WebinarLandingFixtureScript.isWebinarFixture($0) }
        #expect(states.count == 18)
        for state in states {
            let session = PremeetingFixtureSession(state: state)
            session.start()
            defer { session.stop() }
            #expect(session.premeeting.path.last?.kind == .webinarLanding, "\(state)")
            #expect(session.premeeting.webinar?.slug == WebinarLandingFixtureScript.slug, "\(state)")
            #expect(session.premeeting.webinar?.status == .loading, "\(state): the lookup waits for the landing to appear")
            #expect(session.premeeting.webinarJoinRequestCount == 0, "\(state)")
            #expect(session.premeeting.webinarCalendarResolverDisabled == (state == .webinarNoCalendar), "\(state)")
        }
        #expect(!WebinarLandingFixtureScript.isWebinarFixture(.lobbyNewMeeting))
        #expect(PremeetingFixtureScript.state(named: "lobby-new-meeting") == .lobbyNewMeeting, "restored after batch 7")
    }

    @Test func theFixtureAnswersCoverEveryStatus() async {
        let expected: [PremeetingFixtureState: WebinarLandingStatus] = [
            .webinarEarly: .early, .webinarEarlyOneMinute: .early, .webinarEarlyShort: .early, .webinarNoCalendar: .early,
            .webinarOpen: .openNow, .webinarNameNeeded: .openNow, .webinarInviteCode: .openNow, .webinarEnded: .ended,
            .webinarCancelled: .cancelled, .webinarFailed: .failed, .webinarJoining: .joining,
            .webinarAlmostThere: .almostThere, .webinarWaitingHost: .waitingForHost, .webinarLocked: .locked,
            .webinarFull: .full, .webinarUnavailable: .unavailable
        ]
        for (state, status) in expected {
            let session = PremeetingFixtureSession(state: state)
            session.premeeting.nowMillis = { Self.t0 }
            session.start()
            defer { session.stop() }
            let routeId = session.premeeting.path.last?.id ?? -1
            session.premeeting.webinarDidAppear(routeId: routeId)
            #expect(await ent9Settle(seconds: 4.0) { session.premeeting.webinar?.status == status }, "\(state)")
        }
        let early = WebinarLandingFixtureScript.answer(for: .webinarEarly, startedAtMillis: Self.t0)
        #expect(early.startsAtMillis - Self.t0 == 761000.0 && early.earlyEntryMinutes == 10)
        #expect(WebinarLandingFixtureScript.answer(for: .webinarEarlyOneMinute, startedAtMillis: Self.t0).earlyEntryMinutes == 1)
        #expect(WebinarLandingFixtureScript.guestName(for: .webinarNameNeeded).isEmpty)
    }

    @Test func theLoadingFixtureStaysLoadingAndTheToCallFixtureReachesTheCall() async {
        let loading = PremeetingFixtureSession(state: .webinarLoading)
        loading.start()
        defer { loading.stop() }
        loading.premeeting.webinarDidAppear(routeId: loading.premeeting.path.last?.id ?? -1)
        try? await Task.sleep(nanoseconds: 50_000_000)
        #expect(loading.premeeting.webinar?.status == .loading)
        let toCall = PremeetingFixtureSession(state: .webinarToCall)
        toCall.start()
        defer { toCall.stop() }
        toCall.premeeting.webinarDidAppear(routeId: toCall.premeeting.path.last?.id ?? -1)
        #expect(await ent9Settle(seconds: 6.0) { toCall.premeeting.root.root == .call })
        #expect(toCall.premeeting.recentRecords.first?.roomId == WebinarLandingFixtureScript.slug)
    }
}

final class ENT9Clock {
    var now = 1793102400000.0
}

@MainActor
private final class ENT9HookRecorder {
    let hooks = WebinarLandingHooks()
    var answers: [WebinarLookupAnswer] = []
    var repeatsLastAnswer = false
    var lookups: [String] = []
    var joins: [WebinarJoinRequest] = []
    var commands: [String] = []

    init() {

        hooks.lookup = { [weak self] slug, clientId in
            guard let self else { return WebinarLookupAnswer.lookupFailed }
            self.lookups.append(slug + "|" + clientId)
            if self.answers.count > 1 {
                return self.answers.removeFirst()
            }
            if let last = self.answers.first {
                if !self.repeatsLastAnswer {
                    self.answers.removeFirst()
                }
                return last
            }
            return WebinarLookupAnswer.lookupFailed
        }
        hooks.join = { [weak self] request in
            self?.joins.append(request)
        }
    }
}

#if os(macOS)
@MainActor
struct ENT9WebinarCodeJoinTests {
    @Test func aWrongCodeIsNamedAfterTheServerAsksForOne() async {
        let viewModel = isolatedViewModel()
        viewModel.testDetachHostNetworkMonitor()
        viewModel.state = MeetingState(userId: "local@example.com#local-session", sessionId: "local-session")
        var answers = ["Webinar invite code required.", "Invalid webinar invite code."]
        viewModel.testJoinFetch = {
            throw NSError(domain: "Conclave", code: 1, userInfo: [NSLocalizedDescriptionKey: answers.removeFirst()])
        }
        let hooks = WebinarLandingHooks()
        hooks.lookup = { _, _ in WebinarLookupAnswer.unscheduled }
        hooks.join = { [weak viewModel] request in
            viewModel?.joinRoom(roomId: request.slug, displayName: request.displayName, joinMode: .webinarAttendee,
                                webinarInviteCode: request.webinarInviteCode, clientId: "test-client")
        }
        let landing = viewModel.premeeting
        landing.webinarHooks = hooks
        landing.handleIncomingURL("https://conclave.acmvit.in/w/design-systems-week")
        landing.webinarDidAppear(routeId: landing.path.last?.id ?? -1)
        #expect(await ent9Settle { landing.webinar?.status == .openNow })
        landing.setWebinarName("Avery")

        landing.startWatching()
        #expect(await ent9Settle { landing.webinar?.needsInviteCode == true })
        #expect(landing.webinar?.inviteCodeInvalid == false)

        landing.setWebinarInviteCode("WRONG")
        landing.startWatching()
        #expect(landing.webinar?.status == .joining)
        #expect(await ent9Settle { landing.webinar?.inviteCodeInvalid == true })
        #expect(landing.webinar?.status == .openNow)
    }
}
#endif

@MainActor
private func ent9Settle(seconds: Double = 2.0, _ condition: () -> Bool) async -> Bool {
    let attempts = Int(seconds * 500.0)
    for _ in 0..<attempts {
        if condition() { return true }
        try? await Task.sleep(nanoseconds: 2_000_000)
    }
    return condition()
}
#endif
