#if !SKIP
import Foundation

@MainActor
final class SharedAttempt {
    private var running: (generation: Int, id: UUID, task: Task<Void, Error>)?

    func run(generation: Int, _ operation: @escaping @MainActor () async throws -> Void) async throws {
        if let running, running.generation == generation {
            try await running.task.value
            return
        }
        let id = UUID()
        let task = Task { @MainActor in try await operation() }
        running = (generation, id, task)
        defer { if running?.id == id { running = nil } }
        try await task.value
    }
}
#endif
