#if !SKIP
@MainActor
final class LatestReading<Value: Sendable> {
    private let empty: Value
    private(set) var value: Value
    private var isReading = false
    private var clearCount = 0

    init(empty: Value) {
        self.empty = empty
        value = empty
    }

    func refresh(_ read: @escaping @MainActor () async -> Value) {
        guard !isReading else { return }
        isReading = true
        let clearsBefore = clearCount
        Task {
            let next = await read()
            guard clearCount == clearsBefore else { return }
            isReading = false
            value = next
        }
    }

    func clear() {
        clearCount += 1
        isReading = false
        value = empty
    }
}
#endif
