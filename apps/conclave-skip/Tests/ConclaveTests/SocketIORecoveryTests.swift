#if os(iOS) && !SKIP
import SocketIO
import Testing
@testable import Conclave

@MainActor
struct SocketIORecoveryTests {
    @Test func transportLossIsReportedBeforeTheNextNamespaceConnect() async throws {
        let adapter = SocketIOManager()
        defer { adapter.disconnect() }
        var events: [String] = []
        adapter.onConnected = { events.append("connected") }
        adapter.onDisconnected = { _ in events.append("disconnected") }

        let connecting = Task { try await adapter.connect(sfuURL: "http://127.0.0.1:9", token: "local-test") }
        defer { connecting.cancel() }
        let socket = try await waitForSocket(adapter)
        socket.didConnect(toNamespace: "/", payload: nil)
        try await connecting.value

        socket.setReconnecting(reason: "transport close")
        #expect(!adapter.isConnected)
        #expect(events == ["connected", "disconnected"])

        socket.didConnect(toNamespace: "/", payload: nil)
        #expect(adapter.isConnected)
        #expect(events == ["connected", "disconnected", "connected"])
    }

    @Test func aServerNamespaceDisconnectHasTheSameReasonOnBothPlatforms() async throws {
        let adapter = SocketIOManager()
        defer { adapter.disconnect() }
        var disconnectReason: String?
        adapter.onDisconnected = { disconnectReason = $0 }

        let connecting = Task { try await adapter.connect(sfuURL: "http://127.0.0.1:9", token: "local-test") }
        defer { connecting.cancel() }
        let socket = try await waitForSocket(adapter)
        socket.didConnect(toNamespace: "/", payload: nil)
        try await connecting.value

        socket.didDisconnect(reason: "Got Disconnect")
        #expect(disconnectReason == "io server disconnect")
    }

    private func waitForSocket(_ adapter: SocketIOManager) async throws -> SocketIOClient {
        let deadline = ContinuousClock.now + .seconds(1)
        while adapter.socket == nil, ContinuousClock.now < deadline {
            await Task.yield()
        }
        return try #require(adapter.socket)
    }
}
#endif
