import Foundation

enum PipScenePhase: String, CaseIterable, Equatable {
    case active, inactive, background
}

enum PipLifetimeAction: String, CaseIterable, Equatable {

    case createController

    case updateSource

    case retargetSink

    case resizeContent

    case attachSink

    case detachSink

    case disableAutomaticStart
    case stopPictureInPicture

    case awaitSystemRestore

    case renewController

    case releaseController

    case restoreCall

    case suspendFeedback

    case resumeFeedback
}

enum PipLifetimePolicy {

    static func suspendsFeedback(isInPictureInPicture: Bool, isTransitioningToPip: Bool) -> Bool {
        isInPictureInPicture || isTransitioningToPip
    }

    static func keepsController(_ phase: CallPresencePhase) -> Bool {
        phase != .ending && phase != .idle
    }

    static let ownStopGraceMillis = 200.0

    static let missedStartCheckMillis = 2_000.0

    static let slowStopMillis = 2_500.0
}

enum PipFailurePolicy {

    static func label(domain: String, code: Int) -> String {
        var name = ""
        for character in domain {
            if name.count < 24 && DiagnosticsRedactionPolicy.identifierCharacters.contains(character) {
                name += String(character)
            }
        }
        if name.isEmpty { name = "unknown" }
        let digits = String(code)
        return name + (code < 0 ? "." + digits.replacingOccurrences(of: "-", with: "m") : ".p" + digits)
    }
}

enum PipMissedStartPolicy {

    static func codes(isPossible: Bool, startsAutomatically: Bool, hasSourceWindow: Bool, sourceWidth: Double,
                      sourceHeight: Double, contentWidth: Double, contentHeight: Double, systemSaysUp: Bool) -> [String] {
        var codes = [isPossible ? "start.missed.possible" : "start.missed.notPossible"]
        if !startsAutomatically { codes.append("start.missed.autoOff") }
        if !hasSourceWindow {
            codes.append("start.missed.noSource")
        } else if sourceWidth < 2.0 || sourceHeight < 2.0 {
            codes.append("start.missed.noSourceSize")
        }
        if contentWidth <= 0.0 || contentHeight <= 0.0 { codes.append("start.missed.noShape") }
        if systemSaysUp { codes.append("start.missed.systemSaysUp") }
        return codes
    }
}

final class PipLifetimeMachine {
    private(set) var hasController = false
    private(set) var isSinkAttached = false
    private(set) var isPictureInPictureActive = false

    private(set) var isStopping = false

    private(set) var isAwaitingSystemRestore = false

    private(set) var isReturning = false
    private(set) var scene = PipScenePhase.active
    private(set) var phase = CallPresencePhase.idle
    private(set) var targetSlotId = ""
    private(set) var videoWidth = 0
    private(set) var videoHeight = 0
    private(set) var anchorRevision = 0

    private(set) var constructions = 0
    private(set) var releases = 0
    private(set) var stopRequests = 0
    private(set) var restores = 0
    private(set) var sinkSwaps = 0
    private(set) var leavesDuringReturn = 0
    private(set) var renewals = 0

    func presenceChanged(phase: CallPresencePhase, targetSlotId: String, videoWidth: Int, videoHeight: Int,
                         anchorRevision: Int) -> [PipLifetimeAction] {
        let anchorChanged = anchorRevision != self.anchorRevision
        self.phase = phase
        self.anchorRevision = anchorRevision
        if hasController && !PipLifetimePolicy.keepsController(phase) {
            self.targetSlotId = targetSlotId
            return releaseActions()
        }
        var actions: [PipLifetimeAction] = []
        var created = false
        if !hasController && PipParamsPolicy.isEligiblePhase(phase) && anchorRevision > 0 {
            hasController = true
            created = true
            constructions += 1
            actions.append(PipLifetimeAction.createController)
            if scene == .inactive {

                isSinkAttached = true
                actions.append(PipLifetimeAction.attachSink)
            }
        } else if hasController && anchorChanged && anchorRevision > 0 {
            actions.append(PipLifetimeAction.updateSource)
        }
        if targetSlotId != self.targetSlotId {
            self.targetSlotId = targetSlotId
            if hasController && isSinkAttached && !created {
                sinkSwaps += 1
                actions.append(PipLifetimeAction.retargetSink)
            }
        }

        var resized = false
        if videoWidth > 0 && videoHeight > 0 && (videoWidth != self.videoWidth || videoHeight != self.videoHeight) {
            self.videoWidth = videoWidth
            self.videoHeight = videoHeight
            resized = true
        }
        if hasController && (resized || (created && self.videoWidth > 0 && self.videoHeight > 0)) {
            actions.append(PipLifetimeAction.resizeContent)
        }
        return actions
    }

    func sceneChanged(_ next: PipScenePhase) -> [PipLifetimeAction] {
        var actions: [PipLifetimeAction] = []
        scene = next
        switch next {
        case .inactive:
            abandonReturnIfNotStopping()
            if hasController && PipParamsPolicy.isEligiblePhase(phase) && !isSinkAttached {
                isSinkAttached = true
                actions.append(PipLifetimeAction.attachSink)
            }
        case .active:
            if isPictureInPictureActive {
                if !isStopping && !isAwaitingSystemRestore {
                    isAwaitingSystemRestore = true
                    actions.append(contentsOf: beginReturn())
                    actions.append(PipLifetimeAction.awaitSystemRestore)
                }
            } else if isSinkAttached {
                isSinkAttached = false
                actions.append(PipLifetimeAction.detachSink)
            }
        case .background:
            abandonReturnIfNotStopping()
        }
        return actions
    }

    func ownStopDue() -> [PipLifetimeAction] {
        let isDue = isAwaitingSystemRestore && isPictureInPictureActive && !isStopping && scene == .active
        isAwaitingSystemRestore = false
        if !isDue { return [] }
        isStopping = true
        stopRequests += 1
        return [PipLifetimeAction.stopPictureInPicture]
    }

    func pictureInPictureStarted() -> [PipLifetimeAction] {
        if isPictureInPictureActive { return [] }
        isPictureInPictureActive = true
        isStopping = false
        isReturning = false
        isAwaitingSystemRestore = false
        return [PipLifetimeAction.suspendFeedback]
    }

    func pictureInPictureWillStop() {
        isAwaitingSystemRestore = false
        if isPictureInPictureActive { isStopping = true }
    }

    func pictureInPictureStopped(tookMillis: Double = 0.0) -> [PipLifetimeAction] {
        var actions: [PipLifetimeAction] = []
        if isReturning && scene != .active { leavesDuringReturn += 1 }
        isStopping = false
        isReturning = false
        isAwaitingSystemRestore = false
        if isPictureInPictureActive {
            isPictureInPictureActive = false
            actions.append(PipLifetimeAction.resumeFeedback)
        }
        if isSinkAttached {
            isSinkAttached = false
            actions.append(PipLifetimeAction.detachSink)
        }
        if tookMillis >= PipLifetimePolicy.slowStopMillis && scene == .active && hasController
            && PipParamsPolicy.isEligiblePhase(phase) {
            constructions += 1
            renewals += 1
            actions.append(PipLifetimeAction.renewController)
        }
        return actions
    }

    func restoreRequested() -> [PipLifetimeAction] {
        isAwaitingSystemRestore = false
        if isPictureInPictureActive { isStopping = true }
        return beginReturn()
    }

    func pictureInPictureFailedToStart() -> [PipLifetimeAction] {
        isStopping = false
        isReturning = false
        isAwaitingSystemRestore = false
        if !isPictureInPictureActive { return [] }
        isPictureInPictureActive = false
        return [PipLifetimeAction.resumeFeedback]
    }

    private func abandonReturnIfNotStopping() {
        isAwaitingSystemRestore = false
        if !isStopping { isReturning = false }
    }

    private func beginReturn() -> [PipLifetimeAction] {
        if isReturning { return [] }
        isReturning = true
        restores += 1
        return [PipLifetimeAction.restoreCall]
    }

    private func releaseActions() -> [PipLifetimeAction] {
        var actions: [PipLifetimeAction] = [PipLifetimeAction.disableAutomaticStart]
        isStopping = false
        isReturning = false
        isAwaitingSystemRestore = false
        if isPictureInPictureActive {
            isPictureInPictureActive = false
            stopRequests += 1
            actions.append(PipLifetimeAction.stopPictureInPicture)
            actions.append(PipLifetimeAction.resumeFeedback)
        }
        if isSinkAttached {
            isSinkAttached = false
            actions.append(PipLifetimeAction.detachSink)
        }
        actions.append(PipLifetimeAction.releaseController)
        hasController = false
        releases += 1
        videoWidth = 0
        videoHeight = 0
        return actions
    }
}
