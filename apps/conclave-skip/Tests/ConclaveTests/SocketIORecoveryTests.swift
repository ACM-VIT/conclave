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

        let socket = try await connect(adapter)
        #expect(adapter.isConnected)
        #expect(events == ["connected"])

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

        let socket = try await connect(adapter)
        socket.didDisconnect(reason: "Got Disconnect")
        #expect(disconnectReason == "io server disconnect")
    }

    private func connect(_ adapter: SocketIOManager) async throws -> SocketIOClient {
        let opening = SfuOpening(url: "http://127.0.0.1:9", directURL: nil, memory: SfuRouteMemory(), makeLink: { route in
            let link = try SfuLink(route: route, token: "local-test", isEarly: false)
            Task { @MainActor in link.socket.didConnect(toNamespace: "/", payload: nil) }
            return link
        })
        try await adapter.connect(opening)
        return try #require(adapter.socket)
    }
}
#endif
