#if os(macOS) && !SKIP
import Foundation

@MainActor
final class SfuLink {
    let route: SfuRoute
    let token: String
    let isEarly: Bool
    var testOpen: @MainActor () async throws -> Void = {
        throw SfuConnectionError(message: "SocketIO not available on macOS", isRefusal: false)
    }
    private(set) var isOpen = false
    private(set) var isClosed = false
    var onEnded: (() -> Void)?

    init(route: SfuRoute, token: String, isEarly: Bool) throws {
        self.route = route
        self.token = token
        self.isEarly = isEarly
    }

    func opened() async throws {
        try await testOpen()
        guard !isClosed else { throw SfuConnectionError.closed }
        isOpen = true
    }

    func close() {
        guard !isClosed else { return }
        isClosed = true
        isOpen = false
        let ended = onEnded
        onEnded = nil
        ended?()
    }
}
#endif
