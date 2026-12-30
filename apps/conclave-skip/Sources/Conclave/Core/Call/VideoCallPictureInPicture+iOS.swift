#if os(iOS) && !SKIP
import AVKit
import Observation
import SwiftUI
import UIKit

@MainActor
@Observable
final class PipWindowState {
    static let shared = PipWindowState()
    private(set) var isShowing = false

    var suspendsFeedback: Bool {
        PipLifetimePolicy.suspendsFeedback(isInPictureInPicture: isShowing, isTransitioningToPip: false)
    }

    func set(showing: Bool) {
        if isShowing != showing { isShowing = showing }
    }
}

@MainActor
final class VideoCallPictureInPicture: NSObject, AVPictureInPictureControllerDelegate {
    static let shared = VideoCallPictureInPicture()

    let machine = PipLifetimeMachine()
    private var callViewController: AVPictureInPictureVideoCallViewController? = nil
    private var overlayState = PipOverlayState()
    private var pictures = PipPictureStack()
    private var shape: PipAspect? = nil

    private var controller: AVPictureInPictureController? = nil
    private var suspension: NSKeyValueObservation? = nil
    private weak var presence: CallPresence?
    private weak var stage: StagePresenter?
    private weak var anchor: UIView?
    private var snapshot = CallPresenceSnapshot.idle
    private var anchorRevision = 0
    private var isWindowUp = false
    private var reportedActive = false
    private var reportedAvailability = PipAvailability.unsupported
    private var sceneObservers: [NSObjectProtocol] = []

    private override init() {
        super.init()
    }

    func makeAdapter(for presence: CallPresence, stage: StagePresenter) -> CallPresenceAdapter {
        self.presence = presence
        self.stage = stage
        observeSceneIfNeeded()
        followTargets()
        return CallPresenceAdapter(name: "pictureInPicture") { [weak self] old, new in
            self?.presenceDidChange(from: old, to: new)
        }
    }

    func anchorDidChange() {
        refreshAnchor()
        apply(machine.presenceChanged(phase: snapshot.phase, targetSlotId: snapshot.pipTarget?.slotId ?? "",
                                      videoWidth: snapshot.pipTarget?.videoWidth ?? 0,
                                      videoHeight: snapshot.pipTarget?.videoHeight ?? 0,
                                      anchorRevision: effectiveAnchorRevision))
        reportAvailability()
    }

    private func presenceDidChange(from old: CallPresenceSnapshot, to new: CallPresenceSnapshot) {
        snapshot = new
        overlayState.update(status: PipContentPolicy.status(phase: new.phase, interruption: new.interruption))
        refreshAnchor()
        let target = new.pipTarget
        apply(machine.presenceChanged(phase: new.phase, targetSlotId: target?.slotId ?? "",
                                      videoWidth: target?.videoWidth ?? 0, videoHeight: target?.videoHeight ?? 0,
                                      anchorRevision: effectiveAnchorRevision))
        refreshShape()
        reportAvailability()
    }

    private var effectiveAnchorRevision: Int {
        guard anchor != nil, AVPictureInPictureController.isPictureInPictureSupported() else { return 0 }
        return anchorRevision
    }

    private func refreshAnchor() {
        let registry = StagePipAnchorRegistry.shared
        guard let view = registry.view else { return }
        if view !== anchor {
            anchor = view
            anchorRevision = max(1, registry.createdCount)
        }
    }

    private func reportAvailability() {
        let active = machine.isPictureInPictureActive
        var availability = PipAvailabilityPolicy.availability(
            isSupported: AVPictureInPictureController.isPictureInPictureSupported(),
            isAllowedByUser: true,
            isSuppressed: false,
            isActive: active,
            phase: snapshot.phase
        )

        if availability == .eligible && controller == nil { availability = .notEligible }
        if active == reportedActive && availability == reportedAvailability { return }
        reportedActive = active
        reportedAvailability = availability
        presence?.reportPictureInPicture(active: active, availability: availability)
    }

    private func observeSceneIfNeeded() {
        if !sceneObservers.isEmpty { return }
        let center = NotificationCenter.default
        let pairs: [(Notification.Name, PipScenePhase)] = [
            (UIApplication.willResignActiveNotification, .inactive),
            (UIApplication.didBecomeActiveNotification, .active),
            (UIApplication.didEnterBackgroundNotification, .background)
        ]
        for (name, phase) in pairs {
            let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.sceneChanged(phase) }
            }
            sceneObservers.append(token)
        }
    }

    private func sceneChanged(_ phase: PipScenePhase) {
        refreshAnchor()
        apply(machine.sceneChanged(phase))
        reportAvailability()
    }

    private func apply(_ actions: [PipLifetimeAction]) {
        for action in actions {
            switch action {
            case .createController:
                createController()
            case .updateSource:
                updateSource()
            case .retargetSink, .attachSink:
                refreshLanes()
            case .resizeContent:
                refreshShape()
            case .detachSink:
                if !actions.contains(.releaseController) { clearLanes() }
            case .disableAutomaticStart:
                controller?.canStartPictureInPictureAutomaticallyFromInline = false
            case .stopPictureInPicture:
                if controller?.isPictureInPictureActive == true { controller?.stopPictureInPicture() }
            case .releaseController:
                releaseController()
            case .restoreCall:
                restoreCall()
            case .suspendFeedback:
                PipWindowState.shared.set(showing: true)
            case .resumeFeedback:
                PipWindowState.shared.set(showing: false)
            }
        }
    }

    private func createController() {
        guard controller == nil, let anchor, AVPictureInPictureController.isPictureInPictureSupported() else { return }
        let content = makeContent()
        let source = AVPictureInPictureController.ContentSource(activeVideoCallSourceView: anchor, contentViewController: content)
        let created = AVPictureInPictureController(contentSource: source)
        created.canStartPictureInPictureAutomaticallyFromInline = true
        created.delegate = self
        suspension = created.observe(\.isPictureInPictureSuspended, options: [.new]) { [weak self] _, change in
            let isStashed = change.newValue ?? false
            Task { @MainActor in self?.stashChanged(isStashed) }
        }
        callViewController = content
        controller = created
    }

    private func stashChanged(_ isStashed: Bool) {
        guard controller != nil else { return }
        MeetingViewModel.shared.setPipStashed(isStashed)
    }

    private func updateSource() {
        guard let controller, let anchor, let callViewController else { return }
        controller.contentSource = AVPictureInPictureController.ContentSource(activeVideoCallSourceView: anchor,
                                                                              contentViewController: callViewController)
    }

    private func releaseController() {
        guard let current = controller else { return }
        current.canStartPictureInPictureAutomaticallyFromInline = false
        current.contentSource = nil
        current.delegate = nil
        suspension = nil
        controller = nil
        callViewController = nil
        shape = nil
        isWindowUp = false
        pictures.stop()
        overlayState.stop()
        pictures = PipPictureStack()
        overlayState = PipOverlayState()
    }

    private func followTargets() {
        withObservationTracking {
            _ = stage?.pip.next
            _ = shownVideoKey(stage?.pip.shown)
            _ = shownVideoKey(stage?.pip.next)
            _ = stage?.pip.isGroup
            _ = stage?.frameSizes.revision
        } onChange: { [weak self] in
            Task { @MainActor in
                self?.followTargets()
                self?.refreshLanes()
                self?.refreshShape()
            }
        }
    }

    private func shownVideoKey(_ choice: PipTargetChoice?) -> String {
        guard let stage, let choice, stage.pip.hasPicture(choice) else { return "" }
        return stage.bindings.binding(for: choice.slotId).videoKey
    }

    private func refreshLanes() {
        guard let pip = stage?.pip, machine.isSinkAttached else { return }
        pictures.isGroup = pip.isGroup
        pictures.show(pip.shown, videoKey: shownVideoKey(pip.shown))
        pictures.prepare(pip.next, videoKey: shownVideoKey(pip.next))
        pictures.show(page: isWindowUp && pip.shown.isPage ? MeetingViewModel.shared.activitySession.browserPage.surface as? BrowserPageHost : nil)
        overlayState.update(hasPicture: pip.shown.isPage || pictures.shown.hasPicture)
    }

    private func windowChanged(isUp: Bool) {
        isWindowUp = isUp
        refreshLanes()
    }

    private func clearLanes() {
        pictures.clear()
        overlayState.update(hasPicture: false)
    }

    private func pictureChanged(in lane: PipPictureLane) {
        if lane === pictures.shown {
            if stage?.pip.shown.isPage == true { return }
            overlayState.update(hasPicture: lane.hasPicture)
            refreshShape()
        } else if lane.hasPicture {
            stage?.pip.pictureReady(slotId: lane.choice.slotId)
        }
    }

    private func refreshShape() {
        guard controller != nil, let stage, !stage.pip.shown.isEmpty else { return }
        let pip = stage.pip
        var width = Int(pictures.shown.pictureSize.width)
        var height = Int(pictures.shown.pictureSize.height)
        if width == 0 || pictures.shown.choice != pip.shown {
            let known = stage.frameSizes.size(slotId: pip.shown.slotId)
            width = known.width
            height = known.height
        }
        let picture = RendererFrameSize(width: width, height: height)
        pictures.pictureRatio = picture.ratio
        overlayState.update(pictureRatio: picture.ratio)
        let next = PipShapePolicy.shape(showsWholePicture: pip.shown.showsWholePicture, isGroup: pip.isGroup,
                                        pictureWidth: width, pictureHeight: height, current: shape)
        if next == shape { return }
        shape = next
        let shortSide = 720.0
        callViewController?.preferredContentSize = next.ratio >= 1.0 ? CGSize(width: shortSide * next.ratio, height: shortSide)
                                                                   : CGSize(width: shortSide, height: shortSide / next.ratio)
    }

    private func restoreCall() {
        guard let presence else { return }
        presence.handle(.returnToCall, source: .pictureInPicture, presenceSession: snapshot.presenceSession)
    }

    private func makeContent() -> AVPictureInPictureVideoCallViewController {
        let content = AVPictureInPictureVideoCallViewController()
        if let stage { overlayState.attach(stage: stage) }
        overlayState.update(status: PipContentPolicy.status(phase: snapshot.phase, interruption: snapshot.interruption))
        let root = content.view!
        root.backgroundColor = UIColor(HostingTheme.token(DesignTokens.iosInCallStage))
        root.isUserInteractionEnabled = false
        pictures.frame = root.bounds
        pictures.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        pictures.onChange = { [weak self] lane in self?.pictureChanged(in: lane) }
        root.addSubview(pictures)
        let hosting = UIHostingController(rootView: PipOverlayView(state: overlayState))
        hosting.view.backgroundColor = .clear
        hosting.view.isUserInteractionEnabled = false
        hosting.view.frame = root.bounds
        hosting.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        content.addChild(hosting)
        root.addSubview(hosting.view)
        hosting.didMove(toParent: content)
        return content
    }

    var readout: String {
        let target = snapshot.pipTarget
        let model = PipParamsModel(
            presenceSession: snapshot.presenceSession,
            aspect: shape ?? PipAspect.square,
            sourceRect: PipShapePolicy.sourceRect(target, shape: shape ?? PipAspect.square),
            actions: [],
            autoEnterEnabled: controller?.canStartPictureInPictureAutomaticallyFromInline ?? false,
            title: snapshot.title,
            subtitle: PipSubtitleKind.none
        )
        return PipParamsPolicy.readout(model)
    }

    nonisolated func pictureInPictureControllerWillStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        MainActor.assumeIsolated { windowChanged(isUp: true) }
    }

    nonisolated func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        MainActor.assumeIsolated {
            apply(machine.pictureInPictureStarted())
            reportAvailability()
        }
    }

    nonisolated func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController,
                                                failedToStartPictureInPictureWithError error: Error) {
        MainActor.assumeIsolated {
            windowChanged(isUp: false)
            apply(machine.pictureInPictureFailedToStart())
            reportAvailability()
        }
    }

    nonisolated func pictureInPictureControllerWillStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        MainActor.assumeIsolated {
            machine.pictureInPictureWillStop()
        }
    }

    nonisolated func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        MainActor.assumeIsolated {
            windowChanged(isUp: false)
            apply(machine.pictureInPictureStopped())
            MeetingViewModel.shared.setPipStashed(false)
            reportAvailability()
        }
    }

    nonisolated func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController,
                                                restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        MainActor.assumeIsolated {
            apply(machine.restoreRequested())
        }
        completionHandler(true)
    }
}
#endif
