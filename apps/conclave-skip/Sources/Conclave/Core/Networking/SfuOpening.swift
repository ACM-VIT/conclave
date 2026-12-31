import Foundation

struct SfuConnectionError: LocalizedError {
    let message: String
    let isRefusal: Bool

    var errorDescription: String? { message }

    static let timedOut = SfuConnectionError(message: "Timed out waiting for SFU connection", isRefusal: false)
    static let closed = SfuConnectionError(message: "Socket disconnected before connection completed", isRefusal: false)
}

struct SfuRoute: Equatable {
    static let webSocketHeadStartMilliseconds = 4_000

    let url: String
    let isWebSocketOnly: Bool
    let headStartMilliseconds: Int

    static func routes(url: String) -> [SfuRoute] {
        [
            SfuRoute(url: url, isWebSocketOnly: true, headStartMilliseconds: webSocketHeadStartMilliseconds),
            SfuRoute(url: url, isWebSocketOnly: false, headStartMilliseconds: 0)
        ]
    }
}

@MainActor
final class SfuOpening {
    private let makeLink: (SfuRoute) throws -> SfuLink
    private var routes: [SfuRoute]
    private var links: [SfuLink] = []
    private var startedCount = 0
    private var openCount = 0
    private var isCancelled = false
    private var finish: CheckedContinuation<SfuLink, Error>? = nil

    convenience init(url: String, token: String, isEarly: Bool = false) {
        self.init(url: url, makeLink: { route in
            try SfuLink(route: route, token: token, isEarly: isEarly)
        })
    }

    init(url: String, makeLink: @escaping (SfuRoute) throws -> SfuLink) {
        self.makeLink = makeLink
        self.routes = SfuRoute.routes(url: url)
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

    private func startNextRoute() {
        guard finish != nil, !routes.isEmpty else { return }
        let route = routes.removeFirst()
        startedCount += 1
        openCount += 1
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
        do {
            let link = try makeLink(route)
            links.append(link)
            try await link.opened()
            succeed(link)
        } catch {
            routeFailed(error)
        }
    }

    private func succeed(_ link: SfuLink) {
        guard let finish else {
            link.close()
            return
        }
        self.finish = nil
        closeLinks(keeping: link)
        finish.resume(returning: link)
    }

    private func fail(_ error: Error) {
        guard let finish else { return }
        self.finish = nil
        closeLinks(keeping: nil)
        finish.resume(throwing: error)
    }

    private func routeFailed(_ error: Error) {
        guard finish != nil else { return }
        openCount -= 1
        if (error as? SfuConnectionError)?.isRefusal == true {
            fail(error)
            return
        }
        if !routes.isEmpty {
            startNextRoute()
            return
        }
        if openCount == 0 { fail(error) }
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
