#if !SKIP
@MainActor
func settle(floor: Duration = .seconds(5), turns: Int = 2_000, ceiling: Duration = .seconds(60),
            now: () -> ContinuousClock.Instant = { ContinuousClock.now }, _ condition: () -> Bool) async -> Bool {
    let start = now()
    var taken = 0
    while !condition() {
        let waited = start.duration(to: now())
        if Task.isCancelled || waited >= ceiling || (taken >= turns && waited >= floor) { return false }
        taken += 1
        await Task.yield()
    }
    return true
}
#endif
