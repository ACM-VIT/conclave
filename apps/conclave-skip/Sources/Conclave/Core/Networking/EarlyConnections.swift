import Foundation

struct IntendedJoin {
    let roomId: String
    let sessionId: String
    let user: SfuJoinUser?
    let isHost: Bool
    let joinMode: JoinMode
    let clientId: String
    let allowRoomCreation: Bool
    let meetingInviteCode: String?
    let webinarInviteCode: String?
    var isRejoin = false

    var key: [String] {
        [
            roomId,
            sessionId,
            user?.id ?? "",
            user?.email ?? "",
            user?.name ?? "",
            isHost ? "host" : "",
            joinMode.rawValue,
            clientId,
            allowRoomCreation ? "creates" : ""
        ]
    }

    func fetchInfo(prepare: Bool = false) async throws -> SfuJoinInfo {
        try await SfuJoinService.fetchJoinInfo(
            roomId: roomId,
            sessionId: sessionId,
            user: user,
            isHost: isHost,
            clientId: clientId,
            allowRoomCreation: allowRoomCreation,
            joinMode: joinMode,
            meetingInviteCode: meetingInviteCode,
            webinarInviteCode: webinarInviteCode,
            prepare: prepare,
            onNewLine: isRejoin
        )
    }
}

struct EarlyConnection {
    let joinInfo: SfuJoinInfo
    let link: SfuLink?
}

@MainActor
final class EarlyOpening {
    let key: [String]
    let expiresAtMillis: Double
    var onEnded: (() -> Void)? = nil
    private var opening: SfuOpening? = nil
    private var connection: EarlyConnection? = nil
    private var isOver = false
    private var waiting: [CheckedContinuation<Bool, Never>] = []

    init(key: [String], expiresAtMillis: Double) {
        self.key = key
        self.expiresAtMillis = expiresAtMillis
    }

    func open(ask: () async throws -> SfuJoinInfo, makeOpening: @MainActor (SfuJoinInfo) -> SfuOpening) async {
        do {
            let joinInfo = try await ask()
            guard !isOver else { return }
            let opening = makeOpening(joinInfo)
            self.opening = opening
            let link = try await openedLink(opening)
            guard !isOver else {
                link?.close()
                return
            }
            link?.onEnded = { self.drop() }
            connection = EarlyConnection(joinInfo: joinInfo, link: link)
            wakeCallers(isReady: true)
        } catch {
            drop()
        }
    }

    func take(withinMillis limit: Double) async -> EarlyConnection? {
        if connection == nil && !isOver {
            let tooSlow = earlyTimer(limit) { self.drop() }
            let isReady: Bool = await withCheckedContinuation { continuation in
                waiting.append(continuation)
            }
            tooSlow.cancel()
            guard isReady else { return nil }
        }
        guard !isOver, let connection else { return nil }
        isOver = true
        connection.link?.onEnded = nil
        guard connection.link?.isOpen == true else {
            return EarlyConnection(joinInfo: connection.joinInfo, link: nil)
        }
        return connection
    }

    func drop() {
        guard !isOver else { return }
        isOver = true
        opening?.cancel()
        connection?.link?.onEnded = nil
        connection?.link?.close()
        wakeCallers(isReady: false)
        onEnded?()
    }

    private func openedLink(_ opening: SfuOpening) async throws -> SfuLink? {
        do {
            return try await opening.open()
        } catch {
            guard error.localizedDescription == EarlyConnections.refusal else { throw error }
            return nil
        }
    }

    private func wakeCallers(isReady: Bool) {
        let callers = waiting
        waiting = []
        for caller in callers {
            caller.resume(returning: isReady)
        }
    }
}

@MainActor
private func earlyTimer(_ milliseconds: Double, _ action: @escaping @MainActor () -> Void) -> Task<Void, Never> {
    Task { @MainActor in
        try? await Task.sleep(nanoseconds: UInt64(milliseconds * 1_000_000.0))
        guard !Task.isCancelled else { return }
        action()
    }
}

@MainActor
final class EarlyConnections {
    static let answerSeconds = 4
    static let refusal = "No early connections right now"
    static let openingsAtOnce = 6
    static let openingRefillMillis = 10_000.0

    private let askToJoin: (IntendedJoin) async throws -> SfuJoinInfo
    private let makeOpening: @MainActor (SfuJoinInfo) -> SfuOpening
    private let lifetimeMillis: Double
    private let nowMillis: () -> Double
    private(set) var held: EarlyOpening? = nil
    private var expiry: Task<Void, Never>? = nil
    private var openings = EarlyConnections.openingsAtOnce
    private var refilledAtMillis: Double

    init(
        askToJoin: @escaping (IntendedJoin) async throws -> SfuJoinInfo = { try await $0.fetchInfo(prepare: true) },
        makeOpening: @escaping @MainActor (SfuJoinInfo) -> SfuOpening = { $0.opening(isEarly: true) },
        lifetimeMillis: Double = 60_000.0,
        nowMillis: @escaping () -> Double = { Date().timeIntervalSince1970 * 1000.0 }
    ) {
        self.askToJoin = askToJoin
        self.makeOpening = makeOpening
        self.lifetimeMillis = lifetimeMillis
        self.nowMillis = nowMillis
        self.refilledAtMillis = nowMillis()
    }

    func getReady(_ join: IntendedJoin) {
        guard heldOpening(for: join) == nil else { return }
        drop()
        guard mayOpen() else { return }
        let next = EarlyOpening(key: join.key, expiresAtMillis: nowMillis() + lifetimeMillis)
        next.onEnded = { if self.held === next { self.release() } }
        held = next
        expiry = earlyTimer(lifetimeMillis) { next.drop() }
        Task { @MainActor in
            await next.open(ask: { try await self.askToJoin(join) }, makeOpening: self.makeOpening)
        }
    }

    func claim(_ join: IntendedJoin) -> EarlyOpening? {
        let claimed = heldOpening(for: join)
        if claimed == nil {
            drop()
        } else {
            release()
        }
        return claimed
    }

    func drop() {
        held?.drop()
    }

    private func heldOpening(for join: IntendedJoin) -> EarlyOpening? {
        guard let held, held.key == join.key, nowMillis() < held.expiresAtMillis else { return nil }
        return held
    }

    private func release() {
        held?.onEnded = nil
        held = nil
        expiry?.cancel()
        expiry = nil
    }

    private func mayOpen() -> Bool {
        let refills = Int((nowMillis() - refilledAtMillis) / Self.openingRefillMillis)
        if refills > 0 {
            openings = min(Self.openingsAtOnce, openings + refills)
            refilledAtMillis += Double(refills) * Self.openingRefillMillis
        }
        guard openings > 0 else { return false }
        openings -= 1
        return true
    }
}
