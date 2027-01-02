#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
@Suite(.serialized)
struct HostTurnOffWhileJoiningTests {
    private static let teardown = "cleanup(notifyLocalState: false)"

    private func liveCall() async -> RejoinHarness {
        let call = RejoinHarness()
        call.answerJoins()
        call.media.testModelsLocalAudioState = true
        #expect(await call.joinAnswered(muted: false, cameraOff: false))
        #expect(await settle { !call.viewModel.isSettingUpJoinMedia && self.isLive(call) })
        return call
    }

    private func isLive(_ call: RejoinHarness) -> Bool {
        call.media.isLocalAudioPublishingHealthy && call.media.hasLocalVideoProducer
    }

    private func isOff(_ call: RejoinHarness) -> Bool {
        call.viewModel.state.isMuted && call.viewModel.state.isCameraOff
    }

    private func starts(_ call: RejoinHarness) -> Int {
        call.calls.count("startProducingAudio") + call.calls.count("startProducingVideo")
    }

    private func rejoin(_ call: RejoinHarness) {
        call.viewModel.socketManager.isConnected = true
        call.media.onTransportConnectionStateChanged?("consumer", "refused")
    }

    private func turnOff(_ call: RejoinHarness) {
        call.deliverAdminMute()
        call.deliverAdminCameraOff()
    }

    private func isBack(_ call: RejoinHarness) async -> Bool {
        await settle { call.viewModel.state.connectionState == .joined && !call.viewModel.isSettingUpJoinMedia }
    }

    @Test func whatTheHostTurnedOffIsNotPublishedByARejoin() async {
        let call = await liveCall()
        let before = starts(call)
        call.media.isConfigured = true
        rejoin(call)
        #expect(await settle { call.calls.isHolding(Self.teardown) })

        turnOff(call)
        #expect(await settle { self.isOff(call) })
        call.media.isConfigured = false
        call.calls.release(Self.teardown)
        #expect(await isBack(call))
        #expect(starts(call) == before)
        #expect(isOff(call))
        await call.finish()
    }

    @Test func aTurnOffThatComesWhileTheDevicesStartStopsThemBeforeTheCallIsBack() async {
        let call = await liveCall()
        let heard = call.calls.count("microphoneLive")
        let held = ["startProducingAudio", "startProducingVideo", "confirmTransports"]
        held.forEach { call.calls.hold($0) }
        rejoin(call)
        #expect(await settle { call.calls.isHolding("startProducingAudio") && call.calls.isHolding("startProducingVideo") })

        turnOff(call)
        #expect(await settle { self.isOff(call) })
        call.calls.release("startProducingAudio")
        call.calls.release("startProducingVideo")
        #expect(await settle { call.calls.isHolding("confirmTransports") })
        #expect(call.calls.count("microphoneLive") == heard)
        #expect(!call.media.hasLocalVideoProducer)

        call.calls.release("confirmTransports")
        #expect(await isBack(call))
        #expect(isOff(call))
        await call.finish()
    }

    @Test func aTurnOffStaysWhenTheRejoinItCameInFailsAndTheNextOneWorks() async {
        let call = await liveCall()
        call.calls.hold("confirmTransports")
        rejoin(call)
        #expect(await settle { call.calls.isHolding("confirmTransports") && self.isLive(call) })

        turnOff(call)
        #expect(await settle { self.isOff(call) })
        let before = starts(call)
        call.calls.fail("confirmTransports", with: URLError(.badServerResponse))
        #expect(await isBack(call))
        #expect(starts(call) == before)
        #expect(isOff(call))
        await call.finish()
    }

    @Test func aMuteWhileEnteringWinsOverAnEarlierPressAndLeavesTheCamera() async {
        let call = RejoinHarness()
        call.answerJoins()
        call.media.isConfigured = true
        call.viewModel.state.isMuted = true
        call.viewModel.state.isCameraOff = true
        call.viewModel.joinRoom(roomId: "room-a", displayName: "Local User", clientId: "test-client")
        #expect(await settle { call.calls.isHolding(Self.teardown) })
        call.viewModel.setEntryMediaIntent(mic: true, camera: true)
        #expect(call.viewModel.state.pendingEntryMediaIntent != nil)

        call.deliverAdminMute()
        #expect(await settle { call.endedToggleCount("applyLocalMuteNow") == 1 })
        call.media.isConfigured = false
        call.calls.release(Self.teardown)
        #expect(await isBack(call))
        #expect(await settle { call.media.hasLocalVideoProducer })
        #expect(call.viewModel.state.isMuted)
        #expect(call.calls.count("startProducingAudio") == 0)
        await call.finish()
    }
}
#endif
