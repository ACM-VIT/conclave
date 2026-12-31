#if !SKIP
import Foundation

protocol CallAudioSystem: Sendable {
    func read() -> CallAudioReading
    func setCategory(_ category: CallAudioCategory) throws
    func setPreferredInput(id: String) throws
    func setOutputOverride(_ value: CallAudioOverride) throws
    func activate() throws
    func deactivate()
    func matchWebRTC(to category: CallAudioCategory)
    func setWebRTCAudioEnabled(_ enabled: Bool)
    func notifyWebRTC(activated: Bool)
}

enum CallAudioCause: Equatable, Sendable {
    case routine
    case outside
}

struct CallAudioOutcome: Sendable {
    var reading: CallAudioReading
    var choices: CallAudioChoices
    var enforcedChoices = false
    var settingsSent = 0
    var activations = 0
    var error: (any Error)?
}

final class CallAudioWorker: @unchecked Sendable {
    private struct Settled {
        let choices: CallAudioChoices
        let category: CallAudioCategory
    }

    private let system: any CallAudioSystem
    private var outputOverride: CallAudioOverride?
    private var webRTCCategory: CallAudioCategory?
    private var settled: Settled?

    init(system: any CallAudioSystem) {
        self.system = system
    }

    func read() -> CallAudioReading { system.read() }

    func run(_ steps: [AudioSessionStep], choices: CallAudioChoices, cause: CallAudioCause) -> CallAudioOutcome {
        let before = system.read()
        var outcome = CallAudioOutcome(reading: before, choices: choices)
        if cause == .outside {
            settled = nil
            if outputOverride == .cleared { outputOverride = nil }
        }
        let isSettled = settled?.choices == CallAudioPlanner.present(choices, in: before) && settled?.category == before.category
        let configures = !isSettled && (steps.contains(.setCategory) || steps.contains(.applyRoute))
        do {
            for step in steps {
                switch step {
                case .setCategory:
                    if configures { try applyCategory(&outcome) }
                case .applyRoute:
                    if configures { try applyRoute(&outcome) }
                case .setActive:
                    try system.activate()
                    outcome.activations += 1
                    if configures { outcome.reading = system.read() }
                case .setInactive:
                    system.deactivate()
                case .enableWebRTCAudio:
                    system.setWebRTCAudioEnabled(true)
                case .disableWebRTCAudio:
                    system.setWebRTCAudioEnabled(false)
                case .notifyWebRTCActivated:
                    system.notifyWebRTC(activated: true)
                case .notifyWebRTCDeactivated:
                    system.notifyWebRTC(activated: false)
                }
            }
        } catch {
            outcome.error = error
        }
        if configures {
            outcome.reading = system.read()
            outcome.enforcedChoices = true
            if outcome.error == nil, steps.contains(.applyRoute), outcome.reading.listsDevices {
                settled = Settled(choices: outcome.choices, category: outcome.reading.category)
            }
        }
        return outcome
    }

    private func applyCategory(_ outcome: inout CallAudioOutcome) throws {
        for _ in 0..<2 {
            let present = CallAudioPlanner.present(outcome.choices, in: outcome.reading)
            let wanted = CallAudioPlanner.category(for: present, in: outcome.reading)
            if webRTCCategory != wanted {
                system.matchWebRTC(to: wanted)
                webRTCCategory = wanted
            }
            guard outcome.reading.category != wanted else { return }
            try system.setCategory(wanted)
            outcome.settingsSent += 1
            outcome.reading = system.read()
        }
    }

    private func applyRoute(_ outcome: inout CallAudioOutcome) throws {
        outcome.choices = CallAudioPlanner.present(outcome.choices, in: outcome.reading)
        try applyCategory(&outcome)
        if let input = CallAudioPlanner.inputToPrefer(for: outcome.choices, in: outcome.reading) {
            try system.setPreferredInput(id: input.id)
            outcome.settingsSent += 1
            outcome.reading = system.read()
        }
        if let next = CallAudioPlanner.overrideToSend(for: outcome.choices, in: outcome.reading, current: outputOverride) {
            try system.setOutputOverride(next)
            outputOverride = next
            outcome.settingsSent += 1
        }
    }
}

struct CallAudioLane: Sendable {
    let submit: @Sendable (@escaping @Sendable () -> Void) -> Void
    let deliver: @Sendable (@escaping @MainActor @Sendable () -> Void) -> Void

    static func serial() -> CallAudioLane {
        let queue = DispatchQueue(label: "com.acmvit.conclave.callAudio", qos: .userInitiated)
        return CallAudioLane(
            submit: { work in queue.async(execute: work) },
            deliver: { work in DispatchQueue.main.async { MainActor.assumeIsolated(work) } }
        )
    }
}
#endif
