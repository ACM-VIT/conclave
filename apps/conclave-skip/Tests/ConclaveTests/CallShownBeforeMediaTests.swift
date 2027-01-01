#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
@Suite(.serialized)
struct CallShownBeforeMediaTests {
    private func pending(_ id: MeetingControlID, in call: RejoinHarness) -> Bool? {
        call.viewModel.shell.controls.rows.first(where: { $0.id == id.rawValue })?.isPending
    }

    @Test func theCallIsShownWhileMediaIsStillBeingSetUp() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("createTransports")
        #expect(await call.joinAnswered(muted: false, cameraOff: false))
        #expect(await settle { call.calls.isHolding("createTransports") })
        #expect(call.viewModel.shell.session.phase == .inCall)
        #expect(call.calls.count("startProducingAudio") == 0)
        #expect(await settle { self.pending(.microphone, in: call) == true && self.pending(.camera, in: call) == true })

        call.calls.release("createTransports")
        #expect(await settle { call.media.hasLocalAudioProducer && call.media.hasLocalVideoProducer })
        #expect(await settle { self.pending(.microphone, in: call) == false && self.pending(.camera, in: call) == false })
        #expect(!call.viewModel.state.isMuted)
        #expect(!call.viewModel.state.isCameraOff)
        await call.finish()
    }

    @Test func aConnectedEventThatComesLateLeavesTheCallShown() async {
        let call = RejoinHarness()
        call.answerJoins()
        #expect(await call.joinAnswered())
        #expect(await settle { call.viewModel.state.connectionState == .joined && !call.viewModel.isSettingUpJoinMedia })
        call.viewModel.state.isNetworkOffline = true
        call.viewModel.socketManager.onConnected?()
        #expect(await settle { !call.viewModel.state.isNetworkOffline })
        #expect(call.viewModel.state.connectionState == .joined)
        await call.finish()
    }

    @Test func aMicrophoneIsStillStartingUntilTheSendRouteOpens() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.media.isSendRouteOpening = true
        #expect(await call.joinAnswered(muted: false))
        #expect(await settle { call.media.hasLocalAudioProducer && !call.viewModel.isSettingUpJoinMedia })
        #expect(await settle { self.pending(.microphone, in: call) == true })

        call.media.isSendRouteOpening = false
        call.media.onTransportConnectionStateChanged?("producer", "connected")
        #expect(await settle { self.pending(.microphone, in: call) == false })
        await call.finish()
    }

    @Test func theServersMutedAnswerDoesNotStopMediaThatIsStillStarting() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("createTransports")
        #expect(await call.joinAnswered(muted: false, cameraOff: false))
        #expect(await settle { call.calls.isHolding("createTransports") })

        call.viewModel.socketManager.onAdminRoomStateChanged?(AdminRoomStateChangedNotification(
            roomId: "room-a",
            snapshot: AdminRoomSnapshot(
                id: "room-a", hostUserId: nil, adminUserIds: nil, screenShareProducerId: nil, quality: nil,
                policies: nil, access: nil, appsState: nil,
                participants: [AdminRoomParticipantSnapshot(
                    userId: call.viewModel.state.userId, userKey: nil, displayName: "Named by the server",
                    role: nil, mode: nil, muted: true, cameraOff: true, pendingDisconnect: nil, producers: []
                )],
                pendingUsers: nil
            )
        ))
        #expect(await settle { call.viewModel.state.displayName == "Named by the server" })
        #expect(!call.viewModel.state.isMuted)
        #expect(!call.viewModel.state.isCameraOff)

        call.calls.release("createTransports")
        #expect(await settle { call.media.hasLocalAudioProducer && call.media.hasLocalVideoProducer })
        await call.finish()
    }

    @Test func aMutePressedWhileTheMicrophoneStartsWins() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.media.testModelsLocalAudioState = true
        call.calls.hold("startProducingAudio")
        #expect(await call.joinAnswered(muted: false))
        #expect(await settle { call.calls.isHolding("startProducingAudio") })

        call.viewModel.shell.toggleMicrophone()
        #expect(call.viewModel.state.isMuted)
        #expect(await settle { call.endedToggleCount("toggleMute") == 1 })
        call.calls.release("startProducingAudio")
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        #expect(await call.reportsHandled())
        #expect(call.viewModel.state.isMuted)
        #expect(!call.media.isLocalAudioPublishingHealthy)
        await call.finish()
    }

    @Test func aCameraTurnedOffWhileItStartsStaysOff() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("startProducingVideo")
        #expect(await call.joinAnswered(cameraOff: false))
        #expect(await settle { call.calls.isHolding("startProducingVideo") })

        call.viewModel.shell.toggleCamera()
        #expect(call.viewModel.state.isCameraOff)
        #expect(await settle { call.endedToggleCount("toggleCamera") == 1 })
        call.calls.fail("startProducingVideo", with: URLError(.badServerResponse))
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        #expect(call.viewModel.state.isCameraOff)
        #expect(call.viewModel.state.errorMessage == nil)
        await call.finish()
    }

    @Test func aCameraStartThatSucceedsAfterItWasTurnedOffSendsNothing() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("startProducingVideo")
        #expect(await call.joinAnswered(cameraOff: false))
        #expect(await settle { call.calls.isHolding("startProducingVideo") })

        call.viewModel.shell.toggleCamera()
        #expect(await settle { call.endedToggleCount("toggleCamera") == 1 })
        call.calls.release("startProducingVideo")
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        #expect(await call.releasedCallsReturned())
        #expect(!call.media.hasLocalVideoProducer)
        #expect(call.viewModel.state.isCameraOff)
        #expect(call.viewModel.state.errorMessage == nil)
        await call.finish()
    }

    @Test func aCameraTurnedOnWhileTheTransportsAreMadeStartsOnce() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("createTransports")
        call.calls.hold("startProducingVideo")
        #expect(await call.joinAnswered(muted: false, cameraOff: true))
        #expect(await settle { call.calls.isHolding("createTransports") })

        call.viewModel.shell.toggleCamera()
        #expect(await settle { call.calls.isHolding("startProducingVideo") })
        call.calls.release("createTransports")
        #expect(await settle { call.media.hasLocalAudioProducer && !call.viewModel.isSettingUpJoinMedia })
        #expect(call.calls.count("startProducingVideo") == 1)
        call.calls.release("startProducingVideo")
        #expect(await settle { call.media.hasLocalVideoProducer })
        #expect(!call.viewModel.state.isCameraOff)
        #expect(call.calls.count("startProducingVideo") == 1)
        await call.finish()
    }

    @Test func repairsWaitUntilTheJoinHasPublished() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("createTransports")
        #expect(await call.joinAnswered(muted: false, cameraOff: false))
        #expect(await settle { call.calls.isHolding("createTransports") })

        call.media.onLocalAudioProducerLost?()
        call.media.onLocalVideoProducerLost?()
        call.media.onCallAudioRouteChanged?()
        for _ in 0..<50 { await Task.yield() }
        #expect(call.calls.count("startProducingAudio") == 0)
        #expect(call.calls.count("startProducingVideo") == 0)

        call.calls.release("createTransports")
        #expect(await settle { call.media.hasLocalAudioProducer && call.media.hasLocalVideoProducer })
        #expect(call.calls.count("startProducingAudio") == 1)
        #expect(call.calls.count("startProducingVideo") == 1)
        await call.finish()
    }

    @Test func theMicrophoneTheCameraAndTheOthersStartTogether() async {
        let call = RejoinHarness()
        call.answerJoins(existingProducers: [
            ProducerInfo(producerId: "ana-mic", producerUserId: "ana", kind: "audio", type: "webcam", paused: false, roomId: "room-a"),
            ProducerInfo(producerId: "ana-cam", producerUserId: "ana", kind: "video", type: "webcam", paused: false, roomId: "room-a")
        ])
        let work = ["startProducingAudio", "startProducingVideo", "consume:ana-mic", "consume:ana-cam"]
        work.forEach { call.calls.hold($0) }
        #expect(await call.joinAnswered(muted: false, cameraOff: false))
        #expect(await settle { work.allSatisfy { call.calls.isHolding($0) } })
        work.forEach { call.calls.release($0) }
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        await call.finish()
    }

    @Test func aTransportTheServerRefusesWhileJoiningGoesToAReconnect() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("confirmTransports")
        #expect(await call.joinAnswered(muted: false))
        #expect(await settle { call.calls.isHolding("confirmTransports") })
        let first = call.generation

        call.media.onTransportConnectionStateChanged?("producer", "refused")
        call.calls.fail("confirmTransports", with: URLError(.badServerResponse))
        #expect(await settle { call.generation == first + 1 && call.viewModel.state.connectionState == .joined })
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        #expect(call.generation == first + 1)
        #expect(call.viewModel.state.terminalOutcome == nil)
        await call.finish()
    }

    @Test func aRefusalThatComesAfterTheTransportCheckGoesToAReconnect() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("confirmTransports")
        #expect(await call.joinAnswered(muted: false))
        #expect(await settle { call.calls.isHolding("confirmTransports") })
        let first = call.generation
        call.viewModel.socketManager.isConnected = true

        call.media.onTransportConnectionStateChanged?("consumer", "refused")
        for _ in 0..<50 { await Task.yield() }
        #expect(call.generation == first)
        call.calls.release("confirmTransports")
        #expect(await settle { call.generation == first + 1 && call.viewModel.state.connectionState == .joined })
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        #expect(call.generation == first + 1)
        #expect(call.viewModel.state.terminalOutcome == nil)
        await call.finish()
    }

    @Test func aRefusalThatComesAfterTheCheckOfAReconnectIsTriedAgain() async {
        let call = RejoinHarness()
        call.answerJoins()
        #expect(await call.joinAnswered())
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        let first = call.generation
        call.viewModel.socketManager.isConnected = true
        call.calls.hold("confirmTransports")
        call.media.onTransportConnectionStateChanged?("consumer", "refused")
        #expect(await settle { call.generation == first + 1 && call.calls.isHolding("confirmTransports") })

        call.media.onTransportConnectionStateChanged?("consumer", "refused")
        for _ in 0..<50 { await Task.yield() }
        call.calls.release("confirmTransports")
        #expect(await settle { call.generation == first + 2 && call.viewModel.state.connectionState == .joined })
        #expect(call.viewModel.state.terminalOutcome == nil)
        await call.finish()
    }

    @Test func comingBackAsksForPicturesBeforeTheRestOfTheCallIsChecked() async {
        let call = RejoinHarness()
        call.answerJoins()
        #expect(await call.joinAnswered())
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        call.viewModel.socketManager.isConnected = true
        call.viewModel.handleAppEnteredBackground()
        #expect(await settle { !call.media.testLastReceiveVideo })

        call.calls.hold("getProducers")
        call.viewModel.handleAppBecameActive()
        call.clearResumeSnapshot()
        #expect(await settle { call.calls.isHolding("getProducers") })
        #expect(call.media.testLastReceiveVideo, "the check of the call has only just begun")
        call.calls.release("getProducers")
        await call.finish()
    }

    @Test func aTransportTheServerRefusesLaterGoesToAReconnect() async {
        let call = RejoinHarness()
        call.answerJoins()
        #expect(await call.joinAnswered())
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia })
        let first = call.generation
        call.viewModel.socketManager.isConnected = true

        call.media.onTransportConnectionStateChanged?("consumer", "refused")
        #expect(await settle { call.generation == first + 1 && call.viewModel.state.connectionState == .joined })
        await call.finish()
    }

    @Test func mediaThatCannotBeSetUpGoesToAReconnect() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("createTransports")
        #expect(await call.joinAnswered(muted: false))
        #expect(await settle { call.calls.isHolding("createTransports") })
        let first = call.generation

        call.calls.hold("createTransports")
        call.calls.fail("createTransports", with: URLError(.badServerResponse))
        #expect(await settle { call.generation == first + 1 && call.calls.isHolding("createTransports") })
        #expect(call.viewModel.state.connectionState != .joined)
        #expect(call.viewModel.state.isRecoveringConnection)
        #expect(call.viewModel.state.terminalOutcome == nil)

        call.calls.release("createTransports")
        #expect(await settle { call.viewModel.state.connectionState == .joined && call.media.hasLocalAudioProducer })
        #expect(!call.viewModel.state.isRecoveringConnection)
        await call.finish()
    }

    @Test func leavingWhileMediaStartsPublishesNothing() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.calls.hold("createTransports")
        #expect(await call.joinAnswered(muted: false, cameraOff: false))
        #expect(await settle { call.calls.isHolding("createTransports") })
        call.calls.stopHoldingEvery("cleanup(notifyLocalState: false)")

        call.viewModel.leaveRoom()
        #expect(await settle { call.viewModel.state.connectionState == .disconnected })
        call.calls.release("createTransports")
        #expect(await call.releasedCallsReturned())
        for _ in 0..<50 { await Task.yield() }
        #expect(call.calls.count("startProducingAudio") == 0)
        #expect(call.viewModel.state.connectionState == .disconnected)
        await call.finish()
    }

    @Test func twoCallersShareOneAttemptAndANewSessionStartsItsOwn() async throws {
        let attempt = SharedAttempt()
        var starts = 0
        var waiting: [CheckedContinuation<Void, Never>] = []
        let operation: @MainActor () async throws -> Void = {
            starts += 1
            await withCheckedContinuation { waiting.append($0) }
        }
        let first = Task { try await attempt.run(generation: 1, operation) }
        #expect(await settle { waiting.count == 1 })
        let second = Task { try await attempt.run(generation: 1, operation) }
        for _ in 0..<20 { await Task.yield() }
        #expect(starts == 1)
        let next = Task { try await attempt.run(generation: 2, operation) }
        #expect(await settle { starts == 2 })
        for continuation in waiting { continuation.resume() }
        try await first.value
        try await second.value
        try await next.value
        let again = Task { try await attempt.run(generation: 2, operation) }
        #expect(await settle { starts == 3 })
        waiting.last?.resume()
        try await again.value
    }
}
#endif
