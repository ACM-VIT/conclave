#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
private final class CallRig {
    let phone = VirtualPhoneAudio()
    let owner = AudioRouteOwner()
    let mailbox = AudioMailbox()
    let session: CallAudioSession
    var now: Double = 1_000_000
    private var heldNotices: [Int]?
    private(set) var captureRestarts = 0

    init(device: VirtualPhoneAudio.Device? = nil) {
        let mailbox = mailbox
        phone.device = device
        session = CallAudioSession(
            system: phone,
            owner: owner,
            lane: .manual(mailbox),
            names: CallAudioBuiltInNames(speaker: "Speaker", receiver: "iPhone"),
            wait: { _ in }
        )
        owner.nowMillis = { [weak self] in self?.now ?? 0 }
        phone.onNotice = { [weak self] reason in
            mailbox.add { self?.hear(reason) }
        }
        session.attachRouteChoices()
    }

    private func hear(_ reason: Int) {
        guard heldNotices == nil else {
            heldNotices?.append(reason)
            return
        }
        session.routeChanged(rawReason: reason)
    }

    func holdNotices() { heldNotices = [] }

    func releaseNotices(afterMillis delay: Double) {
        now += delay
        let reasons = heldNotices ?? []
        heldNotices = nil
        reasons.forEach(hear)
    }

    private func restartCaptureAsTheAppDoes() {
        captureRestarts += 1
        for _ in 0..<4 { session.refresh() }
    }

    func enterCall() {
        session.setRouteReassertionHandler { [weak self] in self?.restartCaptureAsTheAppDoes() }
        session.begin()
    }

    func start() {
        enterCall()
        settle()
        forget()
    }

    func choose(output: String? = nil, input: String? = nil) {
        if let output { owner.requestRoute(id: output) }
        if let input { owner.requestInput(id: input) }
    }

    func settle(sourceLocation: SourceLocation = #_sourceLocation) {
        #expect(mailbox.runUntilQuiet(), "audio work kept requesting itself", sourceLocation: sourceLocation)
    }

    func forget() {
        phone.forgetCalls()
        captureRestarts = 0
        now += 60_000
    }

    var outputId: String { CallAudioPlanner.outputId(of: phone.route) }
    var inputId: String? { phone.route.inputs.first?.id }
}

private struct PhoneRules: CustomTestStringConvertible, Sendable {
    let inputChangeReason: Int
    let categoryClearsOverride: Bool

    static let all = [1, 4, 8].flatMap { reason in
        [true, false].map { PhoneRules(inputChangeReason: reason, categoryClearsOverride: $0) }
    }

    var testDescription: String { "input change is reason \(inputChangeReason), category clears override: \(categoryClearsOverride)" }

    @MainActor
    func rig(_ device: VirtualPhoneAudio.Device?) -> CallRig {
        let rig = CallRig(device: device)
        rig.phone.inputChangeReason = inputChangeReason
        rig.phone.settingTheCategoryClearsTheOverride = categoryClearsOverride
        rig.start()
        return rig
    }
}

@MainActor
struct CallAudioSessionTests {
    private let airPodsId = VirtualPhoneAudio.airPodsCall.id
    private let microphoneId = VirtualPhoneAudio.microphone.id

    @Test(arguments: PhoneRules.all, [VirtualPhoneAudio.Device.airPods, .wiredHeadset])
    fileprivate func speakerWithAHeadsetConnectedSettlesAfterOneRestart(rules: PhoneRules, device: VirtualPhoneAudio.Device) {
        let rig = rules.rig(device)
        rig.choose(output: "speaker")
        rig.settle()
        #expect(rig.outputId == "speaker")
        #expect(rig.captureRestarts == 1)
        #expect(rig.owner.route.currentId == "speaker")
        #expect(rig.owner.route.phase == .idle)

        rig.forget()
        for _ in 0..<20 { rig.session.refresh() }
        rig.settle()
        #expect(rig.phone.settingCalls.isEmpty)
        #expect(rig.captureRestarts == 0)
    }

    @Test(arguments: PhoneRules.all)
    fileprivate func airPodsWithTheiPhoneMicrophoneSettlesInOneInput(rules: PhoneRules) {
        let rig = rules.rig(.airPods)
        rig.choose(output: "speaker")
        rig.settle()
        rig.choose(output: airPodsId)
        rig.settle()
        #expect(rig.outputId == airPodsId)
        rig.forget()

        rig.choose(input: microphoneId)
        rig.settle()
        #expect(rig.inputId == microphoneId)
        #expect(rig.phone.settingCalls == ["setPreferredInput"])
        #expect(rig.captureRestarts == 1)

        rig.forget()
        rig.session.refresh()
        rig.settle()
        #expect(rig.phone.settingCalls.isEmpty)
    }

    @Test(arguments: PhoneRules.all)
    fileprivate func aLateNoticeOfOurOwnChangeIsNotTakenForAChoice(rules: PhoneRules) {
        let rig = rules.rig(.airPods)
        rig.choose(output: "speaker")
        rig.settle()
        rig.holdNotices()
        rig.choose(output: "")
        rig.settle()
        rig.releaseNotices(afterMillis: 2_000)
        rig.settle()
        #expect(rig.outputId == airPodsId)
        #expect(rig.owner.preferredRouteIntent.isEmpty)
    }

    @Test func choosingAirPodsAgainBringsTheirMicrophoneBack() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: "speaker", input: microphoneId)
        rig.settle()
        rig.choose(output: airPodsId)
        rig.settle()
        #expect(rig.outputId == airPodsId)
        #expect(rig.inputId == airPodsId)
    }

    @Test func aPhoneWithNothingConnectedSendsEachChoiceOnce() {
        let rig = CallRig()
        rig.start()
        #expect(rig.outputId == "speaker")
        for (choice, landed) in [("receiver", "receiver"), ("speaker", "speaker"), ("receiver", "receiver"), ("", "speaker")] {
            rig.forget()
            rig.choose(output: choice)
            rig.settle()
            #expect(rig.outputId == landed)
            #expect(rig.phone.settingCalls.count <= 2, "\(choice): \(rig.phone.settingCalls)")
            #expect(rig.captureRestarts == 1)
        }
    }

    @Test func unmuteForegroundAndPeriodicChecksSendNothingWhenAllIsInPlace() async throws {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: "speaker")
        rig.settle()
        rig.forget()
        rig.session.refresh()
        rig.session.maintainBackgroundCall()
        rig.session.begin()
        rig.settle()
        #expect(rig.phone.settingCalls.isEmpty)
        #expect(rig.captureRestarts == 0)
        #expect(rig.outputId == "speaker")
    }

    @Test func webRTCStartingItsAudioLeavesTheRouteAlone() {
        let rig = CallRig()
        rig.start()
        rig.phone.startWebRTCAudio()
        rig.settle()
        #expect(rig.outputId == "speaker")
        #expect(rig.phone.settingCalls.isEmpty)
    }

    @Test func connectingAndRemovingAHeadsetMovesTheCallOnceEachWay() {
        let rig = CallRig()
        rig.start()
        rig.phone.connect(.airPods)
        rig.settle()
        #expect(rig.outputId == airPodsId)
        #expect(rig.inputId == airPodsId)
        #expect(rig.captureRestarts == 1)
        rig.forget()
        rig.phone.disconnect()
        rig.settle()
        #expect(rig.outputId == "speaker")
        #expect(rig.captureRestarts == 1)
    }

    @Test func anIntentReturnsWithItsHeadset() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: "speaker")
        rig.settle()
        rig.choose(output: airPodsId)
        rig.settle()
        rig.phone.disconnect()
        rig.settle()
        #expect(rig.outputId == "speaker")
        rig.forget()
        rig.phone.connect(.airPods)
        rig.settle()
        #expect(rig.outputId == airPodsId)
        #expect(rig.inputId == airPodsId)
        #expect(rig.owner.route.currentId == airPodsId)
        #expect(rig.captureRestarts == 1)
        #expect(rig.owner.routeEventLog.contains { $0.contains(":restoreIntent:") })
    }

    @Test func aRoutePickedInControlCenterIsKept() {
        let rig = CallRig()
        rig.start()
        rig.phone.pickInControlCenter(CallAudioRoute(outputs: [VirtualPhoneAudio.receiver], inputs: [VirtualPhoneAudio.microphone]))
        rig.session.refresh()
        rig.settle()
        #expect(rig.outputId == "receiver")
        #expect(rig.owner.preferredRouteIntent == "receiver")
        #expect(rig.captureRestarts == 1)
        rig.forget()
        rig.session.refresh()
        rig.settle()
        #expect(rig.phone.settingCalls.isEmpty)
    }

    @Test func aRouteTheSystemTakesBackTwiceIsLeftToTheSystem() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: "speaker")
        rig.settle()
        rig.now += 5_000
        rig.phone.takeSpeakerBack()
        rig.settle()
        #expect(rig.outputId == "speaker")
        rig.phone.takeSpeakerBack()
        rig.settle()
        #expect(rig.outputId == airPodsId)
        #expect(rig.owner.preferredRouteIntent == airPodsId)
    }

    @Test func aRouteTheSystemRefusesIsNotFoughtOver() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.phone.takesSpeakerBackAtOnce = true
        rig.choose(output: "speaker")
        rig.settle()
        #expect(rig.outputId != "speaker")
        #expect(rig.phone.calls.filter { $0 == "override" }.count <= 2)
        rig.forget()
        for _ in 0..<5 { rig.session.refresh() }
        rig.settle()
        #expect(rig.phone.settingCalls.isEmpty)
    }

    @Test func aRefusedChoiceFailsAtOnceAndTheEarlierOneStays() {
        struct Refused: Error {}
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.phone.overrideError = Refused()
        var failures: [String] = []
        rig.owner.onRouteFailed = { failures.append($0) }
        rig.choose(output: "speaker")
        rig.settle()
        #expect(failures == ["speaker"])
        #expect(rig.session.choices.outputId == nil)
        rig.forget()
        rig.session.refresh()
        rig.settle()
        #expect(rig.outputId == airPodsId)
        #expect(!rig.phone.calls.contains("override"))
    }

    @Test func aRefusedSpeakerIsGivenUpThoughAMicrophoneWasChosenMeanwhile() {
        struct Refused: Error {}
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.phone.overrideError = Refused()
        var failures: [String] = []
        rig.owner.onRouteFailed = { failures.append($0) }
        rig.choose(output: "speaker", input: microphoneId)
        rig.settle()
        #expect(failures == ["speaker"])
        #expect(rig.session.choices == CallAudioChoices(inputId: microphoneId))
        rig.forget()
        rig.session.refresh()
        rig.settle()
        #expect(!rig.phone.calls.contains("override"))
        #expect(rig.inputId == microphoneId)
    }

    @Test(.timeLimit(.minutes(1)))
    func aSpeakerThatNeverComesIsGivenUpThoughAMicrophoneWasChosenMeanwhile() async {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.phone.ignoresTheOverride = true
        await withCheckedContinuation { failed in
            rig.owner.onRouteFailed = { _ in failed.resume() }
            rig.choose(output: "speaker", input: microphoneId)
            rig.settle()
            rig.now += 4_000
        }
        #expect(rig.session.choices == CallAudioChoices(inputId: microphoneId))
        rig.phone.ignoresTheOverride = false
        rig.session.refresh()
        rig.settle()
        #expect(rig.outputId == VirtualPhoneAudio.airPodsMusic.id)
        #expect(rig.inputId == microphoneId)
    }

    @Test func interruptionsAndCallKitActivationAnswerOnce() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: "speaker")
        rig.settle()
        rig.forget()
        rig.session.interruptionBegan(reasonValue: 0)
        rig.session.interruptionEnded()
        rig.settle()
        #expect(rig.outputId == "speaker")
        #expect(rig.phone.settingCalls.isEmpty)
        #expect(rig.captureRestarts == 1)
        rig.forget()
        rig.session.handleCallKitActivation()
        rig.settle()
        #expect(rig.outputId == "speaker")
        #expect(rig.phone.isWebRTCAudioEnabled)
        #expect(rig.phone.settingCalls.isEmpty)
        #expect(rig.captureRestarts == 0)
    }

    @Test func aMediaServicesResetRebuildsEverythingOnce() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: "speaker")
        rig.settle()
        rig.forget()
        rig.phone.restartMediaServices()
        rig.session.mediaServicesWereReset()
        rig.settle()
        #expect(rig.outputId == "speaker")
        #expect(rig.phone.isWebRTCAudioEnabled)
        #expect(rig.phone.settingCalls.count <= 4, "\(rig.phone.settingCalls)")
        #expect(rig.captureRestarts == 1)
    }

    @Test(arguments: [true, false], [VirtualPhoneAudio.airPodsCall.id, VirtualPhoneAudio.airPodsMusic.id])
    func theiPhoneMicrophoneWithAirPodsOutlivesAMediaServicesReset(inputsReturnWithActivation: Bool, airPods: String) {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(input: microphoneId)
        rig.settle()
        rig.choose(output: airPods)
        rig.settle()
        #expect(rig.session.choices == CallAudioChoices(outputId: airPods, inputId: microphoneId))
        rig.phone.activationListsInputs = inputsReturnWithActivation
        rig.phone.restartMediaServices()
        rig.session.mediaServicesWereReset()
        rig.settle()
        #expect(rig.session.choices.inputId == microphoneId)
        if !inputsReturnWithActivation {
            rig.phone.listsInputs = true
            rig.session.refresh()
            rig.settle()
        }
        #expect(rig.session.choices.inputId == microphoneId)
        #expect(rig.inputId == microphoneId)
        #expect(rig.outputId == VirtualPhoneAudio.airPodsMusic.id)
    }

    @Test func choicesOutliveACategorySomeoneElseSet() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: airPodsId, input: airPodsId)
        rig.settle()
        rig.forget()
        rig.phone.category = CallAudioCategory()
        rig.session.refresh()
        rig.settle()
        #expect(rig.session.choices == CallAudioChoices(outputId: airPodsId, inputId: airPodsId))
        #expect(rig.inputId == airPodsId)
        #expect(rig.phone.settingCalls == ["setCategory"])
    }

    @Test func choicesOutliveAListWithoutTheHeadsetBeforeActivation() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: airPodsId, input: airPodsId)
        rig.settle()
        rig.phone.listsHeadset = false
        rig.session.interruptionEnded()
        rig.settle()
        #expect(rig.session.choices == CallAudioChoices(outputId: airPodsId, inputId: airPodsId))
        #expect(rig.inputId == airPodsId)
    }

    @Test func aDeviceThatLeftDuringAMediaServicesResetIsForgotten() {
        let rig = CallRig(device: .airPods)
        rig.start()
        rig.choose(output: airPodsId, input: airPodsId)
        rig.settle()
        rig.phone.device = nil
        rig.phone.restartMediaServices()
        rig.session.mediaServicesWereReset()
        rig.settle()
        #expect(rig.session.choices == CallAudioChoices())
        #expect(rig.outputId == "speaker")
        #expect(rig.inputId == microphoneId)
    }

    @Test func workOfAnEndedCallDoesNotRestartTheNextOne() {
        let rig = CallRig()
        rig.start()
        rig.session.interruptionEnded()
        rig.session.end()
        rig.enterCall()
        rig.settle()
        #expect(rig.captureRestarts == 0)
        #expect(rig.outputId == "speaker")
    }

    @Test func recoveryOfAnEndedCallIsNotReportedToTheNextOne() {
        for recover in [CallAudioSession.interruptionEnded, CallAudioSession.mediaServicesWereReset] {
            let rig = CallRig()
            rig.start()
            var reports: [AudioInterruptionKind] = []
            rig.owner.onInterruption = { reports.append($0) }
            recover(rig.session)()
            rig.session.end()
            rig.enterCall()
            rig.settle()
            #expect(reports.isEmpty)
            recover(rig.session)()
            rig.settle()
            #expect(reports == [.none])
        }
    }

    @Test(.timeLimit(.minutes(1)))
    func aFailedRebuildIsTriedAgainInItsOwnCall() async {
        struct Refused: Error {}
        let rig = CallRig()
        rig.start()
        rig.phone.activationError = Refused()
        var reports: [AudioInterruptionKind] = []
        await withCheckedContinuation { retried in
            rig.owner.onInterruption = {
                reports.append($0)
                if $0 == .servicesReset { retried.resume() }
            }
            rig.phone.restartMediaServices()
            rig.session.mediaServicesWereReset()
            rig.settle()
        }
        rig.phone.activationError = nil
        rig.settle()
        #expect(reports == [.servicesReset, .none])
        #expect(rig.phone.isWebRTCAudioEnabled)
        #expect(rig.outputId == "speaker")
    }

    @Test func aSystemCallStartIsAnsweredThoughTheCallBeganMeanwhile() {
        let rig = CallRig()
        var answers = 0
        rig.session.prepareForSystemCall { answers += 1 }
        rig.session.begin()
        rig.settle()
        #expect(answers == 1)
    }

    @Test(.timeLimit(.minutes(1)))
    func configureReturnsThoughItsCallHasEnded() async throws {
        var endsCall: (() -> Void)?
        let session = CallAudioSession(
            system: VirtualPhoneAudio(),
            owner: AudioRouteOwner(),
            lane: CallAudioLane(
                submit: { $0() },
                deliver: { work in
                    Task { @MainActor in
                        endsCall?()
                        work()
                    }
                }
            ),
            names: CallAudioBuiltInNames(speaker: "Speaker", receiver: "iPhone")
        )
        session.begin()
        endsCall = {
            endsCall = nil
            session.end()
        }
        try await session.configure()
        #expect(endsCall == nil)
    }

    @Test func workFinishedAfterTheCallEndedChangesNothing() {
        let rig = CallRig()
        rig.start()
        rig.choose(output: "receiver")
        rig.session.end()
        rig.settle()
        #expect(rig.captureRestarts == 0)
        #expect(rig.owner.route.options.isEmpty)
        rig.phone.connect(.airPods)
        rig.settle()
        #expect(rig.captureRestarts == 0)
    }
}
#endif
