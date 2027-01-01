#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct ENT5EntryTransitionTests {
    private static let room = "rose-sora-luffy"

    private final class Recorder {
        var commands: [PremeetingCommand] = []
    }

    private func presenter(recorder: Recorder? = nil) -> PremeetingPresenter {
        let presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.slowNoticeDelayMillis = 5
        if let recorder {
            presenter.onCommand = { command in recorder.commands.append(command) }
        }
        return presenter
    }

    private func entering(callSession: Int = 1, offline: Bool = false) -> PremeetingInputs {
        PremeetingInputs.make(callSession: callSession, phase: .entering, roomLabel: Self.room, currentRoomId: Self.room,
                              isNetworkOffline: offline)
    }

    private func waiting(_ waitingFor: WaitingFor? = nil, offline: Bool = false, restart: String = "") -> PremeetingInputs {
        PremeetingInputs.make(callSession: 1, phase: .waiting, roomLabel: Self.room, currentRoomId: Self.room,
                              isNetworkOffline: offline, serverRestartText: restart, waitingFor: waitingFor)
    }

    @Test func theWaitingCardSaysWhoCanLetYouInAndWhatStandsInTheWay() {
        let host = WaitingFor(hostPresent: true, hostName: "Samuel")
        let presenter = presenter()
        presenter.apply(waiting(host))
        let routeId = presenter.path.last?.id
        #expect(presenter.lobbyStatus?.mode == .waiting)
        #expect(presenter.lobbyStatus?.card.detail == .hostCanLetIn && presenter.lobbyStatus?.card.detailText == "Samuel")
        presenter.apply(waiting(host, offline: true))
        #expect(presenter.lobbyStatus?.card.title == .offline && presenter.lobbyStatus?.card.detail == .keepsPlace)
        presenter.apply(waiting(host))
        #expect(presenter.lobbyStatus?.card.title == .askingToJoin)
        presenter.apply(waiting(host, restart: "Conclave is updating. Hang on for a moment."))
        #expect(presenter.lobbyStatus?.card.title == .reconnecting && presenter.lobbyStatus?.card.detail == .keepsPlace)
        presenter.apply(waiting(WaitingFor(hostPresent: false, hostName: "")))
        #expect(presenter.lobbyStatus?.card.title == .nobodyHere)
        #expect(presenter.path.last?.id == routeId, "every state is the same page")
    }

    @Test func beingLetInKeepsTheAskingWordsUntilTheCallOpens() {
        let host = WaitingFor(hostPresent: true, hostName: "Samuel")
        let presenter = presenter()
        presenter.apply(waiting(host))
        let asking = presenter.lobbyStatus?.card
        presenter.apply(PremeetingInputs.make(callSession: 1, phase: .entering, roomLabel: Self.room, currentRoomId: Self.room,
                                              waitingFor: host))
        #expect(presenter.lobbyStatus?.mode == .connecting)
        #expect(presenter.lobbyStatus?.card == asking)
        presenter.apply(PremeetingInputs.make(callSession: 1, phase: .inCall, roomLabel: Self.room,
                                              hasBeenAdmittedThisSession: true, currentRoomId: Self.room))
        #expect(presenter.root == PremeetingRootDecision.call, "nothing sits between the card and the call")
        #expect(presenter.lobbyStatus?.card == asking, "the card keeps its words while the call opens over it")
    }

    @Test func joiningKeepsItsButtonWhileTheCallOpensOverTheCard() {
        let presenter = presenter()
        presenter.apply(entering())
        let joining = presenter.lobbyStatus?.card
        let presence = presenter.lobbyPresence
        #expect(joining?.button == .joining && presence?.kind == .hidden)
        presenter.apply(PremeetingInputs.make(callSession: 1, phase: .inCall, roomLabel: Self.room,
                                              hasBeenAdmittedThisSession: true, currentRoomId: Self.room))
        #expect(presenter.lobbyStatus?.card == joining)
        #expect(presenter.lobbyPresence == presence, "the line under the room name stays too")
        #expect(presenter.lobbyStatus?.mode == .editing, "the meeting is not being joined any more")
    }

    @Test func initialFailuresMapToTheirClasses() {
        #expect(EntryFailurePolicy.issue(category: "offline", diagnosticCode: "url.offline", serverText: "") == .failedNetwork)
        #expect(EntryFailurePolicy.issue(category: "serverUnreachable", diagnosticCode: "url.unreachable", serverText: "") == .failedNetwork)
        #expect(EntryFailurePolicy.issue(category: "timedOut", diagnosticCode: "socket.timeout", serverText: "") == .failedNetwork)
        #expect(EntryFailurePolicy.issue(category: "serverUnreachable", diagnosticCode: "media.transport", serverText: "") == .failedMedia)
        #expect(EntryFailurePolicy.issue(category: "deviceInUse", diagnosticCode: "android.deviceInUse", serverText: "") == .failedMedia)
        #expect(EntryFailurePolicy.issue(category: "serverBusy", diagnosticCode: "http.503", serverText: "Server busy") == .failedServerBusy)
        #expect(EntryFailurePolicy.issue(category: "serverRestarting", diagnosticCode: "http.503", serverText: "") == .failedServerBusy)
        #expect(EntryFailurePolicy.issue(category: "rejectedByServer", diagnosticCode: "message.rejected", serverText: "Webinar is full.") == .failedServerText)
        #expect(EntryFailurePolicy.issue(category: "", diagnosticCode: "", serverText: "xhr poll error") == .failedUnknown)
        #expect(EntryFailurePolicy.issue(category: "", diagnosticCode: "", serverText: "") == .failedUnknown)
        let tooOften = MeetingErrorClassifier.classify(serverMessage: "You can ask again in a few minutes.", context: .join)
        #expect(EntryFailurePolicy.issue(category: tooOften.category.rawValue, diagnosticCode: tooOften.diagnosticCode,
                                         serverText: tooOften.serverText) == .askedTooOften, "the server's limit, not a broken connection")
    }

    @Test func theFailedLobbyCarriesTheClassAndKeepsTheInput() {
        let presenter = presenter()
        presenter.apply(PremeetingInputs.make(callSession: 1, phase: .entering, roomLabel: Self.room, currentRoomId: Self.room,
                                              accountName: "Avery"))
        let routeId = presenter.path.last?.id ?? -1
        presenter.apply(PremeetingInputs.make(callSession: 1, phase: .outcome, outcomeId: 3, outcomeKind: .joinFailed,
                                              roomLabel: Self.room, currentRoomId: Self.room, accountName: "Avery",
                                              joinFailureCategory: MeetingErrorCategory.serverUnreachable.rawValue,
                                              joinFailureCode: "url.unreachable"))
        #expect(presenter.home.card == nil, "an initial failure stays in the lobby (S10 R6 b)")
        #expect(presenter.lobbyStatus?.mode == .failed)
        #expect(presenter.lobbyStatus?.issue == .failedNetwork)
        #expect(presenter.lobbyStatus?.card.title == .couldNotJoin && presenter.lobbyStatus?.card.detail == .checkConnection)
        #expect(presenter.path.last?.id == routeId, "8 l4: the same lobby (and its input) stays")
    }

    @Test func offlineWhileJoiningKeepsTheSpinnerAndSaysSo() {
        let presenter = presenter()
        presenter.apply(entering(offline: true))
        #expect(presenter.lobbyStatus?.mode == .connecting)
        #expect(presenter.lobbyStatus?.card.title == .offline && presenter.lobbyStatus?.card.button == .joining)
        presenter.apply(entering(offline: false))
        #expect(presenter.lobbyStatus?.card.title == .readyToJoin && presenter.lobbyStatus?.card.button == .joining)
    }

    @Test func theSlowWordsAppearOnceForAVisibleJoiningLobby() async {
        let presenter = presenter()
        presenter.apply(entering())
        #expect(presenter.liveTaskCount == 0, "no timer for a lobby nobody sees")
        let routeId = presenter.path.last?.id ?? -1
        let quiet = presenter.feedbackState
        presenter.lobbyDidAppear(routeId: routeId)
        #expect(presenter.liveTaskCount == 1)
        #expect(await ent5Settle { presenter.lobbyStatus?.card.title == .stillJoining })
        #expect(presenter.lobbyStatus?.card.detail == .takingLonger && presenter.lobbyStatus?.card.button == .joining)
        #expect(presenter.liveTaskCount == 0)
        #expect(presenter.feedbackState == quiet, "the words change without a buzz")

        presenter.apply(waiting())
        #expect(presenter.lobbyStatus?.card.title == .askingToJoin)
        presenter.apply(entering())
        #expect(presenter.lobbyStatus?.card.title == .readyToJoin, "a new wait starts its own two seconds")
        #expect(presenter.liveTaskCount == 1)
        presenter.lobbyDidDisappear(routeId: routeId)
        #expect(presenter.liveTaskCount == 0)
    }

    @Test func theSlowWordsWaitTwoSecondsAndOnlyWhileJoiningIsOnScreen() {
        #expect(PremeetingPresenter().slowNoticeDelayMillis == 2000)
        #expect(EntrySlowNoticePolicy.runs(isJoining: true, isLobbyVisible: true, alreadyShown: false))
        #expect(!EntrySlowNoticePolicy.runs(isJoining: true, isLobbyVisible: false, alreadyShown: false))
        #expect(!EntrySlowNoticePolicy.runs(isJoining: true, isLobbyVisible: true, alreadyShown: true))
        #expect(!EntrySlowNoticePolicy.runs(isJoining: false, isLobbyVisible: true, alreadyShown: false))
    }

    @Test func cancelAndTheCallEndTheSlowNoticeTask() {
        let presenter = presenter()
        presenter.slowNoticeDelayMillis = 60_000
        presenter.apply(entering())
        presenter.lobbyDidAppear(routeId: presenter.path.last?.id ?? -1)
        #expect(presenter.liveTaskCount == 1)
        presenter.apply(PremeetingInputs.make(callSession: 1, phase: .inCall, roomLabel: Self.room,
                                              hasBeenAdmittedThisSession: true, currentRoomId: Self.room))
        #expect(presenter.liveTaskCount == 0, "S1C 3.3 TEAR: no task outlives the entry")
        let other = self.presenter()
        other.slowNoticeDelayMillis = 60_000
        other.apply(entering())
        other.lobbyDidAppear(routeId: other.path.last?.id ?? -1)
        other.apply(PremeetingInputs.make(callSession: 1, phase: .home, roomLabel: Self.room, currentRoomId: Self.room))
        #expect(other.liveTaskCount == 0, "Cancel returns to editing with no timer")
        #expect(other.lobbyStatus?.mode == .editing)
    }

    @Test func stopAskingIsAConfirmationOnlyWhileWaiting() {
        let recorder = Recorder()
        let presenter = presenter(recorder: recorder)
        presenter.apply(entering())
        presenter.requestStopAsking()
        #expect(!presenter.isStopAskingPresented, "connecting: Back cancels at once, no dialog")
        presenter.apply(waiting())
        presenter.requestStopAsking()
        #expect(presenter.isStopAskingPresented)
        presenter.keepWaiting()
        #expect(!presenter.isStopAskingPresented)
        #expect(recorder.commands.isEmpty, "Keep waiting, Back or the scrim never reach the core")
        presenter.requestStopAsking()
        presenter.stopAsking()
        #expect(recorder.commands == [.leave])
        #expect(!presenter.isStopAskingPresented)

        presenter.requestStopAsking()
        presenter.apply(entering())
        #expect(!presenter.isStopAskingPresented)
        #expect(recorder.commands == [.leave])
    }

    @Test func a503WithRetryAfterRetriesOnceInsideTheAttempt() async throws {
        let transport = ENT5JoinTransport(answers: [.status(503, retryAfter: 2), .success])
        let info = try await transport.run()
        #expect(info?.token == "t")
        #expect(transport.fetches == 2, "8 l7b: exactly two POST /api/sfu/join")
        #expect(transport.waits == [2], "the second after 2 s")
        #expect(transport.scheduled == [2])
    }

    @Test func aSecond503ReachesTheFailedBlock() async throws {
        let transport = ENT5JoinTransport(answers: [.status(503, retryAfter: 5), .status(503, retryAfter: 5)])
        var caught: Error? = nil
        do {
            _ = try await transport.run()
        } catch {
            caught = error
        }
        #expect(transport.fetches == 2)
        let classified = MeetingErrorClassifier.classify(try #require(caught), context: .join)
        #expect(classified.category == .serverBusy)
        #expect(EntryFailurePolicy.issue(category: classified.category.rawValue, diagnosticCode: classified.diagnosticCode,
                                         serverText: classified.serverText) == .failedServerBusy)
    }

    @Test func retryAfterIsCappedAndOnlyBusyAnswersRetry() async {
        let capped = ENT5JoinTransport(answers: [.status(503, retryAfter: 30), .success])
        _ = try? await capped.run()
        #expect(capped.waits == [MeetingJoinRetryPolicy.maxDelaySeconds])
        let notFound = ENT5JoinTransport(answers: [.status(404, retryAfter: 2), .success])
        _ = try? await notFound.run()
        #expect(notFound.fetches == 1 && notFound.waits.isEmpty)
        let noHeader = ENT5JoinTransport(answers: [.status(503, retryAfter: 0), .success])
        _ = try? await noHeader.run()
        #expect(noHeader.fetches == 1 && noHeader.waits.isEmpty)
        let recovery = ENT5JoinTransport(answers: [.status(503, retryAfter: 2), .success])
        _ = try? await recovery.run(allowsRetry: false)
        #expect(recovery.fetches == 1 && recovery.waits.isEmpty, "recovery joins keep their own schedule")
    }

    @Test func aCancelledAttemptNeverFetchesAgain() async throws {
        let transport = ENT5JoinTransport(answers: [.status(503, retryAfter: 2), .success])
        transport.currentAfterWait = false
        let info = try await transport.run()
        #expect(info == nil)
        #expect(transport.fetches == 1)
        #expect(EntryJoinRetry.nanoseconds(forSeconds: 2) == 2_000_000_000)
        #expect(EntryJoinRetry.nanoseconds(forSeconds: -1) == 0)
    }

    @Test func theExpansionRunsOnlyIntoAStageWithACardFrameAndMotion() {
        #expect(EntryTransitionPolicy.style(entersCall: true, expandsIntoCall: true, hasCardFrame: true, prefersCrossFade: false) == .expand)
        #expect(EntryTransitionPolicy.style(entersCall: true, expandsIntoCall: false, hasCardFrame: true, prefersCrossFade: false) == .crossFade,
                "the interim legacy root cross-fades")
        #expect(EntryTransitionPolicy.style(entersCall: true, expandsIntoCall: true, hasCardFrame: false, prefersCrossFade: false) == .crossFade)
        #expect(EntryTransitionPolicy.style(entersCall: true, expandsIntoCall: true, hasCardFrame: true, prefersCrossFade: true) == .crossFade,
                "8 l3: Reduce Motion cross-fades")
        #expect(EntryTransitionPolicy.style(entersCall: false, expandsIntoCall: true, hasCardFrame: true, prefersCrossFade: false) == .crossFade,
                "no reverse expansion when leaving")
        #expect(EntryTransitionPolicy.isUsableCardFrame(recordedRouteId: 3, lobbyRouteId: 3, width: 320, height: 400))
        #expect(!EntryTransitionPolicy.isUsableCardFrame(recordedRouteId: 3, lobbyRouteId: 4, width: 320, height: 400))
        #expect(!EntryTransitionPolicy.isUsableCardFrame(recordedRouteId: 0, lobbyRouteId: 0, width: 320, height: 400))
        #expect(!EntryTransitionPolicy.isUsableCardFrame(recordedRouteId: 3, lobbyRouteId: 3, width: 0, height: 400))
        #expect(EntryTransitionPolicy.revealDurationMillis == 160)
        #expect(EntryTransitionPolicy.androidPremeetingFadeMillis == 120)
    }

    @Test func theEntryFixturesReachTheirStates() {
        let expectations: [PremeetingFixtureState: (PremeetingPresenter) -> Bool] = [
            .failedNetwork: { $0.lobbyStatus?.mode == .failed && $0.lobbyStatus?.issue == .failedNetwork },
            .failedServerBusy: { $0.lobbyStatus?.mode == .connecting },
            .retryAfter: { $0.lobbyStatus?.mode == .connecting },
            .recoveringBeforeAdmission: { $0.root.root == .premeeting && $0.root.showsReconnecting && $0.lobbyStatus?.mode == .connecting },
            .waitingNoHost: { $0.lobbyStatus?.card.title == .nobodyHere },
            .waiting: { $0.lobbyStatus?.card.detail == .hostCanLetIn && $0.lobbyStatus?.card.detailText == "Samuel" },
            .waitingHostAvailable: { $0.lobbyStatus?.card.detail == .someoneCanLetIn },
            .waitingReconnecting: { $0.lobbyStatus?.mode == .waiting && $0.lobbyStatus?.card.title == .reconnecting },
            .waitingOffline: { $0.lobbyStatus?.card.title == .offline && $0.lobbyStatus?.card.detail == .keepsPlace },
            .waitingServerRestarting: { $0.lobbyStatus?.card.title == .reconnecting },
            .askedTooOften: { $0.lobbyStatus?.card.detail == .askAgainLater && $0.lobbyStatus?.card.button == .askAgain },
            .waitingToAdmitted: { $0.lobbyStatus?.mode == .waiting },
            .waitingDenied: { $0.lobbyStatus?.mode == .waiting }
        ]
        for (state, check) in expectations {
            let session = PremeetingFixtureSession(state: state)
            session.start()
            defer { session.stop() }
            #expect(check(session.premeeting), "\(state)")
            #expect(session.premeeting.lobbyMedia != nil, "\(state): the card stays with live toggles")
        }
    }
}

@MainActor
private final class ENT5JoinTransport {
    enum Answer {
        case status(Int, retryAfter: Int)
        case success
    }

    private var answers: [Answer]
    var fetches = 0
    var waits: [Int] = []
    var scheduled: [Int] = []
    var currentAfterWait = true

    init(answers: [Answer]) {
        self.answers = answers
    }

    func run(allowsRetry: Bool = true) async throws -> SfuJoinInfo? {
        try await EntryJoinRetry.fetchJoinInfo(
            allowsRetry: allowsRetry,
            isNetworkOffline: { false },
            isCurrent: { self.currentAfterWait },
            wait: { seconds in self.waits.append(seconds) },
            onRetryScheduled: { seconds in self.scheduled.append(seconds) },
            fetch: { try self.next() }
        )
    }

    private func next() throws -> SfuJoinInfo {
        fetches += 1
        let answer = answers.isEmpty ? Answer.success : answers.removeFirst()
        switch answer {
        case .status(let code, let retryAfter):
            throw MeetingHTTPStatusError(statusCode: code, retryAfterSeconds: retryAfter, message: "")
        case .success:
            return SfuJoinInfo(token: "t", sfuUrl: "wss://sfu.example", iceServers: nil)
        }
    }
}

@MainActor
private func ent5Settle(_ condition: () -> Bool) async -> Bool {
    for _ in 0..<1000 {
        if condition() { return true }
        try? await Task.sleep(nanoseconds: 2_000_000)
    }
    return condition()
}
#endif
