#if os(iOS) && !SKIP
import AVFoundation
import Foundation
import UIKit
#if canImport(WebRTC)
import WebRTC
#endif

extension CallAudioSession {
    static let shared: CallAudioSession = {
        CallAudioNotices.shared.start()
        return CallAudioSession(
            system: DeviceCallAudio(),
            owner: AudioRouteOwner.shared,
            lane: .serial(),
            names: CallAudioBuiltInNames(
                speaker: ConclaveStrings.text("Speaker"),
                receiver: UIDevice.current.userInterfaceIdiom == .phone ? ConclaveStrings.text("iPhone") : nil
            )
        )
    }()
}

private final class CallAudioNotices: NSObject, Sendable {
    static let shared = CallAudioNotices()

    func start() {
        for name in [
            AVAudioSession.interruptionNotification,
            AVAudioSession.routeChangeNotification,
            AVAudioSession.mediaServicesWereResetNotification
        ] {
            NotificationCenter.default.addObserver(self, selector: #selector(receive(_:)), name: name, object: nil)
        }
    }

    @objc private func receive(_ note: Notification) {
        func value(_ key: String) -> UInt? { note.userInfo?[key] as? UInt }
        switch note.name {
        case AVAudioSession.routeChangeNotification:
            let reason = Int(value(AVAudioSessionRouteChangeReasonKey) ?? 0)
            Task { @MainActor in CallAudioSession.shared.routeChanged(rawReason: reason) }
        case AVAudioSession.interruptionNotification:
            guard let type = value(AVAudioSessionInterruptionTypeKey).flatMap(AVAudioSession.InterruptionType.init(rawValue:)) else { return }
            let reason = Int(value(AVAudioSessionInterruptionReasonKey) ?? 0)
            Task { @MainActor in
                if type == .began {
                    CallAudioSession.shared.interruptionBegan(reasonValue: reason)
                } else {
                    CallAudioSession.shared.interruptionEnded()
                }
            }
        default:
            Task { @MainActor in CallAudioSession.shared.mediaServicesWereReset() }
        }
    }
}

struct DeviceCallAudio: CallAudioSystem {
    private var session: AVAudioSession { AVAudioSession.sharedInstance() }

    init() {
        #if canImport(WebRTC)
        guard AudioActivationPolicy.usesManualWebRTCAudio else { return }
        let rtc = RTCAudioSession.sharedInstance()
        rtc.useManualAudio = true
        rtc.isAudioEnabled = false
        #endif
    }

    func read() -> CallAudioReading {
        let session = session
        let options = session.categoryOptions
        let route = session.currentRoute
        return CallAudioReading(
            category: CallAudioCategory(
                isForCalls: session.category == .playAndRecord && session.mode == .voiceChat
                    && options.contains([.allowBluetoothHFP, .allowBluetoothA2DP]),
                defaultsToSpeaker: options.contains(.defaultToSpeaker)
            ),
            route: CallAudioRoute(outputs: route.outputs.map(Self.port), inputs: route.inputs.map(Self.port)),
            availableInputs: (session.availableInputs ?? []).map(Self.port),
            preferredInputId: session.preferredInput?.uid
        )
    }

    func setCategory(_ category: CallAudioCategory) throws {
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: Self.options(category))
        try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
    }

    func setPreferredInput(id: String) throws {
        guard let input = (session.availableInputs ?? []).first(where: { $0.uid == id }) else { return }
        try session.setPreferredInput(input)
    }

    func setOutputOverride(_ value: CallAudioOverride) throws {
        try session.overrideOutputAudioPort(value == .speaker ? .speaker : .none)
    }

    func activate() throws {
        try session.setActive(true)
    }

    func deactivate() {
        do {
            try session.setActive(false, options: [.notifyOthersOnDeactivation])
        } catch {
            debugLog("[CallAudio] deactivate failed: \(error.localizedDescription)")
        }
    }

    func matchWebRTC(to category: CallAudioCategory) {
        #if canImport(WebRTC)
        let configuration = RTCAudioSessionConfiguration.webRTC()
        configuration.category = AVAudioSession.Category.playAndRecord.rawValue
        configuration.mode = AVAudioSession.Mode.voiceChat.rawValue
        configuration.categoryOptions = Self.options(category)
        RTCAudioSessionConfiguration.setWebRTC(configuration)
        #endif
    }

    func setWebRTCAudioEnabled(_ enabled: Bool) {
        #if canImport(WebRTC)
        guard AudioActivationPolicy.usesManualWebRTCAudio else { return }
        RTCAudioSession.sharedInstance().isAudioEnabled = enabled
        #endif
    }

    func notifyWebRTC(activated: Bool) {
        #if canImport(WebRTC)
        guard AudioActivationPolicy.usesManualWebRTCAudio else { return }
        if activated {
            RTCAudioSession.sharedInstance().audioSessionDidActivate(session)
        } else {
            RTCAudioSession.sharedInstance().audioSessionDidDeactivate(session)
        }
        #endif
    }

    private static func options(_ category: CallAudioCategory) -> AVAudioSession.CategoryOptions {
        category.defaultsToSpeaker
            ? [.allowBluetoothHFP, .allowBluetoothA2DP, .defaultToSpeaker]
            : [.allowBluetoothHFP, .allowBluetoothA2DP]
    }

    private static func port(_ port: AVAudioSessionPortDescription) -> CallAudioPort {
        CallAudioPort(id: port.uid, kind: kind(port.portType), name: port.portName)
    }

    private static func kind(_ type: AVAudioSession.Port) -> CallAudioPortKind {
        switch type {
        case .builtInSpeaker: return .speaker
        case .builtInReceiver: return .receiver
        case .builtInMic: return .builtInMic
        case .bluetoothHFP: return .bluetoothHFP
        case .bluetoothA2DP: return .bluetoothA2DP
        case .bluetoothLE: return .bluetoothLE
        case .headphones: return .headphones
        case .headsetMic: return .headsetMic
        case .usbAudio: return .usb
        case .carAudio: return .car
        default: return .other
        }
    }
}
#endif
