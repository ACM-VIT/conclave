#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
@Suite(.serialized)
struct CallRecoveryTests {
    @MainActor
    private final class Clock {
        private(set) var now = 1_000.0
        private var sleepers: [(id: UUID, until: Double, wake: CheckedContinuation<Void, Never>)] = []

        func pause(_ seconds: Double) async {
            let id = UUID()
            await withTaskCancellationHandler {
                if Task.isCancelled { return }
                await withCheckedContinuation { sleepers.append((id, now + seconds, $0)) }
            } onCancel: {
                MainActor.assumeIsolated { wake { $0.id == id } }
            }
        }

        func isPaused(for seconds: Double) -> Bool {
            sleepers.contains { $0.until == now + seconds }
        }

        func move(_ seconds: Double) {
            now += seconds
            wake { $0.until <= now }
        }

        private func wake(_ isDue: ((id: UUID, until: Double, wake: CheckedContinuation<Void, Never>)) -> Bool) {
            let due = sleepers.filter(isDue)
            sleepers.removeAll(where: isDue)
            for sleeper in due { sleeper.wake.resume() }
        }
    }

    private enum Line {
        case open
        case waitingRoom
        case away
        case hanging
        case slow
        case answers(Error)
    }

    @MainActor
    private final class Rig {
        let call = RejoinHarness()
        let links = LinkRig()
        let clock = Clock()
        let screen: FakeScreenShareConsent
        var line = Line.open
        var tries = 0
        var isOffline = false
        var questions: [String] = []
        private var hanging: [CheckedContinuation<Void, Never>] = []
        var viewModel: MeetingViewModel { call.viewModel }

        @MainActor init() {
            call.calls.releaseAll()
            call.media.isConfigured = false
            call.media.testModelsLocalAudioState = true
            call.media.testReportsLocalVideoState = true
            let gate = call.media.testCallGate
            call.media.testCallGate = { [weak media = call.media] name in
                try await gate?(name)
                if name.hasPrefix("cleanup(") { media?.isConfigured = false }
            }
            let screen = FakeScreenShareConsent(calls: call.calls)
            self.screen = screen
            call.media.testReleasesScreenConsent = { screen.releaseConsent($0) }
            call.viewModel.screenShareConsent = screen
            links.answers["usual"] = .success(())
            let links = links
            let clock = clock
            viewModel.versionGateFetch = { .payload(nil) }
            viewModel.recoveryClock = { clock.now }
            viewModel.recoveryPause = { await clock.pause($0) }
            viewModel.askToJoin = { [weak self] _ in
                guard let self else { throw CancellationError() }
                self.tries += 1
                switch self.line {
                case .away: throw URLError(.cannotConnectToHost)
                case .hanging, .slow: await withCheckedContinuation { self.hanging.append($0) }
                case .open, .waitingRoom, .answers: break
                }
                return SfuJoinInfo(token: "token", sfuUrl: "https://usual.test", iceServers: nil)
            }
            viewModel.askLine = { [weak self] url in
                guard let self else { return false }
                self.questions.append(url.path)
                switch self.line {
                case .hanging: await withCheckedContinuation { self.hanging.append($0) }; return false
                case .away: return false
                case .open, .slow, .waitingRoom, .answers: return true
                }
            }
            viewModel.makeOpening = { _ in links.opening() }
            viewModel.socketManager.testJoinRoom = { [weak self] _, _ in
                if case .answers(let error) = self?.line { throw error }
                var status = "joined"
                if case .waitingRoom = self?.line { status = "waiting" }
                return JoinRoomResponse(rtpCapabilities: RtpCapabilities(codecs: nil, headerExtensions: nil),
                                        existingProducers: [], status: status, roomId: "room-a")
            }
            viewModel.premeeting.handleIncomingURL("https://conclave.acmvit.in/room-a")
            viewModel.premeeting.setGuestName("Ana")
        }

        @MainActor func join(micOn: Bool = false, cameraOn: Bool = false) async -> Bool {
            viewModel.state.isMuted = !micOn
            viewModel.state.isCameraOff = !cameraOn
            viewModel.joinRoom(roomId: "room-a", displayName: "Ana", clientId: "test-client")
            guard await settle({ self.viewModel.state.connectionState == .joined && !self.viewModel.isSettingUpJoinMedia })
            else { return false }
            call.media.isConfigured = true
            tries = 0
            return isSending(mic: micOn, camera: cameraOn)
        }

        @MainActor func isSending(mic: Bool, camera: Bool) -> Bool {
            call.media.isLocalAudioPublishingHealthy == mic && call.media.hasLocalVideoProducer == camera
                && viewModel.state.isMuted == !mic && viewModel.state.isCameraOff == !camera
        }

        @MainActor func shareScreen() async -> Bool {
            viewModel.toggleScreenShare()
            return await settle { self.viewModel.state.isScreenSharing && self.screen.holdsAnything }
        }

        @MainActor func answerHangingTries() {
            for ask in hanging { ask.resume() }
            hanging.removeAll()
        }

        @MainActor func reaches(_ state: ConnectionState) async -> Bool {
            await settle { self.viewModel.state.connectionState == state }
        }

        @MainActor func lose(_ line: Line) async -> Bool {
            self.line = line
            viewModel.socketManager.isConnected = false
            viewModel.socketManager.onDisconnected?("transport close")
            return await settle { self.tries == 1 || (self.isOffline && self.viewModel.recovery.isActive) }
        }

        @MainActor func loseTheNetwork() async {
            isOffline = true
            await viewModel.networkReachabilityChanged(true)
        }

        @MainActor func findANetwork() async -> Bool {
            isOffline = false
            await viewModel.networkReachabilityChanged(false)
            guard await settle({ self.clock.isPaused(for: 0.5) }) else { return false }
            clock.move(0.5)
            return true
        }

        @MainActor func wait(_ seconds: Int) async -> Bool {
            for _ in 0..<seconds {
                guard await settle({ self.hasNothingDue }) else { return false }
                clock.move(1)
            }
            return await settle { self.hasNothingDue }
        }

        @MainActor private var hasNothingDue: Bool {
            if viewModel.recovery.phase == .trying {
                switch line {
                case .hanging, .slow: break
                default: return false
                }
            }
            switch viewModel.recovery.step(now: clock.now, isOffline: isOffline) {
            case .rest: return true
            case .pause(let seconds): return clock.isPaused(for: seconds)
            case .tryNow, .askLine, .dropTry, .giveUp: return false
            }
        }

        @MainActor var isInTheCall: Bool {
            viewModel.premeeting.root == PremeetingRootDecision.call
        }

        @MainActor func finish() async {
            answerHangingTries()
            await call.finish()
            clock.move(1_000_000)
        }
    }

    @Test func aCallComesBackAloneAfterThreeMinutesAwayAndAMuteMadeMeanwhileStays() async {
        let rig = Rig()
        #expect(await rig.join(micOn: true))
        #expect(await rig.lose(.away))
        #expect(await rig.wait(60))
        rig.viewModel.toggleMute()
        #expect(await rig.wait(120))
        #expect(rig.isInTheCall)
        #expect(rig.viewModel.state.isRecoveringConnection)
        rig.line = .open
        #expect(await rig.wait(8))
        #expect(rig.viewModel.state.connectionState == .joined)
        #expect(!rig.viewModel.state.isRecoveringConnection)
        #expect(rig.viewModel.state.isMuted)
        await rig.finish()
    }

    @Test func afterFiveMinutesThePersonIsToldTheConnectionWasLostAndCanRejoin() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.away))
        #expect(await rig.wait(299))
        #expect(rig.isInTheCall)
        #expect(rig.viewModel.recovery.isActive)
        #expect(await rig.wait(1))
        #expect(await settle { rig.viewModel.lastJoinContext == nil })
        #expect(rig.viewModel.state.terminalOutcome?.kind == .connectionLost)
        #expect(rig.viewModel.premeeting.root == PremeetingRootDecision.home)
        #expect(rig.viewModel.premeeting.path.isEmpty)
        #expect(rig.viewModel.premeeting.home.card?.kind == .lostConnection)
        #expect(rig.viewModel.rejoinContext?.roomId == "room-a")
        await rig.finish()
    }

    @Test func withoutANetworkNoTryIsSpentAndItsReturnTriesAtOnce() async {
        let rig = Rig()
        #expect(await rig.join())
        await rig.loseTheNetwork()
        #expect(await rig.lose(.away))
        #expect(await rig.wait(19))
        #expect(rig.tries == 0)
        rig.line = .open
        #expect(await rig.findANetwork())
        #expect(await rig.reaches(.joined))
        #expect(rig.tries == 1)
        await rig.finish()
    }

    @Test func aNetworkThatReturnsDuringAHangingTryStartsANewOne() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.hanging))
        await rig.loseTheNetwork()
        rig.line = .open
        #expect(await rig.findANetwork())
        #expect(await rig.reaches(.joined))
        #expect(rig.tries == 2)
        await rig.finish()
    }

    @Test func aTryThatHearsNothingMakesWayForAnother() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.hanging))
        #expect(await rig.wait(24))
        #expect(rig.tries == 1)
        #expect(await rig.wait(2))
        #expect(await settle { rig.tries == 2 })
        await rig.finish()
    }

    @Test(arguments: [5, 10, 20])
    func aTryFromBeforeTheNetworkMakesWayWithinTwoSecondsOfItsReturn(seconds: Int) async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.hanging))
        #expect(await rig.wait(seconds))
        #expect(rig.tries == 1)
        rig.line = .open
        rig.clock.move(2)
        #expect(await rig.reaches(.joined))
        #expect(rig.tries == 2)
        await rig.finish()
    }

    @Test func aSlowTryOnALivingLineKeepsItsTimeAndIsAskedAboutOnce() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.slow))
        #expect(await rig.wait(24))
        #expect(rig.tries == 1)
        #expect(rig.questions == ["/api/version"])
        rig.answerHangingTries()
        #expect(await rig.reaches(.joined))
        #expect(rig.tries == 1)
        await rig.finish()
    }

    @Test func aTryThatIsDoneWithinASecondAsksNothing() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.open))
        #expect(await rig.reaches(.joined))
        rig.clock.move(5)
        #expect(await settle { !rig.viewModel.recovery.isActive })
        #expect(rig.questions.isEmpty)
        await rig.finish()
    }

    @Test func anAnswerAboutAnEarlierStepSaysNothingAboutThisOne() {
        var recovery = CallRecovery()
        recovery.lineLost(now: 0)
        recovery.tryStarted(now: 0)
        _ = recovery.lineAsked(now: 1)
        let second = recovery.lineAsked(now: 3)
        recovery.tryMoved(now: 4)
        recovery.lineAnswered(second)
        #expect(recovery.phase == .trying)
        #expect(recovery.step(now: 4, isOffline: false) == .pause(seconds: 1))
    }

    @Test func aLateSecondAnswerDoesNotCutATryOnALineThatAnsweredBefore() {
        var recovery = CallRecovery()
        recovery.lineLost(now: 0)
        recovery.tryStarted(now: 0)
        let first = recovery.lineAsked(now: 1)
        let second = recovery.lineAsked(now: 3)
        recovery.lineAnswered(first)
        recovery.lineAnswered(second)
        #expect(recovery.phase == .trying)
        #expect(recovery.step(now: 6, isOffline: false) == .pause(seconds: 19))
    }

    @Test func anAnswerFromAnEarlierOutageSaysNothingAboutThisOne() {
        var earlier = CallRecovery()
        earlier.lineLost(now: 0)
        earlier.tryStarted(now: 0)
        _ = earlier.lineAsked(now: 1)
        let second = earlier.lineAsked(now: 3)
        var recovery = CallRecovery()
        recovery.lineLost(now: 4)
        recovery.tryStarted(now: 4)
        recovery.lineAnswered(second)
        #expect(recovery.phase == .trying)
    }

    @Test func comingToTheFrontTriesAtOnceAndPressingTryNowTwiceTriesOnce() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.away))
        #expect(await rig.wait(20))
        let before = rig.tries
        rig.viewModel.handleAppEnteredBackground()
        rig.viewModel.handleAppBecameActive()
        #expect(await settle { rig.tries == before + 1 })
        #expect(await rig.wait(0))
        rig.clock.move(0.25)
        let pressed = rig.tries
        rig.line = .hanging
        rig.viewModel.retryRecoveryNow()
        rig.viewModel.retryRecoveryNow()
        #expect(await settle { rig.tries == pressed + 1 })
        #expect(await rig.wait(5))
        #expect(rig.tries == pressed + 1)
        #expect(await settle { rig.call.reconnectingBanner() != nil })
        await rig.finish()
    }

    @Test func openingTheAppReplacesATryThatHangs() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.hanging))
        rig.viewModel.handleAppEnteredBackground()
        #expect(rig.viewModel.state.isResumingFromBackground)
        rig.line = .open
        rig.viewModel.handleAppBecameActive()
        #expect(await rig.reaches(.joined))
        rig.answerHangingTries()
        #expect(await rig.wait(30))
        #expect(rig.tries == 2)
        #expect(rig.viewModel.state.connectionState == .joined)
        await rig.finish()
    }

    @Test(arguments: [false, true])
    func aPhoneThatSleptPastTheLimitStillTriesBeforeItGivesUp(hungWhenItSlept: Bool) async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(hungWhenItSlept ? .hanging : .away))
        #expect(await rig.wait(5))
        rig.line = .open
        rig.clock.move(900)
        #expect(await rig.reaches(.joined))
        await rig.finish()
    }

    @Test func leavingAtTheMomentTheAppGivesUpIsALeave() async {
        let rig = Rig()
        let viewModel = rig.viewModel
        #expect(await rig.join())
        #expect(await rig.lose(.away))
        #expect(await rig.wait(299))
        let clock = rig.clock
        var hasLeft = false
        viewModel.recoveryClock = {
            if !hasLeft {
                hasLeft = true
                Task { @MainActor in viewModel.leaveRoom() }
            }
            return clock.now
        }
        clock.move(1)
        #expect(await settle { viewModel.state.connectionState == .disconnected && viewModel.lastJoinContext == nil })
        #expect(viewModel.state.terminalOutcome?.kind == .left)
        await rig.finish()
    }

    @Test func withoutAMeetingToReturnToTheAppGivesUpOnce() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.away))
        #expect(await rig.wait(1))
        rig.viewModel.lastJoinContext = nil
        rig.viewModel.retryRecoveryNow()
        #expect(await settle { rig.viewModel.state.terminalOutcome?.kind == .connectionLost })
        #expect(!rig.viewModel.recovery.isActive)
        await rig.finish()
    }

    @Test func aRateLimitIsWaitedOut() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.answers(MeetingHTTPStatusError(statusCode: 429, retryAfterSeconds: 30, message: ""))))
        #expect(await rig.wait(29))
        #expect(rig.tries == 1)
        rig.line = .open
        #expect(await rig.wait(1))
        #expect(await rig.reaches(.joined))
        await rig.finish()
    }

    @Test(arguments: [(0, 20.0), (30, 30.0)])
    func aWrongOfflineReportDoesNotShortenTheWaitTheServerAskedFor(retryAfterSeconds: Int, expected: Double) {
        var recovery = CallRecovery()
        recovery.lineLost(now: 0.0)
        recovery.tryStarted(now: 0.0)
        recovery.tryFailed(now: 0.0, retryAfterSeconds: retryAfterSeconds)
        #expect(recovery.step(now: 0.0, isOffline: true) == .pause(seconds: expected))
        #expect(recovery.step(now: expected, isOffline: true) == .tryNow)
    }

    @Test func aChangeOfNetworkInTheWaitingRoomKnocksAgain() async {
        let rig = Rig()
        rig.line = .waitingRoom
        rig.viewModel.joinRoom(roomId: "room-a", displayName: "Ana", clientId: "test-client")
        #expect(await rig.reaches(.waiting))
        await rig.loseTheNetwork()
        #expect(rig.viewModel.socketManager.isConnected)
        #expect(await rig.findANetwork())
        #expect(await settle { rig.tries == 2 })
        #expect(await rig.reaches(.waiting))
        await rig.finish()
    }

    @Test func aMoveToAnotherRoomDropsTheJoinThatWasStillSettingUp() async {
        let rig = Rig()
        rig.viewModel.state.isMuted = false
        rig.call.calls.hold("createTransports")
        rig.viewModel.joinRoom(roomId: "room-a", displayName: "Ana", clientId: "test-client")
        #expect(await settle { rig.call.calls.isHolding("createTransports") })
        rig.call.calls.hold("cleanup(notifyLocalState: true)")
        rig.viewModel.socketManager.onRedirect?(RedirectNotification(roomId: "room-a", userId: nil, newRoomId: "room-b"))
        #expect(await settle { rig.call.calls.isHolding("cleanup(notifyLocalState: true)") })
        rig.call.calls.release("createTransports")
        #expect(await settle { rig.call.calls.count("cleanup(notifyLocalState: false)") == 1 })
        #expect(rig.call.calls.count("startProducingAudio") == 0)
        rig.call.calls.release("cleanup(notifyLocalState: true)")
        #expect(await settle { rig.viewModel.lastJoinContext?.roomId == "room-b" && rig.viewModel.state.connectionState == .joined })
        await rig.finish()
    }

    @Test(arguments: [
        (JoinRefusal(message: "You are not allowed to join this meeting.", endNotice: nil), MeetingTerminalOutcomeKind.removed),
        (JoinRefusal(message: "Thanks for coming", endNotice: "Thanks for coming"), .endedByHost),
        (JoinRefusal(message: "Webinar is locked.", endNotice: nil), .connectionLost)
    ])
    func aFinalAnswerEndsTheCallAtOnce(refusal: JoinRefusal, outcome: MeetingTerminalOutcomeKind) async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.answers(refusal)))
        #expect(await settle { rig.viewModel.state.terminalOutcome?.kind == outcome })
        #expect(rig.tries == 1)
        #expect(rig.viewModel.premeeting.root == PremeetingRootDecision.home)
        #expect(rig.viewModel.premeeting.path.isEmpty)
        #expect(!rig.viewModel.recovery.isActive)
        await rig.finish()
    }

    @Test func aFullRoomIsAskedAFewTimesAndNotForFiveMinutes() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.lose(.answers(JoinRefusal(message: "This meeting is full.", endNotice: nil))))
        #expect(await rig.wait(40))
        #expect(rig.viewModel.state.terminalOutcome?.kind == .connectionLost)
        #expect(rig.tries == CallRecovery.refusalLimit)
        await rig.finish()
    }

    @Test(arguments: ["Socket is not connected", "Timed out waiting for produce acknowledgement"])
    func aMicrophoneAndCameraThatDidNotStartForWantOfALineStartWithTheNextTry(failure: String) async {
        let rig = Rig()
        #expect(await rig.join(micOn: true, cameraOn: true))
        rig.call.calls.hold("startProducingAudio")
        rig.call.calls.hold("startProducingVideo")
        #expect(await rig.lose(.open))
        #expect(await settle {
            rig.call.calls.isHolding("startProducingAudio") && rig.call.calls.isHolding("startProducingVideo")
        })
        rig.call.calls.fail("startProducingAudio", with: LineFailure(failure))
        rig.call.calls.fail("startProducingVideo", with: LineFailure(failure))
        #expect(await settle { rig.viewModel.recovery.phase == .waiting })
        #expect(await rig.wait(1))
        #expect(await rig.reaches(.joined))
        #expect(rig.tries == 2)
        #expect(rig.isSending(mic: true, camera: true))
        #expect(rig.viewModel.state.errorMessage == nil)
        await rig.finish()
    }

    @Test func aLineThatFailsEachTimeTheMicrophoneStartsIsNotTakenForARefusal() async {
        let rig = Rig()
        #expect(await rig.join(micOn: true))
        rig.call.calls.hold("startProducingAudio")
        #expect(await rig.lose(.open))
        for _ in 0...CallRecovery.refusalLimit {
            #expect(await settle { rig.call.calls.isHolding("startProducingAudio") })
            rig.call.calls.fail("startProducingAudio", with: LineFailure("Timed out waiting for produce acknowledgement"))
            #expect(await settle { rig.viewModel.recovery.phase == .waiting })
            rig.call.calls.hold("startProducingAudio")
            rig.viewModel.retryRecoveryNow()
        }
        #expect(await settle { rig.call.calls.isHolding("startProducingAudio") })
        rig.call.calls.release("startProducingAudio")
        #expect(await rig.reaches(.joined))
        #expect(rig.isSending(mic: true, camera: false))
        await rig.finish()
    }

    @Test func aFirstJoinThatLosesTheLineWhileTheCameraStartsKeepsTheCameraOn() async {
        let rig = Rig()
        rig.viewModel.state.isCameraOff = false
        rig.call.calls.hold("startProducingVideo")
        rig.viewModel.joinRoom(roomId: "room-a", displayName: "Ana", clientId: "test-client")
        #expect(await settle { rig.call.calls.isHolding("startProducingVideo") })
        rig.call.calls.fail("startProducingVideo", with: LineFailure("Timed out waiting for produce acknowledgement"))
        #expect(await settle { rig.tries == 2 })
        #expect(await rig.reaches(.joined))
        #expect(rig.isSending(mic: false, camera: true))
        await rig.finish()
    }

    enum Change: CaseIterable {
        case unmute, mute, cameraOn, chatUnmute, chatCameraOn, lostMicrophone, lostCamera
    }

    @Test(arguments: Change.allCases)
    func aChangeWhoseAnswerNeverCameKeepsTheChoiceAndRejoins(change: Change) async throws {
        let rig = Rig()
        let viewModel = rig.viewModel
        let startsOn = change == .mute || change == .lostMicrophone || change == .lostCamera
        #expect(await rig.join(micOn: startsOn, cameraOn: startsOn))
        let mic = startsOn ? change != .mute : change == .unmute || change == .chatUnmute
        let camera = startsOn || change == .cameraOn || change == .chatCameraOn
        let request: String
        switch change {
        case .mute: request = "setAudioEnabled(false)"
        case .unmute, .chatUnmute, .lostMicrophone: request = "startProducingAudio"
        case .cameraOn, .chatCameraOn, .lostCamera: request = "startProducingVideo"
        }
        rig.call.calls.hold(request)
        switch change {
        case .unmute, .mute: viewModel.toggleMute()
        case .cameraOn: viewModel.toggleCamera()
        case .chatUnmute: viewModel.executeChatCommand(try #require(ChatCommandParser.parse("/unmute")))
        case .chatCameraOn: viewModel.executeChatCommand(try #require(ChatCommandParser.parse("/camera on")))
        case .lostMicrophone:
            rig.call.media.hasLocalAudioProducer = false
            rig.call.media.onLocalAudioProducerLost?()
        case .lostCamera:
            rig.call.media.hasLocalVideoProducer = false
            rig.call.media.onLocalVideoProducerLost?()
        }
        #expect(await settle { rig.call.calls.isHolding(request) })
        rig.call.calls.fail(request, with: LineFailure("Timed out waiting for an acknowledgement"))
        #expect(await settle { rig.tries == 1 })
        #expect(await rig.reaches(.joined))
        #expect(rig.isSending(mic: mic, camera: camera))
        #expect(viewModel.state.errorMessage == nil)
        await rig.finish()
    }

    @Test func aRejoinThatHasToWaitStopsFilmingAndBeingLetInStartsAgainOnTheSameAudioRoute() async {
        let rig = Rig()
        #expect(await rig.join(micOn: true, cameraOn: true))
        #expect(await rig.lose(.waitingRoom))
        #expect(await rig.reaches(.waiting))
        #expect(!rig.call.media.isLocalAudioPublishingHealthy)
        #expect(!rig.call.media.hasLocalVideoProducer)
        #expect(!rig.viewModel.state.isMuted && !rig.viewModel.state.isCameraOff)
        rig.line = .open
        rig.viewModel.socketManager.onJoinApproved?(JoinDecisionNotification(roomId: "room-a"))
        #expect(await settle { rig.viewModel.state.connectionState == .joined && !rig.viewModel.isSettingUpJoinMedia })
        #expect(rig.isSending(mic: true, camera: true))
        #expect(rig.call.calls.count("releaseCallAudio") == 0)
        await rig.finish()
    }

    @Test func aSharedScreenStopsWhenTheLineIsLost() async {
        let rig = Rig()
        #expect(await rig.join())
        #expect(await rig.shareScreen())
        await rig.loseTheNetwork()
        #expect(await rig.lose(.away))
        #expect(!rig.viewModel.state.isScreenSharing)
        #expect(await settle { !rig.screen.holdsAnything && rig.call.media.testScreenShareGrant == nil })
        #expect(rig.viewModel.screenShare.phase == .idle)
        #expect(rig.tries == 0)
        await rig.finish()
    }

    @Test func aCameraTurnedOffWhileReconnectingStopsFilmingAlthoughATryStartsRightAfter() async {
        let rig = Rig()
        #expect(await rig.join(cameraOn: true))
        #expect(await rig.lose(.away))
        #expect(await settle { rig.viewModel.recovery.phase == .waiting })
        rig.line = .hanging
        rig.viewModel.toggleCamera()
        #expect(!rig.call.media.localVideoEnabled)
        rig.viewModel.retryRecoveryNow()
        #expect(await settle { rig.call.calls.count("suspendLocalVideoForRecovery") == 1 })
        #expect(rig.viewModel.state.isCameraOff)
        await rig.finish()
    }

    @Test func theLastChoiceMadeWhileReconnectingIsTheOneThatIsSent() async {
        let rig = Rig()
        #expect(await rig.join(micOn: true, cameraOn: true))
        #expect(await rig.lose(.away))
        #expect(await settle { rig.viewModel.recovery.phase == .waiting })
        rig.viewModel.toggleCamera()
        rig.viewModel.toggleMute()
        #expect(await settle { rig.call.calls.count("suspendLocalVideoForRecovery") == 1 })
        rig.viewModel.toggleCamera()
        rig.viewModel.toggleMute()
        #expect(await rig.call.reportsHandled())
        rig.line = .open
        #expect(await rig.wait(1))
        #expect(await rig.reaches(.joined))
        #expect(rig.isSending(mic: true, camera: true))
        await rig.finish()
    }

    @Test func aMicrophoneTheServerClosedDuringARejoinStaysOn() async {
        let rig = Rig()
        #expect(await rig.join(micOn: true))
        #expect(await rig.lose(.hanging))
        rig.call.media.testClosesLocalMedia = rig.call.closesLocalProducerOnce("audio")
        rig.call.closeLocalMicrophone()
        #expect(await settle { !rig.call.media.hasLocalAudioProducer })
        rig.line = .open
        rig.answerHangingTries()
        #expect(await rig.reaches(.joined))
        #expect(rig.isSending(mic: true, camera: false))
        await rig.finish()
    }

    @Test func anIceRestartWithoutAnAnswerBecomesARejoin() async {
        let rig = Rig()
        #expect(await rig.join())
        rig.call.calls.hold("restartIce")
        await rig.loseTheNetwork()
        #expect(await rig.findANetwork())
        #expect(await settle { rig.call.calls.isHolding("restartIce") && rig.clock.isPaused(for: 8) })
        rig.clock.move(8)
        #expect(await settle { rig.tries == 1 })
        #expect(await rig.reaches(.joined))
        await rig.finish()
    }
}

private struct LineFailure: LocalizedError {
    let errorDescription: String?

    init(_ message: String) {
        errorDescription = message
    }
}
#endif
