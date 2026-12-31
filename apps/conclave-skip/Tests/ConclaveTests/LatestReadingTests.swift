#if !SKIP
import Testing
@testable import Conclave

@MainActor
struct LatestReadingTests {
    @MainActor
    private final class SlowSource {
        private(set) var waiting: [CheckedContinuation<Int, Never>] = []

        func read() async -> Int {
            await withCheckedContinuation { waiting.append($0) }
        }

        func started(_ count: Int) async {
            for _ in 0..<1_000 where waiting.count < count { await Task.yield() }
        }
    }

    private func settle() async {
        for _ in 0..<100 { await Task.yield() }
    }

    @Test func theCallerGetsTheLastFinishedReadingAndReadingsNeverPileUp() async {
        let source = SlowSource()
        let levels = LatestReading(empty: 0)

        for _ in 0..<20 { levels.refresh { await source.read() } }
        await source.started(1)
        await settle()
        #expect(source.waiting.count == 1)
        #expect(levels.value == 0)

        source.waiting[0].resume(returning: 7)
        await settle()
        #expect(levels.value == 7)

        levels.refresh { await source.read() }
        await source.started(2)
        #expect(levels.value == 7)
        source.waiting[1].resume(returning: 8)
        await settle()
        #expect(levels.value == 8)
    }

    @Test func aReadingFromTheLastCallIsDroppedAndDoesNotHoldUpTheNext() async {
        let source = SlowSource()
        let levels = LatestReading(empty: 0)
        levels.refresh { await source.read() }
        await source.started(1)

        levels.clear()
        levels.refresh { await source.read() }
        await source.started(2)
        #expect(source.waiting.count == 2)

        source.waiting[1].resume(returning: 2)
        await settle()
        #expect(levels.value == 2)
        source.waiting[0].resume(returning: 1)
        await settle()
        #expect(levels.value == 2)

        levels.clear()
        #expect(levels.value == 0)
    }
}
#endif
