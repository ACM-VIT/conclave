#if !SKIP
import Foundation

@MainActor
final class ReceiveTransportConnectGate {
    private var connectedTransportId: String?
    private var pending: [String: Task<Void, Never>] = [:]
    private(set) var waitingCallers = 0

    var isBusy: Bool { !pending.isEmpty }

    func perform<T: Sendable>(
        transportId: String,
        firstOperation: @escaping @MainActor () async throws -> T,
        connectedOperation: @MainActor () async throws -> T
    ) async throws -> T {
        while let task = pending[transportId] {
            waitingCallers += 1
            await task.value
            waitingCallers -= 1
        }
        if connectedTransportId == transportId {
            return try await connectedOperation()
        }
        let work = Task { @MainActor in
            try await firstOperation()
        }
        pending[transportId] = Task { @MainActor [weak self] in
            let outcome = await work.result
            guard let self else { return }
            if case .success = outcome {
                self.connectedTransportId = transportId
            }
            self.pending[transportId] = nil
        }
        return try await work.value
    }

    func waitUntilIdle(transportId: String) async {
        while let task = pending[transportId] {
            await task.value
        }
    }
}
#endif
