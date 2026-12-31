import Foundation

enum LocalCameraFacing: String, Equatable {
    case front
    case back

    static func resolvedPreviewFacing(rawValue: String) -> LocalCameraFacing {
        rawValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "back" ? .back : .front
    }

    static func from(isFront: Bool) -> LocalCameraFacing {
        isFront ? .front : .back
    }

    var isFront: Bool {
        self == .front
    }

    var shouldMirrorLocalVideo: Bool {
        self == .front
    }

    var label: String {
        switch self {
        case .front:
            return "Front camera"
        case .back:
            return "Rear camera"
        }
    }

    var next: LocalCameraFacing {
        switch self {
        case .front:
            return .back
        case .back:
            return .front
        }
    }
}

enum LocalCameraPublication {

    static func publishes(current: LocalCameraFacing, reported: LocalCameraFacing) -> Bool {
        current != reported
    }

    static func isPaused(_ interruption: PreviewInterruption) -> Bool {
        interruption != PreviewInterruption.none
    }

    static func showsPaused(interruption: PreviewInterruption, isCameraOff: Bool) -> Bool {
        !isCameraOff && isPaused(interruption)
    }
}

struct LocalCameraPauseEnd: Equatable {
    let wasShown: Bool
    let lastedMillis: Double
}

struct LocalCameraPause: Equatable {
    static let quietMillis = 1_000.0

    private(set) var sinceMillis = -1.0
    private(set) var isShown = false

    var isInterrupted: Bool { sinceMillis >= 0.0 }

    mutating func interrupted(nowMillis: Double) -> Bool {
        if isInterrupted { return false }
        sinceMillis = nowMillis
        return true
    }

    mutating func shown(nowMillis: Double) -> Bool {
        if !isInterrupted || isShown || nowMillis - sinceMillis < LocalCameraPause.quietMillis { return false }
        isShown = true
        return true
    }

    mutating func resumed(nowMillis: Double) -> LocalCameraPauseEnd? {
        if !isInterrupted { return nil }
        let end = LocalCameraPauseEnd(wasShown: isShown, lastedMillis: max(0.0, nowMillis - sinceMillis))
        sinceMillis = -1.0
        isShown = false
        return end
    }

    static func lengthLabel(_ millis: Double) -> String {
        if millis < quietMillis { return "under1s" }
        if millis < 5_000.0 { return "under5s" }
        if millis < 30_000.0 { return "under30s" }
        return "over30s"
    }
}

enum CameraBackgroundAccess {

    static func code(isSupported: Bool, isEnabled: Bool) -> String {
        if isEnabled { return "capture.multitasking.on" }
        return isSupported ? "capture.multitasking.refused" : "capture.multitasking.unsupported"
    }
}
