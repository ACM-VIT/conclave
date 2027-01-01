#if !SKIP
import Foundation
import Testing
@testable import Conclave

struct EntryCardPolicyTests {
    private static let samuel = WaitingFor(hostPresent: true, hostName: "Samuel")
    private static let someone = WaitingFor(hostPresent: true, hostName: "")
    private static let nobody = WaitingFor(hostPresent: false, hostName: "")

    private func card(_ intent: LobbyIntent = .join, _ mode: LobbyMode = .editing, _ issue: LobbyIssue = .none,
                      text: String = "", needsName: Bool = false, needsCode: Bool = false, signedIn: Bool = false,
                      offline: Bool = false, checking: Bool = false, slow: Bool = false, reconnecting: Bool = false,
                      waitingFor: WaitingFor? = nil) -> EntryCard {
        EntryCardPolicy.card(EntryCardInputs.make(
            intent: intent, mode: mode, issue: issue, serverText: text, roomLabel: "rose-sora-luffy", needsName: needsName,
            needsInviteCode: needsCode, isSignedIn: signedIn, isOffline: offline, isCheckingCode: checking, isSlow: slow,
            isReconnecting: reconnecting, waitingFor: waitingFor))
    }

    private func expect(_ card: EntryCard, _ title: EntryCardTitle, _ detail: EntryCardDetail, _ button: EntryCardButton,
                        _ note: Comment? = nil, at place: SourceLocation = #_sourceLocation) {
        #expect(card.title == title, note, sourceLocation: place)
        #expect(card.detail == detail, note, sourceLocation: place)
        #expect(card.button == button, note, sourceLocation: place)
    }

    @Test func joiningChangesTheButtonAndNothingElse() {
        let ready = card()
        expect(ready, .readyToJoin, .roomAndPeople, .join)
        #expect(ready.detailText == "rose-sora-luffy" && ready.leading == .back && ready.showsSignIn && !ready.isBusy)
        let joining = card(.join, .connecting)
        #expect(joining.hasSameWords(as: ready))
        #expect(joining.button == .joining && joining.leading == .cancel && !joining.showsSignIn && joining.isBusy)
    }

    @Test func aNewMeetingAndAPromotionHaveTheirOwnWords() {
        expect(card(.newMeeting), .newMeeting, .roomCode, .start)
        expect(card(.newMeeting, .connecting), .newMeeting, .roomCode, .starting)
        expect(card(.newMeeting, checking: true), .newMeeting, .roomCode, .starting, "the code check looks like starting")
        expect(card(.newMeeting, .connecting, slow: true), .stillStarting, .takingLonger, .starting)
        expect(card(.newMeeting, .failed, .failedNetwork), .couldNotStart, .checkConnection, .tryAgain)
        let promotion = card(.promotion)
        expect(promotion, .joinAsSpeaker, .roomAndPeople, .joinAsSpeaker)
        #expect(promotion.leading == .cancel && !promotion.showsSignIn)
        expect(card(.promotion, .connecting), .joinAsSpeaker, .roomAndPeople, .joining)
        #expect(card(.promotion, offline: true).isButtonEnabled == false, "a promotion cannot be tried without a connection")
    }

    @Test func askingSaysWhoCanLetYouInByNameOnlyWhenThereIsOne() {
        let named = card(.join, .waiting, waitingFor: Self.samuel)
        expect(named, .askingToJoin, .hostCanLetIn, .cancel)
        #expect(named.detailText == "Samuel" && named.leading == .back && !named.showsSignIn && named.isBusy)
        expect(card(.join, .waiting, waitingFor: Self.someone), .askingToJoin, .someoneCanLetIn, .cancel)
        expect(card(.join, .waiting), .askingToJoin, .someoneCanLetIn, .cancel, "before the server has said anything")
        expect(card(.join, .waiting, waitingFor: Self.nobody), .nobodyHere, .askWhenSomeoneArrives, .cancel)
        expect(card(.join, .waiting, offline: true, waitingFor: Self.samuel), .offline, .keepsPlace, .cancel)
        expect(card(.join, .waiting, reconnecting: true, waitingFor: Self.samuel), .reconnecting, .keepsPlace, .cancel)
    }

    @Test func beingLetInKeepsTheCardStillUntilItTakesTooLong() {
        let asking = card(.join, .waiting, waitingFor: Self.samuel)
        #expect(card(.join, .connecting, waitingFor: Self.samuel) == asking)
        expect(card(.join, .connecting, slow: true, waitingFor: Self.samuel), .stillJoining, .takingLonger, .joining)
    }

    @Test func aSlowOrBrokenJoinSaysSoAndKeepsCancel() {
        for joining in [card(.join, .connecting, slow: true), card(.join, .connecting, reconnecting: true)] {
            expect(joining, .stillJoining, .takingLonger, .joining)
            #expect(joining.leading == .cancel)
        }
        expect(card(.join, .connecting, offline: true), .offline, .connectToJoin, .joining)
    }

    @Test func aRefusalNamesTheHostAndOffersToAskAgain() {
        let named = card(.join, .failed, .declined, waitingFor: Self.samuel)
        expect(named, .notLetIn, .hostDeclined, .askAgain)
        #expect(named.detailText == "Samuel" && named.leading == .back && named.isButtonEnabled)
        expect(card(.join, .failed, .declined), .notLetIn, .declined, .askAgain)
        expect(card(.join, .failed, .askedTooOften), .notLetIn, .askAgainLater, .askAgain)
    }

    @Test func everyFailureHasItsWordsAndItsButton() {
        let rows: [(LobbyIssue, EntryCardTitle, EntryCardDetail, EntryCardButton)] = [
            (.updateRequired, .updateNeeded, .versionTooOld, .update), (.offline, .offline, .connectToJoin, .tryAgain),
            (.signInRequired, .signInToJoin, .noGuests, .signIn), (.roomNotFound, .notFound, .checkCode, .tryAgain),
            (.inviteCodeInvalid, .inviteCode, .codeWrong, .join), (.failedMedia, .couldNotJoin, .mediaFailed, .tryAgain),
            (.failedServerBusy, .couldNotJoin, .serverBusy, .tryAgain), (.meetingEnded, .couldNotJoin, .meetingEnded, .tryAgain),
            (.failedNetwork, .couldNotJoin, .checkConnection, .tryAgain), (.failedUnknown, .couldNotJoin, .checkConnection, .tryAgain),
            (.appSuspended, .couldNotJoin, .appPaused, .openSettings)
        ]
        for mode in [LobbyMode.editing, .failed] {
            for (issue, title, detail, button) in rows {
                expect(card(.join, mode, issue), title, detail, button, "\(mode) \(issue)")
            }
        }
        let told = card(.join, .failed, .failedServerText, text: "  Webinar is full.  ")
        expect(told, .couldNotJoin, .serverText, .tryAgain)
        #expect(told.detailText == "Webinar is full")
        expect(card(.join, .failed, .failedServerText, text: " "), .couldNotJoin, .checkConnection, .tryAgain, "never an empty line")
    }

    @Test func aMissingNameWaitsForTheNameBeforeAnythingElse() {
        let nameless = card(needsName: true)
        expect(nameless, .readyToJoin, .nameMissing, .join)
        #expect(!nameless.isButtonEnabled)
        expect(card(.newMeeting, needsName: true), .newMeeting, .nameMissing, .start)
        #expect(!card(.join, .failed, .failedNetwork, needsName: true).isButtonEnabled)
        #expect(!card(offline: true).isBusy && !card(needsName: true, offline: true).isButtonEnabled)
        expect(card(.join, .editing, .signInRequired, needsName: true), .signInToJoin, .noGuests, .signIn, "signing in brings the name")
    }

    @Test func theInviteCodeIsAskedForOnTheSameCard() {
        expect(card(needsCode: true), .inviteCode, .codeNeeded, .join)
        expect(card(.join, .editing, .inviteCodeRequired, needsCode: true), .inviteCode, .codeNeeded, .join)
        expect(card(.join, .editing, .inviteCodeInvalid, needsCode: true), .inviteCode, .codeWrong, .join)
        expect(card(.join, .editing, .signInRequired, signedIn: true), .readyToJoin, .roomAndPeople, .join, "already signed in")
    }

    @Test func thePossibleButtonsCoverEveryStateSoTheirHeightCanBeKept() {
        let waits: [WaitingFor?] = [nil, Self.samuel, Self.someone, Self.nobody]
        for intent in LobbyIntent.allCases {
            let possible = Set(EntryCardButton.possible(for: intent).map(\.rawValue))
            for mode in LobbyMode.allCases {
                for issue in LobbyIssue.allCases {
                    for waitingFor in waits {
                        for flags in 0..<16 {
                            let shown = card(intent, mode, issue, needsName: flags & 1 != 0, needsCode: flags & 2 != 0,
                                             offline: flags & 4 != 0, slow: flags & 8 != 0, waitingFor: waitingFor)
                            #expect(possible.contains(shown.button.rawValue), "\(intent) \(mode) \(issue) \(shown.button)")
                            #expect(shown.isBusy == (mode == .waiting || mode == .connecting), "\(intent) \(mode) \(issue)")
                            if shown.isBusy { #expect(!shown.showsSignIn && shown.isButtonEnabled) }
                        }
                    }
                }
            }
        }
    }

    private func status(_ card: EntryCard, _ mode: LobbyMode, route: Int = 1) -> LobbyStatusSnapshot {
        LobbyStatusSnapshot(routeId: route, intent: .join, mode: mode, issue: .none, card: card)
    }

    @Test func aChangeIsReadOutOnceAndOnlyWhenItSaysSomethingNew() {
        let ready = status(card(), .editing)
        let joining = status(card(.join, .connecting), .connecting)
        let slow = status(card(.join, .connecting, slow: true), .connecting)
        let asking = status(card(.join, .waiting, waitingFor: Self.samuel), .waiting)
        let nobody = status(card(.join, .waiting, waitingFor: Self.nobody), .waiting)
        let letIn = status(card(.join, .connecting, waitingFor: Self.samuel), .connecting)
        let declined = status(card(.join, .failed, .declined, waitingFor: Self.samuel), .failed)
        func said(_ from: LobbyStatusSnapshot, _ to: LobbyStatusSnapshot) -> EntryCardAnnouncement {
            EntryCardPolicy.announcement(from: from, to: to)
        }
        #expect(said(ready, joining) == .joining)
        #expect(said(joining, slow) == .words)
        #expect(said(joining, asking) == .words)
        #expect(said(nobody, asking) == .words)
        #expect(said(asking, letIn) == .letIn, "the words stay, so the news has to be spoken")
        #expect(said(asking, declined) == .words)
        #expect(said(declined, joining) == .joining)
        #expect(said(joining, ready) == EntryCardAnnouncement.none, "Cancel goes back to words the person has heard")
        #expect(said(asking, asking) == EntryCardAnnouncement.none)
        #expect(said(status(card(), .editing, route: 2), asking) == EntryCardAnnouncement.none, "another page is not a change")
    }
}

@MainActor
struct EntryCardPresenterTests {
    private static let link = "https://conclave.acmvit.in/rose-sora-luffy"

    private final class Recorder {
        var commands: [PremeetingCommand] = []
        var settings = 0
        var opened: [String] = []
        var joins: [LobbyJoinRequest] = []
    }

    private func presenter(_ recorder: Recorder) -> PremeetingPresenter {
        let presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.onCommand = { recorder.commands.append($0) }
        presenter.storeOpener = { recorder.opened.append($0) }
        let hooks = LobbyCoreHooks()
        hooks.openSystemSettings = { recorder.settings += 1 }
        hooks.join = { recorder.joins.append($0) }
        presenter.lobbyHooks = hooks
        presenter.apply(PremeetingInputs.make(accountName: "Avery"))
        presenter.handleIncomingURL(Self.link)
        return presenter
    }

    private func inputs(_ phase: MeetingPhaseKind, session: Int = 1, outcome: MeetingTerminalOutcomeKind? = nil,
                        notice: MeetingNoticeKind = .none, noticeText: String = "", update: Bool = false,
                        waitingFor: WaitingFor? = nil) -> PremeetingInputs {
        PremeetingInputs.make(callSession: session, phase: phase, notice: notice, noticeText: noticeText,
                              outcomeId: outcome == nil ? 0 : 5, outcomeKind: outcome, roomLabel: "rose-sora-luffy",
                              currentRoomId: "rose-sora-luffy", accountName: "Avery", updateRequired: update,
                              storeURL: update ? "https://example.test/app" : "", waitingFor: waitingFor)
    }

    @Test func theOneButtonDoesWhatItSays() {
        let recorder = Recorder()
        let presenter = presenter(recorder)
        presenter.pressCardButton()
        #expect(recorder.joins.map(\.roomId) == ["rose-sora-luffy"])

        presenter.apply(inputs(.entering))
        presenter.pressCardButton()
        #expect(recorder.joins.count == 1 && recorder.commands.isEmpty, "a spinner is not a button")

        presenter.apply(inputs(.waiting))
        presenter.pressCardButton()
        #expect(recorder.commands == [.leave], "Cancel")

        presenter.apply(inputs(.outcome, outcome: .denied))
        #expect(presenter.lobbyStatus?.card.button == .askAgain)
        presenter.pressCardButton()
        #expect(recorder.joins.count == 2, "Ask again joins again")

        presenter.apply(inputs(.home, session: 3, notice: .formError, noticeText: "Guests are not allowed in this meeting."))
        #expect(presenter.lobbyStatus?.card.button == .signIn)
        presenter.pressCardButton()
        #expect(presenter.isAccountSheetPresented)
        presenter.accountSheetDidDismiss()

        presenter.apply(inputs(.home, session: 3, update: true))
        #expect(presenter.lobbyStatus?.card.button == .update)
        presenter.pressCardButton()
        #expect(recorder.opened == ["https://example.test/app"])
    }

    @Test func aPausedAppOpensSettingsAndThenOffersJoinAgain() {
        let recorder = Recorder()
        let presenter = presenter(recorder)
        presenter.apply(inputs(.entering))
        presenter.apply(inputs(.home, notice: .formError, noticeText: PremeetingFixtureScript.formError(for: .lobbyAppSuspended)))
        #expect(presenter.lobbyStatus?.card.button == .openSettings)
        presenter.pressCardButton()
        #expect(recorder.settings == 1 && recorder.joins.isEmpty)
        #expect(presenter.lobbyStatus?.card.button == .join)
    }

    @Test func theWholeWaitHappensOnOnePage() {
        let recorder = Recorder()
        let presenter = presenter(recorder)
        let page = presenter.path
        let samuel = WaitingFor(hostPresent: true, hostName: "Samuel")
        let trip = [inputs(.entering), inputs(.waiting, waitingFor: WaitingFor(hostPresent: false, hostName: "")),
                    inputs(.waiting, waitingFor: samuel), inputs(.recovering, waitingFor: samuel),
                    inputs(.waiting, waitingFor: samuel), inputs(.outcome, outcome: .denied, waitingFor: samuel),
                    inputs(.entering, session: 2), inputs(.waiting, session: 2, waitingFor: samuel),
                    inputs(.entering, session: 2, waitingFor: samuel)]
        var titles: [EntryCardTitle?] = []
        for step in trip {
            presenter.apply(step)
            titles.append(presenter.lobbyStatus?.card.title)
            #expect(presenter.path == page && presenter.root.root == .premeeting)
        }
        #expect(titles == [.readyToJoin, .nobodyHere, .askingToJoin, .reconnecting, .askingToJoin, .notLetIn, .readyToJoin,
                           .askingToJoin, .askingToJoin])
        #expect(recorder.commands.isEmpty)
    }

    @Test func goingBackLeavesTheQueueAndSettlesAFailure() {
        for phase in [MeetingPhaseKind.entering, .waiting] {
            let recorder = Recorder()
            let presenter = presenter(recorder)
            presenter.apply(inputs(phase))
            presenter.setPath([])
            #expect(recorder.commands == [.leave], "\(phase)")
            #expect(presenter.path.isEmpty && presenter.lobbyStatus == nil, "\(phase)")
        }
        let recorder = Recorder()
        let failed = presenter(recorder)
        failed.apply(inputs(.outcome, outcome: .denied))
        failed.setPath([])
        #expect(recorder.commands == [.dismissOutcome])
        failed.handleIncomingURL("https://conclave.acmvit.in/lily-zoro-iris")
        #expect(failed.lobbyStatus?.card.title == .readyToJoin, "the next room does not open on the last room's refusal")
    }

    @Test func aSecondLinkWhileAskingIsOfferedAndOpensItsOwnCard() throws {
        let recorder = Recorder()
        let presenter = presenter(recorder)
        presenter.apply(inputs(.waiting))
        presenter.handleIncomingURL("https://conclave.acmvit.in/lily-zoro-iris")
        let prompt = try #require(presenter.switchPrompt)
        #expect(presenter.lobbyStatus?.card.title == .askingToJoin, "still asking until the person decides")
        presenter.confirmSwitch(id: prompt.id)
        #expect(recorder.commands == [.leave])
        presenter.apply(inputs(.home, outcome: .left))
        #expect(presenter.path.last?.roomId == "lily-zoro-iris")
        #expect(presenter.lobbyStatus?.card.title == .readyToJoin && presenter.lobbyStatus?.card.detailText == "lily-zoro-iris")
    }

    @Test func aRefusalFromAnEarlierTryNeverOpensTheCard() {
        let presenter = PremeetingPresenter()
        presenter.apply(PremeetingInputs.make(callSession: 1, notice: .formError, noticeText: "No room found.", accountName: "Avery"))
        presenter.handleIncomingURL(Self.link)
        #expect(presenter.lobbyStatus?.card.title == .readyToJoin)
        for session in [2, 3] {
            presenter.apply(inputs(.entering, session: session))
            #expect(presenter.lobbyStatus?.card.title == .readyToJoin)
            presenter.apply(inputs(.home, session: session, notice: .formError, noticeText: "No room found."))
            #expect(presenter.lobbyStatus?.card.title == .notFound, "try \(session)")
        }
    }

    @Test func cancelStopsTheCodeCheckOfANewMeetingWithoutALeave() async {
        let presenter = PremeetingPresenter()
        presenter.apply(PremeetingInputs.make(accountName: "Avery"))
        var commands: [PremeetingCommand] = []
        var joined = 0
        presenter.onCommand = { commands.append($0) }
        let hooks = LobbyCoreHooks()
        var asked = 0
        var isAnswering = false
        hooks.fetchPresence = { _, _ in
            asked += 1
            while !isAnswering { try? await Task.sleep(nanoseconds: 1_000_000) }
            return 0
        }
        hooks.join = { _ in joined += 1 }
        presenter.lobbyHooks = hooks
        presenter.newMeeting()
        presenter.startOrJoin()
        #expect(presenter.lobbyStatus?.card.button == .starting && presenter.lobbyStatus?.card.leading == .cancel)
        for _ in 0..<500 where asked == 0 { try? await Task.sleep(nanoseconds: 1_000_000) }
        presenter.cancelJoin()
        #expect(presenter.lobbyStatus?.card.button == .start)
        isAnswering = true
        try? await Task.sleep(nanoseconds: 30_000_000)
        #expect(joined == 0 && commands.isEmpty)
        #expect(presenter.lobbyStatus?.card.button == .start)
    }

    @Test func everyCodeCheckGetsItsOwnTwoSeconds() async {
        let presenter = PremeetingPresenter()
        presenter.apply(PremeetingInputs.make(accountName: "Avery"))
        presenter.slowNoticeDelayMillis = 5
        let hooks = LobbyCoreHooks()
        hooks.fetchPresence = { _, _ in
            while !Task.isCancelled { try? await Task.sleep(nanoseconds: 1_000_000) }
            return 0
        }
        presenter.lobbyHooks = hooks
        presenter.newMeeting()
        presenter.lobbyDidAppear(routeId: presenter.path.last?.id ?? 0)
        presenter.startOrJoin()
        #expect(await settle { presenter.lobbyStatus?.card.title == .stillStarting })
        presenter.cancelJoin()
        presenter.slowNoticeDelayMillis = 60_000
        presenter.startOrJoin()
        #expect(presenter.lobbyStatus?.card.button == .starting)
        #expect(presenter.lobbyStatus?.card.title == .newMeeting, "the last try's two seconds are not this one's")
        presenter.cancelJoin()
        presenter.slowNoticeDelayMillis = 5
        presenter.startOrJoin()
        #expect(await settle { presenter.lobbyStatus?.card.title == .stillStarting }, "and this one still gets its own")
        presenter.cancelJoin()
        #expect(presenter.liveTaskCount == 0)
    }

    private func account(_ seed: String?, _ phase: MeetingPhaseKind, outcome: MeetingTerminalOutcomeKind? = nil,
                         rejoin: String = "") -> PremeetingInputs {
        PremeetingInputs.make(callSession: 1, phase: phase, outcomeId: outcome == nil ? 0 : 5, outcomeKind: outcome,
                              roomLabel: "rose-sora-luffy", hasBeenAdmittedThisSession: true, currentRoomId: "rose-sora-luffy",
                              isSignedIn: seed != nil, accountName: seed ?? "", accountSeed: seed ?? "", rejoinRoomId: rejoin)
    }

    private func signedOutInACall(_ recorder: Recorder) -> PremeetingPresenter {
        let presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.store = RecentMeetingsStore(defaults: nil)
        presenter.onCommand = { recorder.commands.append($0) }
        presenter.apply(account("avery", .inCall))
        #expect(presenter.recentRecords.count == 1)
        presenter.apply(account(nil, .inCall))
        return presenter
    }

    @Test func aCallLostAfterSigningOutCanStillBeRejoined() {
        let recorder = Recorder()
        let presenter = signedOutInACall(recorder)
        presenter.apply(account(nil, .outcome, outcome: .connectionLost, rejoin: "rose-sora-luffy"))
        #expect(presenter.home.card?.kind == .lostConnection && presenter.home.card?.roomLabel == "rose-sora-luffy")
        #expect(presenter.recentRecords.isEmpty && presenter.home.recents.isEmpty)
        #expect(presenter.store?.load().isEmpty == true, "signing out still leaves nothing behind on the phone")
        presenter.rejoin()
        #expect(recorder.commands.contains(.rejoinLastMeeting))
        #expect(presenter.path.last?.roomId == "rose-sora-luffy")

        presenter.apply(account(nil, .home))
        presenter.nowMillis = { 1793102400000.0 + RecentMeetingsPolicy.rejoinWindowMillis }
        presenter.showHomeNotice(.none)
        #expect(presenter.home.card == nil, "no longer than any other call")
    }

    @Test func aCallIsNeverShownToTheNextAccount() {
        let endings: [(MeetingTerminalOutcomeKind, HomeCardKind)] = [(.connectionLost, .lostConnection), (.left, .left),
                                                                    (.removed, .removed), (.endedByHost, .endedByHost)]
        for (outcome, kind) in endings {
            let recorder = Recorder()
            let after = signedOutInACall(recorder)
            after.apply(account(nil, .outcome, outcome: outcome, rejoin: "rose-sora-luffy"))
            #expect(after.home.card?.kind == kind)
            after.apply(account("blake", .outcome, outcome: outcome, rejoin: "rose-sora-luffy"))
            #expect(after.home.card == nil && after.home.recents.isEmpty, "\(outcome)")
            after.rejoin()
            #expect(after.path.isEmpty && !recorder.commands.contains(.rejoinLastMeeting), "\(outcome)")
            after.apply(account(nil, .outcome, outcome: outcome, rejoin: "rose-sora-luffy"))
            #expect(after.home.card?.kind.canRejoin != true, "\(outcome)")

            let during = signedOutInACall(Recorder())
            during.apply(account("blake", .inCall))
            during.apply(account("blake", .outcome, outcome: outcome, rejoin: "rose-sora-luffy"))
            #expect(during.home.card == nil && during.home.recents.isEmpty, "\(outcome)")

            let back = signedOutInACall(Recorder())
            back.apply(account("avery", .inCall))
            back.apply(account("avery", .outcome, outcome: outcome, rejoin: "rose-sora-luffy"))
            #expect(back.home.card?.kind == kind, "the same person sees it, \(outcome)")
        }
    }

    @Test func signingOutAfterTheCallTakesItsCardAway() {
        let presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.apply(account("avery", .inCall))
        presenter.apply(account("avery", .outcome, outcome: .left))
        #expect(presenter.home.card?.kind == .left)
        presenter.apply(account(nil, .outcome, outcome: .left))
        #expect(presenter.home.card == nil)
    }
}
#endif
