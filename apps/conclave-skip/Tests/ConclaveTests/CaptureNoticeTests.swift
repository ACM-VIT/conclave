#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct CaptureNoticeTests {
    @Test func aCaptureNoticeNeverMakesItsSenderWaitForTheMainThread() async {
        let name = Notification.Name("capture-notice-\(UUID().uuidString)")
        let session = NSObject()
        let (notices, sink) = AsyncStream.makeStream(of: CaptureNotice.self)
        let token = CaptureNotice.observe(name, object: session, reasonKey: "reason") { sink.yield($0) }
        defer { NotificationCenter.default.removeObserver(token) }

        #expect(senderReturnsWhileMainIsBusy(name, session))
        var iterator = notices.makeAsyncIterator()
        let received = await iterator.next()
        #expect(received?.session == ObjectIdentifier(session))
        #expect(received?.reason == 4)
    }

    private func senderReturnsWhileMainIsBusy(_ name: Notification.Name, _ session: NSObject) -> Bool {
        let posted = DispatchSemaphore(value: 0)
        nonisolated(unsafe) let sender = session
        Thread.detachNewThread {
            NotificationCenter.default.post(name: name, object: sender, userInfo: ["reason": NSNumber(value: 4)])
            posted.signal()
        }
        return posted.wait(timeout: .now() + 5) == .success
    }
}
#endif
