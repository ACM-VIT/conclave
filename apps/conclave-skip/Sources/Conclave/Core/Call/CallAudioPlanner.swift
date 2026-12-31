#if !SKIP
import Foundation

enum CallAudioPortKind: Equatable, Sendable {
    case speaker, receiver, builtInMic
    case bluetoothHFP, bluetoothA2DP, bluetoothLE
    case headphones, headsetMic, usb, car, other

    var routeKind: AudioRouteKind {
        switch self {
        case .speaker: return .speaker
        case .receiver: return .receiver
        case .bluetoothHFP, .bluetoothA2DP: return .bluetooth
        case .bluetoothLE: return .hearingAid
        case .headphones, .headsetMic: return .wired
        case .usb: return .usb
        case .builtInMic, .car, .other: return .unknown
        }
    }

    var isExternalOutput: Bool {
        switch self {
        case .bluetoothHFP, .bluetoothA2DP, .headphones, .usb, .car: return true
        default: return false
        }
    }

    var isExternalCallInput: Bool {
        CallAudioPlanner.externalCallInputs.contains(self)
    }
}

struct CallAudioPort: Equatable, Sendable {
    let id: String
    let kind: CallAudioPortKind
    let name: String
}

struct CallAudioRoute: Equatable, Sendable {
    var outputs: [CallAudioPort] = []
    var inputs: [CallAudioPort] = []

    var portIds: [String] { outputs.map(\.id) + ["|"] + inputs.map(\.id) }

    var isOnSpeaker: Bool { outputs.contains { $0.kind == .speaker } }

    var hasExternalOutput: Bool { outputs.contains { $0.kind.isExternalOutput } }
}

struct CallAudioCategory: Equatable, Sendable {
    var isForCalls = false
    var defaultsToSpeaker = false
}

struct CallAudioReading: Equatable, Sendable {
    var category = CallAudioCategory()
    var route = CallAudioRoute()
    var availableInputs: [CallAudioPort] = []
    var preferredInputId: String?

    var listsDevices: Bool { category.isForCalls && !availableInputs.isEmpty }
}

struct CallAudioChoices: Equatable, Sendable {
    var outputId: String?
    var inputId: String?
}

struct CallAudioBuiltInNames: Equatable, Sendable {
    let speaker: String
    let receiver: String?
}

enum CallAudioOverride: Equatable, Sendable {
    case speaker, cleared
}

enum CallAudioPlanner {
    static let speakerId = "speaker"
    static let receiverId = "receiver"
    static let externalCallInputs: [CallAudioPortKind] = [.bluetoothHFP, .headsetMic, .usb, .car]

    static func present(_ choices: CallAudioChoices, in reading: CallAudioReading) -> CallAudioChoices {
        guard reading.listsDevices else { return choices }
        var next = choices
        if let inputId = choices.inputId, !reading.availableInputs.contains(where: { $0.id == inputId }) {
            next.inputId = nil
        }
        if let outputId = choices.outputId, !availableOutputs(in: reading).contains(where: { $0.id == outputId }) {
            next.outputId = nil
        }
        return next
    }

    static func category(for choices: CallAudioChoices, in reading: CallAudioReading) -> CallAudioCategory {
        CallAudioCategory(
            isForCalls: true,
            defaultsToSpeaker: CallAudioRoutePolicy.shouldDefaultToSpeaker(
                selectedOutputId: choices.outputId,
                hasExternalOutputRoute: reading.route.hasExternalOutput
                    || reading.availableInputs.contains { $0.kind.isExternalCallInput }
            )
        )
    }

    static func preferredInput(for choices: CallAudioChoices, in reading: CallAudioReading) -> CallAudioPort? {
        let inputs = reading.availableInputs
        if let inputId = choices.inputId, let chosen = inputs.first(where: { $0.id == inputId }) {
            return chosen
        }
        let builtIn = inputs.first { $0.kind == .builtInMic }
        if let outputId = choices.outputId {
            return ownInput(ofOutput: outputId, in: reading) ?? builtIn ?? inputs.first
        }
        for kind in externalCallInputs {
            if let input = inputs.first(where: { $0.kind == kind }) { return input }
        }
        return builtIn
    }

    static func inputToPrefer(for choices: CallAudioChoices, in reading: CallAudioReading) -> CallAudioPort? {
        guard let wanted = preferredInput(for: choices, in: reading), wanted.id != reading.preferredInputId else { return nil }
        let alreadyInUse = reading.preferredInputId == nil && reading.route.inputs.first?.id == wanted.id
        return choices.inputId == nil && alreadyInUse ? nil : wanted
    }

    static func overrideToSend(
        for choices: CallAudioChoices,
        in reading: CallAudioReading,
        current: CallAudioOverride?
    ) -> CallAudioOverride? {
        if choices.outputId == speakerId {
            return reading.route.isOnSpeaker ? nil : .speaker
        }
        if current == .speaker { return .cleared }
        let isHeldOnSpeaker = reading.route.isOnSpeaker && !category(for: choices, in: reading).defaultsToSpeaker
        return isHeldOnSpeaker && current == nil ? .cleared : nil
    }

    static func ownInput(ofOutput outputId: String, in reading: CallAudioReading) -> CallAudioPort? {
        if let sameId = reading.availableInputs.first(where: { $0.id == outputId }) { return sameId }
        guard let output = reading.route.outputs.first(where: { $0.id == outputId }) else { return nil }
        return reading.availableInputs.first { $0.kind == .bluetoothHFP && $0.name == output.name }
    }

    static func availableOutputs(in reading: CallAudioReading) -> [AudioDevice] {
        var devices = [AudioDevice(id: speakerId, label: "Speaker"), AudioDevice(id: receiverId, label: "Earpiece")]
        let external = reading.availableInputs.filter { $0.kind.isExternalCallInput }
            + reading.route.outputs.filter { $0.kind.isExternalOutput }
        for port in external where !devices.contains(where: { $0.id == port.id }) {
            devices.append(AudioDevice(id: port.id, label: port.name))
        }
        return devices
    }

    static func outputId(of route: CallAudioRoute) -> String {
        guard let output = route.outputs.first else { return "" }
        switch output.kind {
        case .speaker: return speakerId
        case .receiver: return receiverId
        default: return output.id
        }
    }

    static func optionId(of route: CallAudioRoute, in options: [AudioRouteOption]) -> String {
        let id = outputId(of: route)
        guard !id.isEmpty, !options.contains(where: { $0.id == id }), let output = route.outputs.first else { return id }
        return options.first { $0.kind == output.kind.routeKind && $0.name == output.name }?.id ?? id
    }

    static func platformState(of reading: CallAudioReading, names: CallAudioBuiltInNames) -> AudioRoutePlatformState {
        var options: [AudioRouteOption] = []
        if let receiver = names.receiver {
            options.append(AudioRouteOption(id: receiverId, kind: .receiver, name: receiver, isConnecting: false))
        }
        options.append(AudioRouteOption(id: speakerId, kind: .speaker, name: names.speaker, isConnecting: false))
        for port in reading.route.outputs + reading.availableInputs {
            let kind = port.kind.routeKind
            if kind == .speaker || kind == .receiver || port.kind == .builtInMic { continue }
            if kind == .unknown && !reading.route.outputs.contains(where: { $0.id == port.id }) { continue }
            let isListed = options.contains {
                $0.id == port.id || ($0.kind == kind && ($0.name == port.name || kind == .wired || kind == .usb))
            }
            if isListed { continue }
            options.append(AudioRouteOption(id: port.id, kind: kind, name: port.name, isConnecting: false))
        }
        let currentId = optionId(of: reading.route, in: options)
        let externalInUse = options.first { $0.id == currentId && $0.kind.isExternal }
        let inputs = reading.availableInputs.map { port in
            AudioRouteOption(id: port.id, kind: port.kind == .builtInMic ? .receiver : port.kind.routeKind,
                             name: port.name, isConnecting: false)
        }
        return AudioRoutePlatformState(
            options: options,
            currentId: currentId,
            defaultId: externalInUse?.id ?? options.first { $0.kind.isExternal }?.id ?? speakerId,
            inputs: inputs,
            currentInputId: reading.route.inputs.first?.id ?? "",
            canToggleSpeaker: names.receiver != nil,
            canChooseInput: inputs.count > 1,
            canShowMicModes: true,
            bluetoothAccess: .notNeeded
        )
    }
}
#endif
