#if !SKIP
import Foundation
import Testing
@testable import Conclave

struct SystemReadingTests {
    private final class SlowSystem: @unchecked Sendable {
        private let lock = NSLock()
        private var reads = 0
        private var answer = 0
        private var gate: DispatchSemaphore?
        let started = DispatchSemaphore(value: 0)

        var readCount: Int { lock.withLock { reads } }

        func answer(_ next: Int, heldBy gate: DispatchSemaphore? = nil) {
            lock.withLock {
                answer = next
                self.gate = gate
            }
        }

        func read() -> Int {
            let (value, gate) = lock.withLock {
                reads += 1
                return (answer, self.gate)
            }
            if let gate {
                started.signal()
                gate.wait()
            }
            return value
        }
    }

    private func reloaded(_ reading: SystemReading<Int>) async {
        await withCheckedContinuation { continuation in
            reading.reload { continuation.resume() }
        }
    }

    @Test func aBusyScreenAsksTheSystemOnce() {
        let system = SlowSystem()
        system.answer(1)
        let reading = SystemReading(label: "test.reading") { system.read() }

        for _ in 0..<500 { #expect(reading.value == 1) }

        #expect(system.readCount == 1)
    }

    @Test func aReloadReplacesTheAnswer() async {
        let system = SlowSystem()
        system.answer(1)
        let reading = SystemReading(label: "test.reading") { system.read() }
        #expect(reading.value == 1)

        system.answer(2)
        #expect(reading.value == 1)
        await reloaded(reading)

        #expect(reading.value == 2)
        #expect(system.readCount == 2)
    }

    @Test func aSlowReloadNeverHoldsTheCaller() async {
        let system = SlowSystem()
        system.answer(1)
        let reading = SystemReading(label: "test.reading") { system.read() }
        #expect(reading.value == 1)

        let hold = DispatchSemaphore(value: 0)
        system.answer(2, heldBy: hold)
        let finished = Task { await reloaded(reading) }
        await withCheckedContinuation { continuation in
            DispatchQueue.global().async {
                system.started.wait()
                continuation.resume()
            }
        }

        #expect(reading.value == 1)
        hold.signal()
        await finished.value
        #expect(reading.value == 2)
    }
}
#endif
