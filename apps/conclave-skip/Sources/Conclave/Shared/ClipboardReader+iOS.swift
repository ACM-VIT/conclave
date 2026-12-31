#if os(iOS) && !SKIP
import UIKit

enum ClipboardReader {
    nonisolated static func hasImages() async -> Bool { UIPasteboard.general.hasImages }
    nonisolated static func hasText() async -> Bool { UIPasteboard.general.hasStrings }
}
#endif
