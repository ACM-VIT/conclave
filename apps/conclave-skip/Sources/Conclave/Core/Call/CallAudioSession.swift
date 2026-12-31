#if !SKIP
import Foundation
import os

@MainActor
final class CallAudioSession {
    private let worker: CallAudioWorker
    let lane: CallAudioLane
    private let owner: AudioRouteOwner
    private let names: CallAudioBuiltInNames
    private let wait: @Sendable (UInt64) async -> Void
    private let latestChoices = OSAllocatedUnfairLock(initialState: CallAudioChoices())
    private var choicesRevision = 0
    private var outputRevision = 0
    private var callGeneration = 0
    private var captureRoute: CallAudioRoute?
    private var lastReapply: (routeId: String, atMillis: Double)?

    private var isCallActive = false
    private var routeReassertionHandler: (() -> Void)?
    private var activationWanted = false
    private var servicesResetTask: Task<Void, Never>?
    private var activationRetryTask: Task<Void, Never>?

    private(set) var reading = CallAudioReading()
    private(set) var surface: CallSystemSurfaceKind = .none
    private(set) var surfaceStatus: CallSurfaceStatus = .inactive
    private(set) var isCallKitSessionActive = false
    private(set) var selfActivationCount = 0
    private(set) var settingsSentCount = 0

    static let refusedReapplyWindowMillis: Double = 3_000

    init(
        system: any CallAudioSystem,
        owner: AudioRouteOwner,
        lane: CallAudioLane,
        names: CallAudioBuiltInNames,
        wait: @escaping @Sendable (UInt64) async -> Void = { try? await Task.sleep(nanoseconds: $0) }
    ) {
        self.worker = CallAudioWorker(system: system)
        self.owner = owner
        self.lane = lane
        self.names = names
        self.wait = wait
    }

    var choices: CallAudioChoices { latestChoices.withLock { $0 } }

    var platformState: AudioRoutePlatformState { CallAudioPlanner.platformState(of: reading, names: names) }

    func attachRouteChoices() {
        setOutputChoice(CallAudioChoices())
        owner.backend = AudioRouteBackend(
            applyOutput: { [weak self] id in self?.applyOutput(id) ?? false },
            adoptOutput: { [weak self] id in self?.adoptOutput(id) },
            applyInput: { [weak self] id in self?.applyInput(id) ?? false },
            requestBluetoothAccess: {},
            refresh: { [weak self] in self?.publish() }
        )
        perform([], .routine, label: "attach")
    }

    func begin() {
        if !isCallActive {
            isCallActive = true
            callGeneration += 1
            captureRoute = nil
        }
        perform(steps(.callBegin), .outside, label: "begin", inSameCall: { [weak self] _ in
            self?.owner.callAudioDidStart()
        })
    }

    func end() {
        isCallActive = false
        callGeneration += 1
        activationWanted = false
        servicesResetTask?.cancel()
        servicesResetTask = nil
        activationRetryTask?.cancel()
        activationRetryTask = nil
        routeReassertionHandler = nil
        captureRoute = nil
        lastReapply = nil
        perform(AudioActivationPolicy.endSteps(), .routine, label: "end")
        owner.callAudioDidEnd()
    }

    func deactivate() {
        perform([.setInactive], .routine, label: "deactivate")
    }

    func setRouteReassertionHandler(_ handler: (() -> Void)?) {
        routeReassertionHandler = handler
    }

    func configure() async throws {
        let outcome = await withCheckedContinuation { continuation in
            perform(configureSteps(), .routine, label: "configure", always: { continuation.resume(returning: $0) })
        }
        if let error = outcome.error { throw error }
    }

    func refresh() {
        perform(configureSteps(), .routine, label: "refresh")
    }

    func prepareForSystemCall(_ completion: @escaping @MainActor @Sendable () -> Void) {
        perform([.setCategory], .outside, label: "systemCallStart", always: { _ in completion() })
    }

    func handleCallKitActivation() {
        isCallKitSessionActive = true
        activationWanted = false
        perform(AudioActivationPolicy.callKitDidActivateSteps(), .outside, label: "callKitDidActivate")
    }

    func handleCallKitDeactivation() {
        isCallKitSessionActive = false
        perform(AudioActivationPolicy.callKitDidDeactivateSteps(), .routine, label: "callKitDidDeactivate")
    }

    func maintainBackgroundCall() {
        guard isCallActive else { return }
        perform(steps(.background), .routine, label: "background")
    }

    func makePresenceAdapter() -> CallPresenceAdapter {
        CallPresenceAdapter(name: "audioSession") { [weak self] old, new in
            self?.presenceDidChange(from: old, to: new)
        }
    }

    func presenceDidChange(from old: CallPresenceSnapshot, to new: CallPresenceSnapshot) {
        surface = new.surface
        surfaceStatus = new.surfaceStatus
        guard new.surface == .callKit,
              new.surfaceStatus == .refused,
              old.surfaceStatus != .refused,
              CallPresencePhasePolicy.isCallInProgress(new.phase),
              isCallActive || activationWanted else { return }
        activationWanted = false
        perform(steps(.surfaceRefused), .outside, label: "surfaceRefused")
    }

    func routeChanged(rawReason: Int) {
        guard isCallActive else { return }
        let reason = AudioRouteChangeReason.fromIOSRawValue(rawReason)
        let generation = callGeneration
        lane.submit { [weak self, worker, lane] in
            let reading = worker.read()
            lane.deliver { [weak self] in
                guard let self, self.isCallActive, self.callGeneration == generation else { return }
                self.reading = reading
                self.answerRouteChange(reason)
            }
        }
    }

    func interruptionBegan(reasonValue: Int) {
        guard isCallActive else { return }
        owner.reportInterruptionEvent(AudioInterruptionPolicy.beganEvent(reasonRawValue: reasonValue))
    }

    func interruptionEnded() {
        guard isCallActive else { return }
        activationRetryTask?.cancel()
        activationRetryTask = nil
        perform(steps(.interruptionEnded), .outside, label: "interruptionEnded", restartsCapture: true, inSameCall: { [weak self] outcome in
            guard let self else { return }
            self.owner.reportInterruptionEvent(.ended)
            if outcome.error != nil { self.retryActivationAfterInterruption() }
        })
    }

    func mediaServicesWereReset() {
        guard isCallActive else { return }
        servicesResetTask?.cancel()
        servicesResetTask = nil
        rebuildAfterMediaServicesReset { [weak self] recovered in
            guard let self else { return }
            if recovered {
                self.owner.reportInterruptionEvent(.servicesRecovered)
                return
            }
            let generation = self.callGeneration
            self.servicesResetTask = Task { @MainActor [weak self, wait = self.wait] in
                await wait(2_000_000_000)
                guard let self, !Task.isCancelled, self.callGeneration == generation else { return }
                self.owner.reportInterruptionEvent(.servicesReset)
                self.rebuildAfterMediaServicesReset { [weak self] recovered in
                    if recovered { self?.owner.reportInterruptionEvent(.servicesRecovered) }
                }
            }
        }
    }

    func applyOutput(_ id: String) -> Bool {
        let outputId = Self.selection(id)
        var next = choices
        if let outputId, outputId != next.outputId, CallAudioPlanner.ownInput(ofOutput: outputId, in: reading) != nil {
            next.inputId = nil
        }
        next.outputId = outputId
        let revision = setOutputChoice(next)
        perform(configureSteps(), .outside, label: "output", always: { [weak self] outcome in
            guard outcome.error != nil else { return }
            self?.outputRequestFailed(outputId, revision: revision)
        })
        Task { @MainActor [weak self, wait] in
            await wait(3_100_000_000)
            self?.checkOutputRequest(revision: revision)
        }
        return true
    }

    func applyInput(_ id: String) -> Bool {
        let inputId = Self.selection(id)
        if let inputId, !reading.availableInputs.contains(where: { $0.id == inputId }) { return false }
        var next = choices
        next.inputId = inputId
        setChoices(next)
        perform(configureSteps(), .outside, label: "input")
        return true
    }

    private func adoptOutput(_ id: String) {
        var next = choices
        next.outputId = Self.selection(id)
        setOutputChoice(next)
    }

    private static func selection(_ id: String) -> String? {
        let trimmed = id.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private func setChoices(_ next: CallAudioChoices) {
        latestChoices.withLock { $0 = next }
        choicesRevision += 1
    }

    @discardableResult
    private func setOutputChoice(_ next: CallAudioChoices) -> Int {
        setChoices(next)
        outputRevision += 1
        return outputRevision
    }

    private func outputRequestFailed(_ outputId: String?, revision: Int) {
        guard revision == outputRevision else { return }
        owner.requestDidFail(id: outputId ?? "")
        adoptOutput(owner.preferredRouteIntent)
    }

    private func checkOutputRequest(revision: Int) {
        guard isCallActive else { return }
        owner.checkPendingTimeout()
        guard revision == outputRevision, owner.route.phase == .failed else { return }
        adoptOutput(owner.preferredRouteIntent)
    }

    private func steps(_ site: AudioActivationSite) -> [AudioSessionStep] {
        AudioActivationPolicy.steps(site: site, surface: surface, status: surfaceStatus)
    }

    private func configureSteps() -> [AudioSessionStep] {
        let activation = AudioActivationPolicy.activationSteps(site: .webRTCConfigure, surface: surface, status: surfaceStatus)
        if activation.isEmpty, surface == .callKit, surfaceStatus == .starting {
            activationWanted = true
        }
        return [.setCategory] + activation + [.applyRoute]
    }

    private func perform(
        _ steps: [AudioSessionStep],
        _ cause: CallAudioCause,
        label: String,
        restartsCapture: Bool = false,
        always: (@MainActor @Sendable (CallAudioOutcome) -> Void)? = nil,
        inSameCall: (@MainActor @Sendable (CallAudioOutcome) -> Void)? = nil
    ) {
        let generation = callGeneration
        let revision = choicesRevision
        lane.submit { [weak self, worker, latestChoices, lane] in
            let outcome = worker.run(steps, choices: latestChoices.withLock { $0 }, cause: cause)
            lane.deliver { [weak self] in
                self?.accept(outcome, generation: generation, revision: revision, restartsCapture: restartsCapture, label: label)
                always?(outcome)
                if self?.callGeneration == generation { inSameCall?(outcome) }
            }
        }
    }

    private func accept(_ outcome: CallAudioOutcome, generation: Int, revision: Int, restartsCapture: Bool, label: String) {
        selfActivationCount += outcome.activations
        settingsSentCount += outcome.settingsSent
        if let error = outcome.error {
            debugLog("[CallAudio] \(label) failed: \(error.localizedDescription)")
        }
        guard generation == callGeneration else { return }
        reading = outcome.reading
        if revision == choicesRevision {
            latestChoices.withLock { $0 = outcome.choices }
        }
        guard isCallActive else { return }
        if outcome.settingsSent > 0 {
            owner.noteOwnRouteRequest(targetId: outcome.choices.outputId ?? "")
        }
        let settles = outcome.enforcedChoices || captureRoute == nil
        let moved = settles && settleCaptureRoute()
        publish()
        if restartsCapture || moved { routeReassertionHandler?() }
    }

    private func settleCaptureRoute() -> Bool {
        let previous = captureRoute
        captureRoute = reading.route
        guard let previous else { return false }
        return previous.portIds != reading.route.portIds
    }

    private func publish() {
        guard isCallActive else { return }
        owner.publish(platformState)
    }

    private func answerRouteChange(_ reason: AudioRouteChangeReason) {
        let isDeviceChange = reason == .newDeviceAvailable || reason == .oldDeviceUnavailable
        let isOwnResult = captureRoute?.portIds == reading.route.portIds
        guard reason != .categoryChange, isDeviceChange || !isOwnResult else {
            publish()
            return
        }

        let state = platformState
        let wasRefused = !isDeviceChange && lastReapply.map {
            $0.routeId == owner.preferredRouteIntent
                && owner.nowMillis() - $0.atMillis <= Self.refusedReapplyWindowMillis
        } == true
        let action = owner.handleRouteChange(
            wasRefused ? .routeOverride : reason,
            previousId: captureRoute.map { CallAudioPlanner.optionId(of: $0, in: state.options) } ?? "",
            state: state
        )
        lastReapply = action.kind == .reapplyIntent ? (owner.preferredRouteIntent, owner.nowMillis()) : nil
        if action.targetId.isEmpty {
            adoptOutput(owner.preferredRouteIntent)
            perform(configureSteps(), .outside, label: "routeChange")
        }
    }

    private func retryActivationAfterInterruption() {
        let generation = callGeneration
        activationRetryTask = Task { @MainActor [weak self, wait] in
            for delay in [250_000_000, 1_000_000_000] as [UInt64] {
                await wait(delay)
                guard let self, self.callGeneration == generation, !Task.isCancelled else { return }
                let outcome = await withCheckedContinuation { continuation in
                    self.perform(self.steps(.interruptionEnded), .outside, label: "interruptionEnded retry", always: {
                        continuation.resume(returning: $0)
                    })
                }
                if outcome.error == nil { return }
            }
        }
    }

    private func rebuildAfterMediaServicesReset(_ completion: @escaping @MainActor @Sendable (Bool) -> Void) {
        perform(steps(.mediaServicesReset), .outside, label: "mediaServicesReset", restartsCapture: true, inSameCall: { outcome in
            completion(outcome.error == nil)
        })
    }
}
#endif
