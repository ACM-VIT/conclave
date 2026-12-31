import Foundation
#if os(iOS) && !SKIP
import AVFoundation
#endif

@MainActor
final class LocalPreviewController {
    static let shared = LocalPreviewController()

    var onChange: (() -> Void)? = nil

    var onCallCameraChange: (() -> Void)? = nil

    var onScopedPreviewChange: (() -> Void)? = nil

    private(set) var isScopedPreviewActive = false

    private(set) var scopedStartCount = 0
    private(set) var scopedStopCount = 0

    private(set) var mirrorsSelfView = true
    private var scopedReopenedLatch = false

    private(set) var machine = LocalPreviewMachine.initial
    private(set) var facing: LocalCameraFacing = .front

    private(set) var startCount = 0
    private(set) var stopCount = 0
    private(set) var handOffCount = 0

    var state: PreviewState { machine.state }
    var sessionId: Int { machine.sessionId }
    var isPublishLatched: Bool { machine.isLatched }
    var interruption: PreviewInterruption { machine.interruption }

    private(set) var callCameraInterruption: PreviewInterruption = .none
    var isCallCameraPaused: Bool { LocalCameraPublication.isPaused(callCameraInterruption) }

    #if os(iOS) && !SKIP

    var captureSession: AVCaptureSession { settingsSurface.session }
    var settingsLayer: AVCaptureVideoPreviewLayer { settingsSurface.layer }
    private let settingsSurface = PreviewSurface()
    private let sessionQueue = DispatchQueue(label: "com.acmvit.conclave.localPreview", qos: .userInitiated)
    private var captureGeneration = 0
    private var notificationTokens: [NSObjectProtocol] = []
    #endif

    init() {
        #if os(iOS) && !SKIP
        observeInterruptions()
        observeCallCaptureInterruptions()
        #endif
    }

    func start(facing requested: LocalCameraFacing) {
        let facingChanged = requested != self.facing
        self.facing = requested
        if facingChanged {
            onCallCameraChange?()
        }
        if machine.state == .live || machine.state == .starting || machine.state == .interrupted {
            if facingChanged {
                restartCapture()
            }
            return
        }
        let next = LocalPreviewPolicy.next(machine, event: .start)
        guard next != machine else { return }
        machine = next
        startCount += 1
        publish()
        beginCapture()
    }

    func stop() {
        let wasCapturing = LocalPreviewPolicy.mayCapture(machine)
        let next = LocalPreviewPolicy.next(machine, event: .stop)
        if next != machine {
            machine = next
            publish()
        }
        if wasCapturing {
            stopCount += 1
            endCapture()
        }
    }

    func flip() {
        facing = facing.next
        if LocalPreviewPolicy.mayCapture(machine) {
            restartCapture()
        }
        publish()
        onCallCameraChange?()
    }

    @discardableResult
    func adoptCallFacing(_ reported: LocalCameraFacing) -> Bool {
        guard LocalCameraPublication.publishes(current: facing, reported: reported) else { return false }
        facing = reported
        if LocalPreviewPolicy.mayCapture(machine) {
            restartCapture()
        }
        publish()
        onCallCameraChange?()
        return true
    }

    func noteCallCameraInterruption(_ reason: PreviewInterruption) {
        guard reason != callCameraInterruption else { return }
        callCameraInterruption = reason
        onCallCameraChange?()
    }

    func noteCallCameraResumed() {
        noteCallCameraInterruption(.none)
    }

    func resetCallCamera() {
        noteCallCameraInterruption(.none)
    }

    func startScopedPreview(facing requested: LocalCameraFacing) {
        if isScopedPreviewActive && LocalPreviewPolicy.mayCapture(machine) {
            if requested != self.facing {
                start(facing: requested)
            }
            return
        }
        if machine.isLatched {
            scopedReopenedLatch = true
            machine = LocalPreviewPolicy.next(machine, event: .resetLatch)
        } else {
            scopedReopenedLatch = false
        }
        isScopedPreviewActive = true
        scopedStartCount += 1
        start(facing: requested)
        publish()
    }

    func stopScopedPreview() {
        guard isScopedPreviewActive else { return }
        isScopedPreviewActive = false
        scopedStopCount += 1
        stop()
        if scopedReopenedLatch {
            scopedReopenedLatch = false
            machine = LocalPreviewPolicy.next(machine, event: .handOff)
        }
        publish()
    }

    func releaseScopedPreviewForCallCamera() {
        guard isScopedPreviewActive else { return }
        handOffToCall()
        publish()
    }

    func setMirrorPreference(_ on: Bool) {
        guard on != mirrorsSelfView else { return }
        mirrorsSelfView = on
        publish()
    }

    func handOffToCall() {
        isScopedPreviewActive = false
        scopedReopenedLatch = false
        let wasCapturing = LocalPreviewPolicy.mayCapture(machine)
        let next = LocalPreviewPolicy.next(machine, event: .handOff)
        guard next != machine || wasCapturing else { return }
        machine = next
        handOffCount += 1
        if wasCapturing {
            endCapture()
        }
        publish()
    }

    func resetLatch() {
        let next = LocalPreviewPolicy.next(machine, event: .resetLatch)
        guard next != machine else { return }
        machine = next
        publish()
    }

    private func apply(_ event: LocalPreviewEvent, interruption: PreviewInterruption = .none) {
        let next = LocalPreviewPolicy.next(machine, event: event, interruption: interruption)
        guard next != machine else { return }
        let wasCapturing = LocalPreviewPolicy.mayCapture(machine)
        machine = next
        if wasCapturing && !LocalPreviewPolicy.mayCapture(next) {
            endCapture()
        }
        publish()
    }

    private func publish() {
        onChange?()
        onScopedPreviewChange?()
    }

    private func restartCapture() {
        endCapture()
        beginCapture()
    }

    #if os(iOS) && !SKIP
    private func beginCapture() {
        captureGeneration += 1
        let generation = captureGeneration
        let session = captureSession
        let position: AVCaptureDevice.Position = facing == .front ? .front : .back
        let fallback: AVCaptureDevice.Position = facing == .front ? .back : .front
        sessionQueue.async { [weak self, settingsSurface] in
            let device = CameraDeviceLookup.device(position: position) ?? CameraDeviceLookup.device(position: fallback)
            var bound = false
            if let device, let input = try? AVCaptureDeviceInput(device: device) {
                session.beginConfiguration()
                session.sessionPreset = .medium
                for existing in session.inputs {
                    session.removeInput(existing)
                }
                if session.canAddInput(input) {
                    session.addInput(input)
                    bound = true
                }
                session.commitConfiguration()
                settingsSurface.applyMirroring()
                if bound && !session.isRunning {
                    session.startRunning()
                }
            }
            let resolvedFront = device?.position != .back
            Task { @MainActor in
                guard let self, self.captureGeneration == generation else { return }
                guard LocalPreviewPolicy.mayCapture(self.machine) else {

                    self.endCapture()
                    return
                }
                if bound {
                    let resolved = LocalCameraFacing.from(isFront: resolvedFront)
                    let facingChanged = LocalCameraPublication.publishes(current: self.facing, reported: resolved)
                    self.facing = resolved
                    self.apply(.bound)
                    if facingChanged {
                        self.onCallCameraChange?()
                    }
                } else {
                    self.apply(.failed)
                }
            }
        }
    }

    private func endCapture() {
        captureGeneration += 1
        let session = captureSession
        sessionQueue.async {
            if session.isRunning {
                session.stopRunning()
            }
        }
    }

    func showInSettings(mirrored: Bool) {
        sessionQueue.async { [settingsSurface] in
            settingsSurface.show(mirrored: mirrored)
        }
    }

    func hideFromSettings() {
        sessionQueue.async { [settingsSurface] in
            settingsSurface.hide()
        }
    }

    private func observeInterruptions() {
        observe(AVCaptureSession.wasInterruptedNotification, object: captureSession) { [weak self] notice in
            self?.apply(.interrupted, interruption: LocalPreviewController.previewInterruption(rawReason: notice.reason))
        }
        observe(AVCaptureSession.interruptionEndedNotification, object: captureSession) { [weak self] _ in
            self?.apply(.interruptionEnded)
        }
        observe(AVCaptureSession.runtimeErrorNotification, object: captureSession) { [weak self] _ in
            self?.apply(.failed)
        }
    }

    private func observeCallCaptureInterruptions() {
        let own = ObjectIdentifier(captureSession)
        observe(AVCaptureSession.wasInterruptedNotification) { [weak self] notice in
            guard let session = notice.session, session != own else { return }
            self?.noteCallCameraInterruption(LocalPreviewController.previewInterruption(rawReason: notice.reason))
        }
        observe(AVCaptureSession.interruptionEndedNotification) { [weak self] notice in
            guard let session = notice.session, session != own else { return }
            self?.noteCallCameraResumed()
        }
    }

    private func observe(
        _ name: Notification.Name,
        object: AVCaptureSession? = nil,
        receive: @escaping @MainActor @Sendable (CaptureNotice) -> Void
    ) {
        notificationTokens.append(CaptureNotice.observe(name, object: object, reasonKey: AVCaptureSessionInterruptionReasonKey, receive: receive))
    }

    nonisolated private static func previewInterruption(rawReason: Int) -> PreviewInterruption {
        guard let reason = AVCaptureSession.InterruptionReason(rawValue: rawReason) else { return .cameraError }
        switch reason {
        case .videoDeviceInUseByAnotherClient:
            return .inUseByAnotherClient
        case .videoDeviceNotAvailableWithMultipleForegroundApps:
            return .multipleForegroundApps
        case .videoDeviceNotAvailableInBackground:
            return .background
        default:
            return .cameraError
        }
    }
    #else

    private func beginCapture() {
        apply(.failed)
    }

    private func endCapture() {
    }
    #endif
}

#if os(iOS) && !SKIP
private final class PreviewSurface: @unchecked Sendable {
    let session = AVCaptureSession()
    let layer = AVCaptureVideoPreviewLayer()
    private var isMirrored = true

    func show(mirrored: Bool) {
        isMirrored = mirrored
        if layer.session !== session { layer.session = session }
        applyMirroring()
    }

    func hide() {
        if layer.session != nil { layer.session = nil }
    }

    func applyMirroring() {
        guard let connection = layer.connection, connection.isVideoMirroringSupported else { return }
        if connection.automaticallyAdjustsVideoMirroring { connection.automaticallyAdjustsVideoMirroring = false }
        if connection.isVideoMirrored != isMirrored { connection.isVideoMirrored = isMirrored }
    }
}
#endif
