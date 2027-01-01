// SKIP SYMBOLFILE
#if SKIP
import Foundation

@MainActor
final class SfuLink {
    let route: SfuRoute
    let token: String
    var isOpen: Bool { fatalError() }
    var onEnded: (() -> Void)?

    init(route: SfuRoute, token: String, isEarly: Bool) throws { fatalError() }

    func opened() async throws { fatalError() }
    func close() { fatalError() }
}
#endif
