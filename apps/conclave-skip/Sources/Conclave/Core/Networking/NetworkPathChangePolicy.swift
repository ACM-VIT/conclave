import Foundation

struct NetworkPathChangeTracker {
    private var hasSnapshot = false
    private var pathId: String?
    private var carrier = ""

    mutating func record(usablePathId: String?, vpnCarrier: String = "") -> Bool {
        let isOtherPath = usablePathId != pathId
        let isOtherCarrier = !vpnCarrier.isEmpty && !carrier.isEmpty && vpnCarrier != carrier
        let shouldRecover = hasSnapshot && usablePathId != nil && (isOtherPath || isOtherCarrier)
        hasSnapshot = true
        pathId = usablePathId
        if isOtherPath || !vpnCarrier.isEmpty { carrier = vpnCarrier }
        return shouldRecover
    }
}
