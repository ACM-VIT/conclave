#if !SKIP
import Foundation

final class SystemReading<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private let queue: DispatchQueue
    private let read: @Sendable () -> Value
    private var stored: Value?

    init(label: String, read: @escaping @Sendable () -> Value) {
        queue = DispatchQueue(label: label, qos: .userInitiated)
        self.read = read
    }

    var latest: Value? { lock.withLock { stored } }

    var value: Value {
        if let current = lock.withLock({ stored }) { return current }
        return queue.sync {
            if let current = lock.withLock({ stored }) { return current }
            return store(read())
        }
    }

    func afterFirstRead(_ body: @escaping @Sendable () -> Void) {
        queue.async {
            if self.latest == nil { self.store(self.read()) }
            body()
        }
    }

    func reload(then completion: (@Sendable () -> Void)? = nil) {
        queue.async {
            self.store(self.read())
            completion?()
        }
    }

    @discardableResult
    private func store(_ next: Value) -> Value {
        lock.withLock { stored = next }
        return next
    }
}
#endif
