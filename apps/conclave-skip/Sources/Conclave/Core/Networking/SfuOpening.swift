import Foundation

struct SfuConnectionError: LocalizedError {
    let message: String
    let isRefusal: Bool

    var errorDescription: String? { message }

    static let timedOut = SfuConnectionError(message: "Timed out waiting for SFU connection", isRefusal: false)
    static let closed = SfuConnectionError(message: "Socket disconnected before connection completed", isRefusal: false)
}

struct SfuRoute: Equatable {
    let url: String
    let isDirect: Bool
    let isWebSocketOnly: Bool
    let headStartMilliseconds: Int
}

@MainActor
final class SfuRouteMemory {
    static let shared = SfuRouteMemory()
    static let webSocketHeadStartMilliseconds = 4_000

    private let directHeadStartMilliseconds: Int
    private var skipsDirect = false

    init(directHeadStartMilliseconds: Int = 250) {
        self.directHeadStartMilliseconds = directHeadStartMilliseconds
    }

    func routes(url: String, directURL: String?) -> [SfuRoute] {
        let usual = [
            SfuRoute(url: url, isDirect: false, isWebSocketOnly: true,
                     headStartMilliseconds: Self.webSocketHeadStartMilliseconds),
            SfuRoute(url: url, isDirect: false, isWebSocketOnly: false, headStartMilliseconds: 0)
        ]
        guard let directURL, !directURL.isEmpty, directURL != url, !skipsDirect else { return usual }
        return [SfuRoute(url: directURL, isDirect: true, isWebSocketOnly: true,
                         headStartMilliseconds: directHeadStartMilliseconds)] + usual
    }

    func won(_ route: SfuRoute) {
        skipsDirect = !route.isDirect
    }

    func networkChanged() {
        skipsDirect = false
    }
}

@MainActor
final class SfuOpening {
    static let directLastChanceMilliseconds = 2_000

    private let memory: SfuRouteMemory
    private let makeLink: (SfuRoute) throws -> SfuLink
    private let hasDirectRoute: Bool
    private var isDirectOpen: Bool
    private var routes: [SfuRoute]
    private var links: [SfuLink] = []
    private var startedCount = 0
    private var openUsualCount = 0
    private var usualError: Error? = nil
    private var isCancelled = false
    private var finish: CheckedContinuation<SfuLink, Error>? = nil

    convenience init(url: String, directURL: String? = nil, token: String, isEarly: Bool = false) {
        self.init(url: url, directURL: directURL, memory: SfuRouteMemory.shared, makeLink: { route in
            try SfuLink(route: route, token: token, isEarly: isEarly)
        })
    }

    init(url: String, directURL: String?, memory: SfuRouteMemory, makeLink: @escaping (SfuRoute) throws -> SfuLink) {
        self.memory = memory
        self.makeLink = makeLink
        let routes = memory.routes(url: url, directURL: directURL)
        self.routes = routes
        let hasDirectRoute = routes.contains(where: { $0.isDirect })
        self.hasDirectRoute = hasDirectRoute
        self.isDirectOpen = hasDirectRoute
    }

    func open() async throws -> SfuLink {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<SfuLink, Error>) in
            guard !isCancelled else {
                continuation.resume(throwing: SfuConnectionError.closed)
                return
            }
            finish = continuation
            startNextRoute()
        }
    }

    func cancel() {
        isCancelled = true
        fail(SfuConnectionError.closed)
    }

    func giveUp(afterMilliseconds milliseconds: Int) {
        after(milliseconds) { self.fail(SfuConnectionError.timedOut) }
    }

    private func startNextRoute() {
        guard finish != nil, !routes.isEmpty else { return }
        let route = routes.removeFirst()
        startedCount += 1
        if !route.isDirect { openUsualCount += 1 }
        let position = startedCount
        Task { @MainActor in
            await self.follow(route)
        }
        guard !routes.isEmpty else { return }
        after(route.headStartMilliseconds) {
            if self.startedCount == position { self.startNextRoute() }
        }
    }

    private func follow(_ route: SfuRoute) async {
        guard finish != nil else { return }
        do {
            let link = try makeLink(route)
            links.append(link)
            try await link.opened()
            succeed(link)
        } catch {
            routeFailed(route, error)
        }
    }

    private func succeed(_ link: SfuLink) {
        guard let finish else {
            link.close()
            return
        }
        self.finish = nil
        if hasDirectRoute { memory.won(link.route) }
        closeLinks(keeping: link)
        finish.resume(returning: link)
    }

    private func fail(_ error: Error) {
        guard let finish else { return }
        self.finish = nil
        closeLinks(keeping: nil)
        finish.resume(throwing: error)
    }

    private func routeFailed(_ route: SfuRoute, _ error: Error) {
        guard finish != nil else { return }
        if route.isDirect {
            isDirectOpen = false
        } else {
            openUsualCount -= 1
            usualError = error
            if (error as? SfuConnectionError)?.isRefusal == true {
                fail(error)
                return
            }
        }
        if !routes.isEmpty {
            startNextRoute()
            return
        }
        guard openUsualCount == 0, let usualError else { return }
        guard isDirectOpen else {
            fail(usualError)
            return
        }
        after(Self.directLastChanceMilliseconds) { self.fail(usualError) }
    }

    private func closeLinks(keeping kept: SfuLink?) {
        for link in links where link !== kept {
            link.close()
        }
        links = []
        routes = []
    }

    private func after(_ milliseconds: Int, _ action: @escaping @MainActor () -> Void) {
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(milliseconds * 1_000_000))
            action()
        }
    }
}
