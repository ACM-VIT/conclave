#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct ENT6OutcomeTests {
    private static let room = "lily-zoro-iris"
    private static let now: Double = 1793102400000.0

    private final class Recorder {
        var commands: [PremeetingCommand] = []
    }

    private func presenter(recorder: Recorder? = nil) -> PremeetingPresenter {
        let presenter = PremeetingPresenter()
        presenter.nowMillis = { Self.now }
        presenter.slowNoticeDelayMillis = 60_000
        if let recorder {
            presenter.onCommand = { command in recorder.commands.append(command) }
        }
        return presenter
    }

    private func inCall(rejoin: String = "") -> PremeetingInputs {
        PremeetingInputs.make(callSession: 1, phase: .inCall, roomLabel: Self.room, hasBeenAdmittedThisSession: true,
                              currentRoomId: Self.room, rejoinRoomId: rejoin)
    }

    private func outcome(_ kind: MeetingTerminalOutcomeKind, id: Int = 7, origin: MeetingEntryOrigin = .initial,
                         rejoin: String = "", serverText: String = "", category: String = "") -> PremeetingInputs {
        PremeetingInputs.make(callSession: 1, phase: .outcome, outcomeId: id, outcomeKind: kind, outcomeServerText: serverText,
                              roomLabel: Self.room, hasBeenAdmittedThisSession: true, entryOrigin: origin,
                              currentRoomId: Self.room, rejoinRoomId: rejoin, joinFailureCategory: category)
    }

    @Test func theRejoinContextFollowsTheC3Table() {
        for kind in [MeetingTerminalOutcomeKind.connectionLost, .serverDisconnected] {
            #expect(RejoinContextPolicy.decision(kind: kind, entryOrigin: .initial, hasBeenAdmittedThisSession: false) == .capture)
        }
        #expect(RejoinContextPolicy.decision(kind: .left, entryOrigin: .initial, hasBeenAdmittedThisSession: true) == .capture)
        #expect(RejoinContextPolicy.decision(kind: .left, entryOrigin: .initial, hasBeenAdmittedThisSession: false) == .keep,
                "a cancelled join never replaces an earlier call's context")
        #expect(RejoinContextPolicy.decision(kind: .joinFailed, entryOrigin: .recovery, hasBeenAdmittedThisSession: true) == .capture)
        #expect(RejoinContextPolicy.decision(kind: .joinFailed, entryOrigin: .initial, hasBeenAdmittedThisSession: false) == .keep)
        for kind in [MeetingTerminalOutcomeKind.moved, .removed, .denied, .endedByHost, .endedByYou, .roomClosed] {
            #expect(RejoinContextPolicy.decision(kind: kind, entryOrigin: .recovery, hasBeenAdmittedThisSession: true) == .clear, "\(kind)")
        }
        #expect(RejoinContextPolicy.matches(rejoinRoomId: " Lily-Zoro-Iris ", roomId: "lily-zoro-iris"))
        #expect(!RejoinContextPolicy.matches(rejoinRoomId: "", roomId: ""))
        #expect(!RejoinContextPolicy.matches(rejoinRoomId: "lily-zoro-iris", roomId: "rose-sora-luffy"))
    }

    @Test func everyEndOfACallLandsOnHomeWithItsCard() {
        let cards: [(MeetingTerminalOutcomeKind, MeetingEntryOrigin, HomeCardKind)] = [
            (.left, .initial, .left), (.connectionLost, .initial, .lostConnection), (.serverDisconnected, .initial, .lostConnection),
            (.joinFailed, .recovery, .lostConnection), (.removed, .initial, .removed), (.endedByHost, .initial, .endedByHost),
            (.roomClosed, .initial, .closed), (.moved, .initial, .moved)
        ]
        for (kind, origin, card) in cards {
            let presenter = presenter()
            presenter.apply(inCall())
            presenter.apply(outcome(kind, origin: origin))
            #expect(presenter.root == PremeetingRootDecision.home, "\(kind)")
            #expect(presenter.path.isEmpty, "\(kind)")
            #expect(presenter.home.card?.kind == card, "\(kind)")
            #expect(presenter.home.card?.roomLabel == Self.room, "\(kind)")
            #expect(!presenter.home.recents.contains { $0.roomId == Self.room }, "\(kind): the card is not listed twice")
        }
        let ownEnd = presenter()
        ownEnd.apply(inCall())
        ownEnd.apply(outcome(.endedByYou))
        #expect(ownEnd.home.card == nil && ownEnd.home.recents.first?.roomId == Self.room, "you ended it yourself, nothing to say")
    }

    @Test func aCardOffersRejoinOrACloseButtonNeverBoth() {
        let rejoins: Set<HomeCardKind> = [.left, .lostConnection, .moved]
        let closes: Set<HomeCardKind> = [.endedByHost, .closed, .removed]
        for kind in HomeCardKind.allCases {
            #expect(kind.canRejoin == rejoins.contains(kind), "\(kind)")
            #expect(kind.canDismiss == closes.contains(kind), "\(kind)")
        }
    }

    @Test func theEndedCardSaysHowLongTheCallWasAndLeavesWhenClosed() {
        let recorder = Recorder()
        let presenter = presenter(recorder: recorder)
        var now = Self.now
        presenter.nowMillis = { now }
        presenter.apply(inCall())
        now += 32.0 * 60_000.0
        presenter.apply(outcome(.endedByHost))
        #expect(presenter.home.card?.minutes == 32)
        presenter.dismissHomeCard()
        #expect(recorder.commands == [.dismissOutcome])
        #expect(presenter.home.card == nil)
        #expect(presenter.home.recents.first?.roomId == Self.room)
        presenter.apply(outcome(.endedByHost).withIdentity(isSignedIn: false, accountName: "x", accountSeed: ""))
        #expect(presenter.home.card == nil, "a closed card does not come back")
    }

    @Test func aViewerReadsThatTheWebinarEndedAndNotTheMeeting() {
        for kind in [MeetingTerminalOutcomeKind.endedByHost, .roomClosed, .moved] {
            for isViewer in [false, true] {
                let presenter = presenter()
                presenter.apply(PremeetingInputs.make(callSession: 1, phase: .inCall, roomLabel: Self.room, isWebinarAttendee: isViewer,
                                                      hasBeenAdmittedThisSession: true, currentRoomId: Self.room,
                                                      currentJoinMode: isViewer ? .webinarAttendee : .meeting))
                presenter.apply(outcome(kind))
                #expect(presenter.home.card?.isWebinar == isViewer, "\(kind)")
            }
        }
    }

    @Test func aRejoinCardIsNotClosedByMistake() {
        let recorder = Recorder()
        let presenter = presenter(recorder: recorder)
        presenter.apply(inCall())
        presenter.apply(outcome(.left))
        presenter.dismissHomeCard()
        #expect(presenter.home.card?.kind == .left)
        #expect(recorder.commands.isEmpty)
    }

    @Test func anEndBeforeTheCallStaysOnTheJoinCard() {
        let rows: [(MeetingTerminalOutcomeKind, EntryCardTitle, EntryCardDetail, EntryCardButton)] = [
            (.denied, .notLetIn, .declined, .askAgain), (.removed, .notLetIn, .declined, .askAgain),
            (.connectionLost, .couldNotJoin, .checkConnection, .tryAgain),
            (.serverDisconnected, .couldNotJoin, .checkConnection, .tryAgain),
            (.endedByHost, .couldNotJoin, .meetingEnded, .tryAgain), (.roomClosed, .couldNotJoin, .meetingEnded, .tryAgain)
        ]
        for (kind, title, detail, button) in rows {
            let presenter = presenter()
            presenter.apply(PremeetingInputs.make(callSession: 1, phase: .waiting, roomLabel: Self.room, currentRoomId: Self.room,
                                                  accountName: "Avery"))
            let routeId = presenter.path.last?.id
            presenter.apply(PremeetingInputs.make(callSession: 1, phase: .outcome, outcomeId: 7, outcomeKind: kind,
                                                  roomLabel: Self.room, currentRoomId: Self.room, accountName: "Avery"))
            #expect(presenter.path.last?.id == routeId, "\(kind): the same page")
            #expect(presenter.lobbyStatus?.card.title == title && presenter.lobbyStatus?.card.detail == detail, "\(kind)")
            #expect(presenter.lobbyStatus?.card.button == button, "\(kind)")
            #expect(presenter.home.card == nil, "\(kind)")
        }
    }

    @Test func rejoinOnTheLostConnectionCardOpensTheLobbyAndAsksOnce() {
        let recorder = Recorder()
        let presenter = presenter(recorder: recorder)
        presenter.apply(inCall(rejoin: Self.room))
        presenter.apply(outcome(.connectionLost, rejoin: Self.room))
        presenter.rejoin()
        #expect(recorder.commands == [.dismissOutcome, .rejoinLastMeeting], "the old end is settled before the one rejoin")
        #expect(presenter.rejoinCommandCount == 1)
        #expect(presenter.path.count == 1 && presenter.path.first?.kind == .lobby)
        #expect(presenter.lobbyStatus?.intent == .rejoin)

        let routeId = presenter.path.first?.id
        presenter.apply(PremeetingInputs.make(callSession: 2, phase: .entering, roomLabel: Self.room, currentRoomId: Self.room,
                                              rejoinRoomId: Self.room))
        #expect(presenter.path.first?.id == routeId)
        #expect(presenter.lobbyStatus?.mode == .connecting)
    }

    @Test func tryAgainAfterAFailedRejoinAsksTheContextAgain() {
        for toggleAudioOnly in [false, true] {
            let recorder = Recorder()
            let presenter = presenter(recorder: recorder)
            var media: [[Bool]] = []
            let hooks = LobbyCoreHooks()
            hooks.setRejoinMedia = { mic, camera in media.append([mic, camera]) }
            presenter.lobbyHooks = hooks
            presenter.apply(inCall(rejoin: Self.room))
            presenter.apply(outcome(.joinFailed, origin: .recovery, rejoin: Self.room, category: MeetingErrorCategory.offline.rawValue))
            presenter.rejoin()
            presenter.apply(PremeetingInputs.make(callSession: 2, phase: .outcome, outcomeId: 11, outcomeKind: .joinFailed,
                                                  roomLabel: Self.room, currentRoomId: Self.room, micIntentOn: true,
                                                  cameraIntentOn: true, rejoinRoomId: Self.room,
                                                  joinFailureCategory: MeetingErrorCategory.serverUnreachable.rawValue))
            #expect(presenter.lobbyStatus?.mode == .failed && presenter.lobbyStatus?.intent == .rejoin)
            #expect(presenter.lobbyStatus?.card.button == .tryAgain && presenter.lobbyStatus?.card.isButtonEnabled == true)
            if toggleAudioOnly {
                presenter.setAudioOnlyIntent(true)
                presenter.setAudioOnlyIntent(false)
            }
            #expect(presenter.lobbyMedia?.cameraIntentOn == !toggleAudioOnly)
            presenter.pressCardButton()
            #expect(recorder.commands == [.dismissOutcome, .rejoinLastMeeting, .rejoinLastMeeting])
            #expect(media == [[true, !toggleAudioOnly]], "audio-only toggled: \(toggleAudioOnly)")
        }
    }

    @Test func rejoinWithoutAContextOpensTheLobbyForTheRoom() {
        let recorder = Recorder()
        let presenter = presenter(recorder: recorder)
        presenter.apply(inCall())
        presenter.apply(outcome(.connectionLost))
        presenter.rejoin()
        #expect(presenter.rejoinCommandCount == 0)
        #expect(presenter.path.last?.roomId == Self.room && presenter.lobbyStatus?.mode == .editing)
    }

    @Test func theRejoinCardConnectsWithTheContextAndOpensEditableWithout() {
        let recorder = Recorder()
        let presenter = presenter(recorder: recorder)
        presenter.bootstrap(user: nil, recents: PremeetingFixtureScript.recents(for: .home, nowMillis: Self.now))
        #expect(presenter.home.card?.kind == .left)

        presenter.rejoin()
        #expect(recorder.commands.isEmpty)
        #expect(presenter.lobbyStatus?.intent == .rejoin && presenter.lobbyStatus?.mode == .editing)
        presenter.setPath([])

        presenter.apply(PremeetingInputs.make(rejoinRoomId: "rose-sora-luffy"))
        presenter.rejoin()
        #expect(recorder.commands == [.rejoinLastMeeting])
        #expect(presenter.path.last?.roomId == "rose-sora-luffy")

        presenter.setPath([])
        presenter.apply(PremeetingInputs.make(rejoinRoomId: "maple-goku-tulip"))
        presenter.rejoin()
        #expect(recorder.commands == [.rejoinLastMeeting])
    }

    @Test func aRejoinLobbyJoinsThroughTheContextWithoutANameGate() {
        let recorder = Recorder()
        let hooks = LobbyCoreHooks()
        var joins = 0
        hooks.join = { _ in joins += 1 }
        let presenter = presenter(recorder: recorder)
        presenter.lobbyHooks = hooks
        presenter.bootstrap(user: nil, recents: PremeetingFixtureScript.recents(for: .home, nowMillis: Self.now))
        presenter.apply(PremeetingInputs.make(rejoinRoomId: "maple-goku-tulip"))
        presenter.rejoin()
        presenter.apply(PremeetingInputs.make(rejoinRoomId: "rose-sora-luffy"))
        #expect(presenter.lobbyStatus?.intent == .rejoin)
        #expect(presenter.lobbyStatus?.card.isButtonEnabled == true, "the call's own name joins; no guest name gate")
        presenter.startOrJoin()
        #expect(recorder.commands == [.rejoinLastMeeting])
        #expect(joins == 0, "never the record's bare room without invite codes")
    }

    @Test func aRejoinBehindASheetConnectsAfterTheSheetIsGone() {
        let recorder = Recorder()
        let presenter = presenter(recorder: recorder)
        presenter.bootstrap(user: nil, recents: PremeetingFixtureScript.recents(for: .home, nowMillis: Self.now))
        presenter.apply(PremeetingInputs.make(rejoinRoomId: "rose-sora-luffy"))
        presenter.openJoinSheet()
        presenter.rejoin()
        #expect(recorder.commands.isEmpty, "never while the sheet is still up")
        presenter.joinSheetDidDismiss()
        #expect(recorder.commands == [.rejoinLastMeeting])
        #expect(presenter.path.last?.roomId == "rose-sora-luffy")
    }

    @Test func theEndFixturesReachTheirCards() {
        let expectations: [PremeetingFixtureState: (PremeetingPresenter) -> Bool] = [
            .outcomeDenied: { $0.lobbyStatus?.card.title == .notLetIn && $0.lobbyStatus?.card.button == .askAgain },
            .outcomeConnectionLost: { $0.home.card?.kind == .lostConnection },
            .outcomeServerDisconnected: { $0.home.card?.kind == .lostConnection },
            .outcomeRejoinFailed: { $0.home.card?.kind == .lostConnection },
            .outcomeRemoved: { $0.home.card?.kind == .removed },
            .noticeEndedByHost: { $0.home.card?.kind == .endedByHost },
            .noticeRoomClosed: { $0.home.card?.kind == .closed },
            .updateRequired: { $0.home.card?.kind == .updateNeeded },
            .homeRejoin: { $0.home.card?.kind == .left && $0.currentInputs.rejoinRoomId == PremeetingFixtureScript.roomLabel }
        ]
        for (state, check) in expectations {
            let session = PremeetingFixtureSession(state: state)
            session.start()
            defer { session.stop() }
            #expect(check(session.premeeting), "\(state)")
        }

        let session = PremeetingFixtureSession(state: .homeRejoin)
        session.start()
        defer { session.stop() }
        session.premeeting.rejoin()
        #expect(session.premeeting.lobbyStatus?.mode == .connecting)
        #expect(session.premeeting.lobbyMedia?.micIntentOn == PremeetingFixtureScript.rejoinMicOn)
        #expect(session.premeeting.lobbyMedia?.cameraIntentOn == PremeetingFixtureScript.rejoinCameraOn)
    }
}

#if os(macOS)

@MainActor
@Suite(.serialized)
struct ENT6RejoinCoreDeltaTests {
    private func joinedViewModel() -> MeetingViewModel {
        let viewModel = isolatedViewModel()
        viewModel.state = MeetingState(userId: "local@example.com#local-session", sessionId: "local-session")
        viewModel.state.sfuUserId = "local@example.com"
        viewModel.state.roomId = "room-a"
        viewModel.state.connectionState = ConnectionState.joined
        viewModel.lastJoinContext = MeetingViewModel.JoinContext(
            roomId: "room-a",
            displayName: "Avery",
            socketDisplayName: nil,
            isHost: false,
            joinMode: .meeting,
            meetingInviteCode: "invite-123",
            webinarInviteCode: nil,
            clientId: "acme",
            allowRoomCreation: false,
            user: nil
        )
        return viewModel
    }

    @Test func aServerDisconnectKeepsTheTargetAndRejoinUsesItOnce() async {
        let viewModel = joinedViewModel()
        viewModel.state.isMuted = false
        viewModel.state.isCameraOff = true
        var rejoined: [MeetingViewModel.JoinContext] = []
        viewModel.rejoinJoinOverride = { context in rejoined.append(context) }
        viewModel.socketManager.onDisconnected?("io server disconnect")
        #expect(await ent6Settle { viewModel.shell.session.outcome?.kind == .serverDisconnected })
        #expect(viewModel.rejoinContext?.roomId == "room-a")
        #expect(viewModel.makePremeetingInputs().rejoinRoomId == "room-a")
        #expect(viewModel.premeeting.root == PremeetingRootDecision.home)

        #expect(await ent6Settle { viewModel.lastJoinContext == nil })
        #expect(viewModel.rejoinContext?.meetingInviteCode == "invite-123")

        viewModel.state.isMuted = true
        viewModel.rejoinLastMeeting()
        #expect(viewModel.rejoinJoinCount == 1)
        #expect(rejoined.count == 1)
        #expect(rejoined.first?.roomId == "room-a")
        #expect(rejoined.first?.meetingInviteCode == "invite-123")
        #expect(rejoined.first?.clientId == "acme")
        #expect(!viewModel.state.isMuted && viewModel.state.isCameraOff)
    }

    @Test func aRejoinUsesTheMediaChosenBeforeTheRetry() async {
        let viewModel = joinedViewModel()
        viewModel.state.isMuted = false
        viewModel.state.isCameraOff = false
        viewModel.rejoinJoinOverride = { _ in }
        viewModel.socketManager.onDisconnected?("io server disconnect")
        #expect(await ent6Settle { viewModel.shell.session.outcome?.kind == .serverDisconnected })
        viewModel.setRejoinMedia(mic: true, camera: false)
        viewModel.rejoinLastMeeting()
        #expect(viewModel.rejoinJoinCount == 1)
        #expect(!viewModel.state.isMuted && viewModel.state.isCameraOff)
    }

    @Test func aRemovalLeavesNothingToRejoin() async {

        let viewModel = joinedViewModel()
        viewModel.socketManager.onKicked?(KickedNotification(reason: nil, roomId: "room-a"))
        #expect(await ent6Settle { viewModel.shell.session.outcome?.kind == .removed })
        #expect(viewModel.rejoinContext == nil)
        #expect(viewModel.makePremeetingInputs().rejoinRoomId == "")
        #expect(viewModel.premeeting.home.card?.kind == .removed)
        var rejoined = 0
        viewModel.rejoinJoinOverride = { _ in rejoined += 1 }
        viewModel.rejoinLastMeeting()
        #expect(rejoined == 0 && viewModel.rejoinJoinCount == 0)
    }

    @Test func theRestartNoticeReachesThePremeetingInputs() {
        let viewModel = isolatedViewModel()
        viewModel.state = MeetingState(userId: "local@example.com#local-session", sessionId: "local-session")
        viewModel.state.serverRestartNotice = "Conclave is updating."
        #expect(viewModel.makePremeetingInputs().serverRestartText == "Conclave is updating.")
    }
}

@MainActor
private func ent6Settle(_ condition: () -> Bool) async -> Bool {
    for _ in 0..<1000 {
        if condition() { return true }
        try? await Task.sleep(nanoseconds: 5_000_000)
    }
    return condition()
}
#endif
#endif
