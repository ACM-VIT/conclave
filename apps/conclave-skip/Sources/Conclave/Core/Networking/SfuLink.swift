#if os(iOS) && !SKIP && canImport(SocketIO)
import Foundation
import SocketIO

final class SfuSocketManager: SocketManager {
    var isEarly = false

    override func connectSocket(_ socket: SocketIOClient, withPayload payload: [String: Any]? = nil) {
        super.connectSocket(socket, withPayload: isEarly ? payload : payload?.filter { $0.key != "early" })
    }
}

@MainActor
final class SfuLink {
    private static let timeoutNanoseconds: UInt64 = 15_000_000_000

    let route: SfuRoute
    let token: String
    let manager: SfuSocketManager
    let socket: SocketIOClient
    private(set) var isOpen = false
    var onEnded: (() -> Void)?
    private var opening: CheckedContinuation<Void, Error>?
    private var timeout: Task<Void, Never>?

    init(route: SfuRoute, token: String, isEarly: Bool) throws {
        guard let url = URL(string: route.url) else { throw SocketError.invalidURL }
        self.route = route
        self.token = token
        manager = SfuSocketManager(
            socketURL: url,
            config: [
                .log(false),
                .compress,
                .forceNew(true),
                .forceWebsockets(route.isWebSocketOnly),
                .reconnects(false),
                .reconnectAttempts(8),
                .reconnectWait(1),
                .reconnectWaitMax(5)
            ]
        )
        manager.isEarly = isEarly
        socket = manager.defaultSocket
    }

    func opened() async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            opening = continuation
            socket.on(clientEvent: .connect) { [weak self] _, _ in
                self?.didOpen()
            }
            socket.on(clientEvent: .error) { [weak self] data, _ in
                self?.end(Self.connectionError(from: data))
            }
            socket.on(clientEvent: .disconnect) { [weak self] _, _ in
                self?.end(SfuConnectionError.closed)
            }
            timeout = Task { [weak self] in
                try? await Task.sleep(nanoseconds: Self.timeoutNanoseconds)
                guard !Task.isCancelled else { return }
                self?.end(SfuConnectionError.timedOut)
            }
            socket.connect(withPayload: ["token": token, "early": true])
        }
    }

    func close() {
        end(SfuConnectionError.closed)
    }

    func handOver() {
        timeout?.cancel()
        onEnded = nil
        socket.removeAllHandlers()
        manager.isEarly = false
        manager.reconnects = true
    }

    private func didOpen() {
        guard let opening else { return }
        self.opening = nil
        timeout?.cancel()
        isOpen = true
        opening.resume()
    }

    private func end(_ error: Error) {
        guard opening != nil || isOpen else { return }
        let opening = self.opening
        let onEnded = self.onEnded
        self.opening = nil
        self.onEnded = nil
        isOpen = false
        timeout?.cancel()
        socket.removeAllHandlers()
        manager.disconnect()
        opening?.resume(throwing: error)
        onEnded?()
    }

    private static func connectionError(from data: [Any]) -> SfuConnectionError {
        if let refusal = data.first as? [String: Any] {
            return SfuConnectionError(message: refusal["message"] as? String ?? "Connection error", isRefusal: true)
        }
        let message = data.first as? String ?? (data.first as? Error)?.localizedDescription ?? ""
        return SfuConnectionError(message: message.isEmpty ? "Socket error" : message, isRefusal: false)
    }
}
#endif
