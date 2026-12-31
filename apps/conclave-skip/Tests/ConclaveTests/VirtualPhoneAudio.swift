#if !SKIP
import Foundation
@testable import Conclave

final class AudioMailbox: @unchecked Sendable {
    private var waiting: [@MainActor @Sendable () -> Void] = []

    func add(_ work: @escaping @MainActor @Sendable () -> Void) { waiting.append(work) }

    @MainActor
    func runUntilQuiet(limit: Int = 2_000) -> Bool {
        var ran = 0
        while !waiting.isEmpty {
            guard ran < limit else { return false }
            waiting.removeFirst()()
            ran += 1
        }
        return true
    }
}

extension CallAudioLane {
    static func manual(_ mailbox: AudioMailbox) -> CallAudioLane {
        CallAudioLane(submit: { work in mailbox.add { work() } }, deliver: { mailbox.add($0) })
    }
}

final class VirtualPhoneAudio: CallAudioSystem, @unchecked Sendable {
    enum Device: Equatable {
        case airPods, wiredHeadset
    }

    static let speaker = CallAudioPort(id: "Speaker", kind: .speaker, name: "Speaker")
    static let receiver = CallAudioPort(id: "Built-In Receiver", kind: .receiver, name: "Receiver")
    static let microphone = CallAudioPort(id: "Built-In Microphone", kind: .builtInMic, name: "iPhone Microphone")
    static let airPodsCall = CallAudioPort(id: "00-11-tsco", kind: .bluetoothHFP, name: "AirPods")
    static let airPodsMusic = CallAudioPort(id: "00-11-tacl", kind: .bluetoothA2DP, name: "AirPods")
    static let headphones = CallAudioPort(id: "Wired Headphones", kind: .headphones, name: "Headphones")
    static let headsetMicrophone = CallAudioPort(id: "Wired Microphone", kind: .headsetMic, name: "Headset Microphone")

    var device: Device?
    var category = CallAudioCategory()
    var preferredInputId: String?
    var isOverriddenToSpeaker = false
    var systemPick: CallAudioRoute?
    var settingTheCategoryClearsTheOverride = true
    var inputChangeReason = 8
    var takesSpeakerBackAtOnce = false
    var ignoresTheOverride = false
    var listsInputs = true
    var listsHeadset = true
    var activationListsInputs = true
    var overrideError: (any Error)?
    var activationError: (any Error)?
    var onNotice: ((Int) -> Void)?

    private(set) var calls: [String] = []
    private(set) var webRTCCategory = CallAudioCategory()
    private(set) var isWebRTCAudioEnabled = false
    private(set) var notices = 0
    private(set) var callsOnMain = 0

    var route: CallAudioRoute {
        if let systemPick { return systemPick }
        if isOverriddenToSpeaker { return CallAudioRoute(outputs: [Self.speaker], inputs: [Self.microphone]) }
        let prefersOwnMicrophone = preferredInputId == Self.microphone.id
        switch device {
        case .airPods where category.isForCalls:
            return prefersOwnMicrophone
                ? CallAudioRoute(outputs: [Self.airPodsMusic], inputs: [Self.microphone])
                : CallAudioRoute(outputs: [Self.airPodsCall], inputs: [Self.airPodsCall])
        case .wiredHeadset:
            return CallAudioRoute(outputs: [Self.headphones], inputs: [prefersOwnMicrophone ? Self.microphone : Self.headsetMicrophone])
        default:
            return CallAudioRoute(outputs: [category.defaultsToSpeaker ? Self.speaker : Self.receiver], inputs: [Self.microphone])
        }
    }

    var settingCalls: [String] { calls.filter { $0 != "activate" && $0 != "deactivate" } }

    func forgetCalls() {
        calls = []
        notices = 0
    }

    func change(reason: Int, _ body: () -> Void) {
        if Thread.isMainThread { callsOnMain += 1 }
        let before = route
        body()
        guard route != before || reason == 1 || reason == 2 else { return }
        notices += 1
        onNotice?(reason)
    }

    func connect(_ next: Device) {
        change(reason: 1) {
            device = next
            isOverriddenToSpeaker = false
        }
    }

    func disconnect() {
        change(reason: 2) {
            device = nil
            isOverriddenToSpeaker = false
            systemPick = nil
            if preferredInputId != Self.microphone.id { preferredInputId = nil }
        }
    }

    func pickInControlCenter(_ route: CallAudioRoute) {
        change(reason: 4) { systemPick = route }
    }

    func takeSpeakerBack() {
        change(reason: 8) { isOverriddenToSpeaker = false }
    }

    func restartMediaServices() {
        category = CallAudioCategory()
        preferredInputId = nil
        isOverriddenToSpeaker = false
        systemPick = nil
        isWebRTCAudioEnabled = false
        listsInputs = false
    }

    func read() -> CallAudioReading {
        if Thread.isMainThread { callsOnMain += 1 }
        var inputs = [Self.microphone]
        if device == .airPods, category.isForCalls, listsHeadset { inputs.append(Self.airPodsCall) }
        if device == .wiredHeadset { inputs.append(Self.headsetMicrophone) }
        return CallAudioReading(category: category, route: route, availableInputs: listsInputs ? inputs : [], preferredInputId: preferredInputId)
    }

    func setCategory(_ next: CallAudioCategory) {
        calls.append("setCategory")
        change(reason: 3) {
            if next != category || settingTheCategoryClearsTheOverride { isOverriddenToSpeaker = false }
            category = next
        }
    }

    func setPreferredInput(id: String) {
        calls.append("setPreferredInput")
        change(reason: inputChangeReason) {
            preferredInputId = id
            systemPick = nil
        }
    }

    func setOutputOverride(_ value: CallAudioOverride) throws {
        calls.append("override")
        if let overrideError { throw overrideError }
        if ignoresTheOverride { return }
        change(reason: 4) {
            isOverriddenToSpeaker = value == .speaker
            systemPick = nil
        }
        if takesSpeakerBackAtOnce { takeSpeakerBack() }
    }

    func startWebRTCAudio() {
        guard category != webRTCCategory else { return }
        setCategory(webRTCCategory)
    }

    func activate() throws {
        calls.append("activate")
        if let activationError { throw activationError }
        if activationListsInputs { listsInputs = true }
        listsHeadset = true
    }
    func deactivate() { calls.append("deactivate") }
    func matchWebRTC(to category: CallAudioCategory) { webRTCCategory = category }
    func setWebRTCAudioEnabled(_ enabled: Bool) { isWebRTCAudioEnabled = enabled }
    func notifyWebRTC(activated: Bool) {}
}
#endif
