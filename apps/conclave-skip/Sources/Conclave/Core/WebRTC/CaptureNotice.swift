#if !SKIP
import Foundation

struct CaptureNotice: Sendable {
    let session: ObjectIdentifier?
    let reason: Int

    static func observe(
        _ name: Notification.Name,
        object: AnyObject? = nil,
        reasonKey: String,
        receive: @escaping @MainActor @Sendable (CaptureNotice) -> Void
    ) -> any NSObjectProtocol {
        NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { note in
            let notice = CaptureNotice(
                session: (note.object as AnyObject?).map { ObjectIdentifier($0) },
                reason: (note.userInfo?[reasonKey] as? NSNumber)?.intValue ?? -1
            )
            Task { @MainActor in receive(notice) }
        }
    }
}
#endif
