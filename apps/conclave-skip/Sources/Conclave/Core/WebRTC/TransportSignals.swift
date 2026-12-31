#if !SKIP
import Foundation

final class TransportSignals: @unchecked Sendable {
    private let lock = NSLock()
    private var reservedIds: [String: [String: String]] = [:]
    private var connects: [String: Task<Bool, Never>] = [:]
    private var produces: [String: Task<String, any Error>] = [:]

    func reserve(_ ids: ReservedProducerIds?, transportId: String) {
        guard let ids else { return }
        lock.withLock { reservedIds[transportId] = ["audio": ids.audio, "video": ids.video] }
    }

    func takeReservedId(transportId: String, kind: String) -> String? {
        lock.withLock { reservedIds[transportId]?.removeValue(forKey: kind) }
    }

    func connecting(_ answer: Task<Bool, Never>, transportId: String) {
        lock.withLock { connects[transportId] = answer }
    }

    func isConnectRefused(transportId: String) async -> Bool {
        guard let answer = lock.withLock({ connects[transportId] }) else { return false }
        return await !answer.value
    }

    func producing(_ answer: Task<String, any Error>, producerId: String) {
        lock.withLock { produces[producerId] = answer }
    }

    func confirmProduce(producerId: String) async throws {
        guard let answer = lock.withLock({ produces.removeValue(forKey: producerId) }) else { return }
        _ = try await answer.value
    }

    func forget() {
        lock.withLock {
            reservedIds.removeAll()
            connects.removeAll()
            produces.removeAll()
        }
    }
}
#endif
