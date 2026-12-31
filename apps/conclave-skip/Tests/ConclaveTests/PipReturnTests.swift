#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
private final class FakeCallWindowSystem {
    let machine = PipLifetimeMachine()

    private(set) var isWindowUp = false
    private(set) var isStopInFlight = false
    private(set) var isSystemRestoring = false
    private(set) var isOwnStopPending = false
    private(set) var hasController = false
    private(set) var startsAutomatically = false
    private(set) var isRegistered = false
    private(set) var scene = PipScenePhase.active

    private(set) var windowsOpened = 0
    private(set) var ownStops = 0
    private(set) var ownStopsOnTopOfTheSystems = 0
    private(set) var returnsToldToTheCall = 0
    private(set) var controllersBuilt = 0
    private(set) var isSinkAttached = false

    func join(slot: String = "p:maya") {
        apply(machine.presenceChanged(phase: .live, targetSlotId: slot, videoWidth: 0, videoHeight: 0, anchorRevision: 1))
    }

    func presence(_ phase: CallPresencePhase, slot: String = "p:maya") {
        apply(machine.presenceChanged(phase: phase, targetSlotId: slot, videoWidth: 0, videoHeight: 0, anchorRevision: 1))
    }

    func leave() {
        let opensWindow = canOpenWindow
        scene = .inactive
        apply(machine.sceneChanged(.inactive))
        scene = .background
        apply(machine.sceneChanged(.background))
        if opensWindow { openWindow() }
    }

    private var canOpenWindow: Bool {
        hasController && isRegistered && startsAutomatically && !isWindowUp && !isStopInFlight
    }

    private func becomeActive() {
        scene = .active
        if hasController { isRegistered = true }
    }

    func beginLeave() -> Bool {
        let opensWindow = canOpenWindow
        scene = .inactive
        apply(machine.sceneChanged(.inactive))
        return opensWindow
    }

    func finishLeave(opensWindow: Bool) {
        scene = .background
        apply(machine.sceneChanged(.background))
        if opensWindow { openWindow() }
    }

    func returnByWindow() {
        guard isWindowUp, !isStopInFlight else { return }
        isSystemRestoring = true
        isStopInFlight = true
        becomeActive()
        apply(machine.sceneChanged(.active))
        apply(machine.restoreRequested())
        machine.pictureInPictureWillStop()
    }

    func returnByIcon() {
        becomeActive()
        apply(machine.sceneChanged(.active))
    }

    func graceEnds() {
        if !isOwnStopPending { return }
        isOwnStopPending = false
        apply(machine.ownStopDue())
    }

    func windowLands(afterMillis: Double = 900) {
        guard isStopInFlight else { return }
        isStopInFlight = false
        isSystemRestoring = false
        isWindowUp = false
        if afterMillis >= 5_000 { isRegistered = false }
        apply(machine.pictureInPictureStopped(tookMillis: afterMillis - 1_200))
    }

    func closeWindowFromOutside() {
        guard isWindowUp, !isStopInFlight else { return }
        machine.pictureInPictureWillStop()
        isWindowUp = false
        apply(machine.pictureInPictureStopped())
    }

    func lockAndUnlockInFront() {
        scene = .inactive
        apply(machine.sceneChanged(.inactive))
        scene = .background
        apply(machine.sceneChanged(.background))
        becomeActive()
        apply(machine.sceneChanged(.active))
    }

    private func openWindow() {
        isWindowUp = true
        windowsOpened += 1
        apply(machine.pictureInPictureStarted())
    }

    private func apply(_ actions: [PipLifetimeAction]) {
        for action in actions {
            switch action {
            case .createController, .renewController:
                hasController = true
                startsAutomatically = true
                isRegistered = true
                controllersBuilt += 1
            case .releaseController:
                hasController = false
                startsAutomatically = false
                isRegistered = false
                isWindowUp = false
                isStopInFlight = false
                isOwnStopPending = false
            case .disableAutomaticStart:
                startsAutomatically = false
            case .stopPictureInPicture:
                guard isWindowUp else { continue }
                ownStops += 1
                if isSystemRestoring {
                    ownStopsOnTopOfTheSystems += 1
                } else {
                    isStopInFlight = true
                    machine.pictureInPictureWillStop()
                }
            case .awaitSystemRestore:
                isOwnStopPending = true
            case .restoreCall:
                returnsToldToTheCall += 1
            case .attachSink:
                isSinkAttached = true
            case .detachSink:
                isSinkAttached = false
            case .updateSource, .retargetSink, .resizeContent, .suspendFeedback, .resumeFeedback:
                break
            }
        }
    }
}

@MainActor
struct PipReturnTests {
    @Test func comingBackThroughTheWindowSendsNoStopOfOurOwnFiveTimes() {
        let system = FakeCallWindowSystem()
        system.join()
        for round in 1...5 {
            system.leave()
            #expect(system.isWindowUp)
            system.returnByWindow()
            system.graceEnds()
            system.windowLands()
            #expect(system.windowsOpened == round && system.returnsToldToTheCall == round)
            #expect(!system.isWindowUp && !system.isSinkAttached)
        }
        #expect(system.ownStops == 0 && system.ownStopsOnTopOfTheSystems == 0)
        #expect(system.controllersBuilt == 1)
    }

    @Test func comingBackByTheAppIconStopsTheWindowOnceFiveTimes() {
        let system = FakeCallWindowSystem()
        system.join()
        for round in 1...5 {
            system.leave()
            system.returnByIcon()
            #expect(system.isWindowUp && system.ownStops == round - 1)
            system.graceEnds()
            #expect(system.ownStops == round && system.isStopInFlight)
            system.windowLands()
            #expect(system.windowsOpened == round && system.returnsToldToTheCall == round && !system.isWindowUp)
        }
        #expect(system.ownStopsOnTopOfTheSystems == 0)
    }

    @Test func leavingAgainAtOnceAfterTheAppIconKeepsTheWindow() {
        let system = FakeCallWindowSystem()
        system.join()
        system.leave()
        for _ in 1...5 {
            system.returnByIcon()
            system.leave()
            system.graceEnds()
            #expect(system.isWindowUp && system.ownStops == 0)
        }
        #expect(system.windowsOpened == 1)
        system.returnByIcon()
        system.graceEnds()
        system.windowLands()
        #expect(system.ownStops == 1 && system.returnsToldToTheCall == 6)
    }

    @Test func lockingAndUnlockingOverTheCallIsNotAReturnAndTheWindowStillComesAndGoesCleanly() {
        let system = FakeCallWindowSystem()
        system.join()
        for round in 1...5 {
            system.lockAndUnlockInFront()
            system.graceEnds()
            #expect(system.returnsToldToTheCall == round - 1 && !system.isSinkAttached)
            system.leave()
            #expect(system.isWindowUp && system.windowsOpened == round)
            system.returnByWindow()
            system.graceEnds()
            system.windowLands()
            #expect(system.returnsToldToTheCall == round)
        }
        #expect(system.ownStops == 0 && system.controllersBuilt == 1)
    }

    @Test func aWindowClosedFromOutsideComesBackWithTheNextLeave() {
        let system = FakeCallWindowSystem()
        system.join()
        for round in 1...5 {
            system.leave()
            system.closeWindowFromOutside()
            #expect(!system.isWindowUp && system.machine.leavesDuringReturn == 0)
            system.returnByIcon()
            system.graceEnds()
            #expect(system.ownStops == 0 && system.returnsToldToTheCall == round - 1 && !system.isSinkAttached)
            system.leave()
            #expect(system.isWindowUp && system.windowsOpened == round * 2)
            system.returnByWindow()
            system.graceEnds()
            system.windowLands()
            #expect(system.ownStops == 0 && system.returnsToldToTheCall == round)
        }
    }

    @Test func aPhoneCallAndASharedPageLeaveTheWindowAndItsControllerAlone() {
        let system = FakeCallWindowSystem()
        system.join()
        for round in 1...5 {
            system.leave()
            system.presence(.onHold)
            #expect(system.isWindowUp && system.controllersBuilt == 1)
            system.presence(.live, slot: StageSlot.activityId)
            system.presence(.live)
            system.returnByWindow()
            system.graceEnds()
            system.windowLands()
            #expect(system.windowsOpened == round && system.returnsToldToTheCall == round && system.ownStops == 0)
        }
        #expect(system.controllersBuilt == 1 && system.ownStopsOnTopOfTheSystems == 0)
    }

    @Test func aCallThatEndsInTheWindowTakesItDownAndTheNextCallGetsItsOwn() {
        let system = FakeCallWindowSystem()
        for round in 1...5 {
            system.join()
            system.leave()
            system.returnByWindow()
            system.graceEnds()
            system.windowLands()
            system.leave()
            #expect(system.isWindowUp && system.windowsOpened == round * 2)
            system.presence(.ending)
            #expect(!system.isWindowUp && !system.hasController && !system.startsAutomatically)
            system.presence(.idle)
            system.returnByIcon()
            system.graceEnds()
            #expect(system.controllersBuilt == round && system.returnsToldToTheCall == round && system.ownStops == round)
        }
        #expect(system.ownStopsOnTopOfTheSystems == 0)
    }

    @Test func leavingWhileTheWindowFliesBackIsCountedAndTheNextLeaveHasAWindow() {
        let system = FakeCallWindowSystem()
        system.join()
        for round in 1...5 {
            system.leave()
            #expect(system.isWindowUp && system.windowsOpened == round)
            system.returnByWindow()
            let opensWindow = system.beginLeave()
            #expect(!opensWindow)
            system.finishLeave(opensWindow: opensWindow)
            system.graceEnds()
            system.windowLands()
            #expect(!system.isWindowUp && !system.isSinkAttached && system.machine.leavesDuringReturn == round)
            system.returnByIcon()
            system.graceEnds()
            #expect(system.ownStops == 0 && system.returnsToldToTheCall == round)
        }
    }

    @Test func aStopThatTookTooLongGetsANewControllerSoTheNextLeaveHasAWindow() {
        let system = FakeCallWindowSystem()
        system.join()
        for round in 1...5 {
            system.leave()
            #expect(system.isWindowUp && system.windowsOpened == round)
            if round % 2 == 0 {
                system.returnByIcon()
                system.graceEnds()
            } else {
                system.returnByWindow()
            }
            system.windowLands(afterMillis: 5_600)
            #expect(system.isRegistered && system.controllersBuilt == round + 1 && system.machine.renewals == round)
        }
        system.leave()
        system.returnByWindow()
        system.windowLands(afterMillis: 3_000)
        #expect(system.controllersBuilt == 6 && system.machine.renewals == 5)
        system.leave()
        system.returnByWindow()
        let opensWindow = system.beginLeave()
        system.finishLeave(opensWindow: opensWindow)
        system.windowLands(afterMillis: 5_600)
        #expect(system.controllersBuilt == 6 && !system.isRegistered)
        system.returnByIcon()
        system.leave()
        #expect(system.isWindowUp)
    }

    @Test func aCallLeftWithoutAWindowSaysWhatWasMissing() {
        let healthy = PipMissedStartPolicy.codes(isPossible: true, startsAutomatically: true, hasSourceWindow: true, sourceWidth: 300,
                                                 sourceHeight: 200, contentWidth: 720, contentHeight: 720, systemSaysUp: false)
        #expect(healthy == ["start.missed.possible"])
        let broken = PipMissedStartPolicy.codes(isPossible: false, startsAutomatically: false, hasSourceWindow: true, sourceWidth: 1,
                                                sourceHeight: 1, contentWidth: 0, contentHeight: 0, systemSaysUp: true)
        #expect(broken == ["start.missed.notPossible", "start.missed.autoOff", "start.missed.noSourceSize", "start.missed.noShape",
                           "start.missed.systemSaysUp"])
        let unmounted = PipMissedStartPolicy.codes(isPossible: false, startsAutomatically: true, hasSourceWindow: false, sourceWidth: 0,
                                                   sourceHeight: 0, contentWidth: 720, contentHeight: 405, systemSaysUp: false)
        #expect(unmounted == ["start.missed.notPossible", "start.missed.noSource"])
        #expect((healthy + broken + unmounted).allSatisfy { DiagnosticsRedactionPolicy.isAllowedCode("pip." + $0) })
    }

    @Test func aFailureIsNamedWithoutAnythingButLettersAndDigits() {
        #expect(PipFailurePolicy.label(domain: "AVKitErrorDomain", code: -1001) == "AVKitErrorDomain.m1001")
        #expect(PipFailurePolicy.label(domain: "com.apple.pegasus", code: 7) == "comapplepegasus.p7")
        #expect(PipFailurePolicy.label(domain: "", code: Int.min) == "unknown.m9223372036854775808")
        #expect(PipFailurePolicy.label(domain: String(repeating: "x", count: 200), code: 3).count == 27)
        #expect(DiagnosticsRedactionPolicy.isAllowedCode("pip.start.failed." + PipFailurePolicy.label(domain: "a b/c", code: 0)))
        #expect(DiagnosticsRedactionPolicy.isAllowedCode("pip.start.failed." + PipFailurePolicy.label(
            domain: String(repeating: "x", count: 200), code: Int.min)))
    }
}

@MainActor
private final class FakeCameraInBackground {
    private(set) var pause = LocalCameraPause()
    private(set) var clock = 0.0
    private(set) var isSessionRunning = true
    private(set) var isStartAsked = true
    private(set) var timesShown = 0
    private(set) var ends: [LocalCameraPauseEnd] = []
    private var isInFront = true
    private var isWindowUp = false
    private var isStashed = false

    var isShown: Bool { pause.isShown }

    func pass(_ millis: Double) {
        clock += millis
        if pause.shown(nowMillis: clock) { timesShown += 1 }
    }

    func leave(withWindow: Bool) {
        isInFront = false
        isWindowUp = withWindow
        settle()
    }

    func windowOpens() {
        isWindowUp = true
        settle()
    }

    func stash(_ stashed: Bool) {
        isStashed = stashed
        settle()
    }

    func comeBack() {
        isInFront = true
        isWindowUp = false
        isStashed = false
        settle()
    }

    private func settle() {
        let mayRun = isInFront || (isWindowUp && !isStashed)
        if mayRun == isSessionRunning { return }
        isSessionRunning = mayRun && isStartAsked
        if isSessionRunning {
            if let end = pause.resumed(nowMillis: clock) { ends.append(end) }
        } else {
            _ = pause.interrupted(nowMillis: clock)
        }
    }
}

@MainActor
struct LocalCameraPauseTests {
    @Test func aGapBeforeTheWindowOpensShowsNothingFiveTimes() {
        let camera = FakeCameraInBackground()
        for _ in 1...5 {
            camera.leave(withWindow: false)
            camera.pass(400)
            camera.windowOpens()
            camera.pass(20_000)
            camera.comeBack()
            camera.pass(3_000)
        }
        #expect(camera.timesShown == 0 && !camera.isShown)
        #expect(camera.ends.count == 5 && camera.ends.allSatisfy { !$0.wasShown && $0.lastedMillis == 400 })
    }

    @Test func noWindowShowsThePauseAfterASecondAndTakesItAwayAtOnce() {
        let camera = FakeCameraInBackground()
        for round in 1...5 {
            camera.leave(withWindow: false)
            camera.pass(999)
            #expect(!camera.isShown)
            camera.pass(1)
            #expect(camera.isShown && camera.timesShown == round)
            camera.pass(8_000)
            camera.comeBack()
            #expect(!camera.isShown && camera.isSessionRunning)
            #expect(camera.ends.last == LocalCameraPauseEnd(wasShown: true, lastedMillis: 9_000))
        }
    }

    @Test func aWindowPushedToTheSidePausesAndComesBack() {
        let camera = FakeCameraInBackground()
        camera.leave(withWindow: true)
        camera.pass(5_000)
        #expect(!camera.isShown && camera.isSessionRunning)
        camera.stash(true)
        camera.pass(300)
        camera.stash(false)
        #expect(camera.timesShown == 0)
        camera.stash(true)
        camera.pass(1_500)
        #expect(camera.isShown)
        camera.stash(false)
        #expect(!camera.isShown && camera.timesShown == 1)
    }

    @Test func aSecondNoticeOfTheSamePauseDoesNotStartTheSecondAgain() {
        var pause = LocalCameraPause()
        let first = pause.interrupted(nowMillis: 100)
        let again = pause.interrupted(nowMillis: 900)
        let shown = pause.shown(nowMillis: 1_100)
        let shownAgain = pause.shown(nowMillis: 1_200)
        #expect(first && !again && shown && !shownAgain)
        let end = pause.resumed(nowMillis: 1_300)
        let endAgain = pause.resumed(nowMillis: 1_400)
        let shownAfter = pause.shown(nowMillis: 9_000)
        #expect(end == LocalCameraPauseEnd(wasShown: true, lastedMillis: 1_200) && endAgain == nil && !shownAfter)
    }

    @Test func whatIsWrittenDownIsAShortWord() {
        #expect(LocalCameraPause.lengthLabel(300) == "under1s" && LocalCameraPause.lengthLabel(4_999) == "under5s")
        #expect(LocalCameraPause.lengthLabel(29_000) == "under30s" && LocalCameraPause.lengthLabel(120_000) == "over30s")
        for interruption in PreviewInterruption.allCases where interruption != .none {
            #expect(DiagnosticsRedactionPolicy.isAllowedCode("capture.interrupted." + interruption.rawValue))
        }
        #expect(CameraBackgroundAccess.code(isSupported: true, isEnabled: true) == "capture.multitasking.on")
        #expect(CameraBackgroundAccess.code(isSupported: true, isEnabled: false) == "capture.multitasking.refused")
        #expect(CameraBackgroundAccess.code(isSupported: false, isEnabled: false) == "capture.multitasking.unsupported")
    }
}
#endif
