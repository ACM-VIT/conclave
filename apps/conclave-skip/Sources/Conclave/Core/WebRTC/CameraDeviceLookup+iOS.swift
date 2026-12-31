#if os(iOS) && !SKIP
import AVFoundation
import UIKit

struct CameraInventory: @unchecked Sendable {
    let devices: [AVCaptureDevice]
    let systemPreferredId: String

    static func read() -> CameraInventory {
        CameraInventory(
            devices: AVCaptureDevice.DiscoverySession(
                deviceTypes: [.builtInWideAngleCamera, .builtInDualCamera, .builtInTrueDepthCamera, .external, .continuityCamera],
                mediaType: .video,
                position: .unspecified
            ).devices,
            systemPreferredId: AVCaptureDevice.systemPreferredCamera?.uniqueID ?? ""
        )
    }
}

enum CameraDeviceLookup {
    private static let inventory: SystemReading<CameraInventory> = {
        let reading = SystemReading(label: "com.acmvit.conclave.camera-inventory") { CameraInventory.read() }
        for name in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification,
                     UIApplication.didBecomeActiveNotification] {
            _ = NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
                reading.reload { Task { @MainActor in CameraDeviceLookup.onReload?() } }
            }
        }
        return reading
    }()
    private static let authorization = SystemReading(label: "com.acmvit.conclave.camera-authorization") {
        AVCaptureDevice.authorizationStatus(for: .video)
    }

    @MainActor static var onReload: (@MainActor () -> Void)?

    static var authorizationStatus: AVAuthorizationStatus? { authorization.latest }
    static var hasCamera: Bool? { inventory.latest.map { !$0.devices.isEmpty } }
    static var isRead: Bool { inventory.latest != nil && authorization.latest != nil }

    static func afterFirstRead(_ body: @escaping @MainActor @Sendable () -> Void) {
        inventory.afterFirstRead {
            authorization.afterFirstRead { Task { @MainActor in body() } }
        }
    }

    static func waitForFirstRead() async {
        if isRead { return }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            afterFirstRead { continuation.resume() }
        }
    }

    static func prepare() {
        inventory.reload()
        authorization.reload()
    }

    static func requestAccess() async -> Bool {
        let granted = await AVCaptureDevice.requestAccess(for: .video)
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            authorization.reload { continuation.resume() }
        }
        return granted
    }

    static func candidate(_ device: AVCaptureDevice) -> CameraCandidate {
        let kind: CameraCandidateKind
        switch device.deviceType {
        case .builtInWideAngleCamera: kind = .builtInWide
        case .builtInDualCamera, .builtInTrueDepthCamera, .builtInUltraWideCamera, .builtInTelephotoCamera,
             .builtInDualWideCamera, .builtInTripleCamera:
            kind = .builtIn
        case .external: kind = .attached
        case .continuityCamera: kind = .continuity
        default: kind = .other
        }
        return CameraCandidate(id: device.uniqueID, position: candidatePosition(device.position), kind: kind)
    }

    static func candidatePosition(_ position: AVCaptureDevice.Position) -> CameraCandidatePosition {
        switch position {
        case .front: return .front
        case .back: return .back
        default: return .unspecified
        }
    }

    static func device(position: AVCaptureDevice.Position) -> AVCaptureDevice? {
        device(position: position, in: inventory.value)
    }

    static func knownDevice(position: AVCaptureDevice.Position) -> AVCaptureDevice? {
        inventory.latest.flatMap { device(position: position, in: $0) }
    }

    private static func device(position: AVCaptureDevice.Position, in current: CameraInventory) -> AVCaptureDevice? {
        let chosen = CameraDeviceSelectionPolicy.select(current.devices.map { candidate($0) }, wanted: candidatePosition(position),
                                                        systemPreferredId: current.systemPreferredId)
        guard let chosen else { return nil }
        return current.devices.first { $0.uniqueID == chosen.id }
    }

    static func canSwitch() -> Bool {
        guard let current = inventory.latest else { return false }
        return CameraDeviceSelectionPolicy.canSwitch(current.devices.map { candidate($0) }, systemPreferredId: current.systemPreferredId)
    }
}
#endif
