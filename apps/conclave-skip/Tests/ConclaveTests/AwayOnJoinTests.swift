#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
@Suite(.serialized)
struct AwayOnJoinTests {
    private let remote = "remote@example.com#remote-session"

    private func answer() throws -> JoinRoomResponse {
        try JSONDecoder().decode(JoinRoomResponse.self, from: Data("""
        {"roomId":"room-a","status":"joined","rtpCapabilities":{},"existingProducers":[],
         "displayNameSnapshot":[{"userId":"\(remote)","displayName":"Omar"}]}
        """.utf8))
    }

    private func serverTellsWhoIsHere(_ call: RejoinHarness) {
        let socket = call.viewModel.socketManager
        let user = DisplayNameSnapshotUser(userId: remote, displayName: "Omar")
        socket.onDisplayNameSnapshot?(DisplayNameSnapshotNotification(users: [user], roomId: "room-a"))
        socket.onParticipantConnectionState?(ParticipantConnectionStateNotification(
            userId: remote, roomId: "room-a", state: "reconnecting", reason: "ping timeout",
            graceMs: nil, downtimeMs: nil, updatedAt: nil
        ))
    }

    @Test func somebodyAwayIsStillMarkedAfterAJoinAndAfterARejoin() async throws {
        let call = RejoinHarness()
        let viewModel = call.viewModel
        let teardown = "cleanup(notifyLocalState: false)"
        viewModel.testJoinResponse = try answer()
        func joinsWithTheMark() async -> Bool {
            await settle {
                call.releaseJoinAttempts()
                return viewModel.state.connectionState == .joined &&
                    viewModel.state.participants[remote]?.connectionStatus?.state == .reconnecting
            }
        }

        viewModel.joinRoom(roomId: "room-a", displayName: "Local User", clientId: "test-client")
        #expect(await settle { call.calls.isHolding(teardown) })
        serverTellsWhoIsHere(call)
        for _ in 0..<20 { await Task.yield() }
        #expect(await joinsWithTheMark())

        call.media.isConfigured = true
        viewModel.socketManager.onDisconnected?("transport close")
        #expect(await settle { viewModel.state.connectionState == .reconnecting })
        viewModel.socketManager.onConnected?()
        #expect(await settle { call.calls.isHolding(teardown) })
        serverTellsWhoIsHere(call)
        for _ in 0..<20 { await Task.yield() }
        #expect(await joinsWithTheMark())
        await call.finish()
    }
}
#endif
