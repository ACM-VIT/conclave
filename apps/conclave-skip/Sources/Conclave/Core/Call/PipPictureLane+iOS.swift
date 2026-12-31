#if os(iOS) && !SKIP
import Combine
import UIKit
#if canImport(WebRTC)
import WebRTC
#endif

final class PipPictureStack: UIView {
    private(set) var shown = PipPictureLane()
    private(set) var upcoming = PipPictureLane()
    private let pageArea = UIView()
    private weak var page: BrowserPageHost?

    var isGroup = false { didSet { if isGroup != oldValue { setNeedsLayout() } } }
    var pictureRatio = 0.0 { didSet { if pictureRatio != oldValue { setNeedsLayout() } } }
    var onChange: ((PipPictureLane) -> Void)? = nil

    override var frame: CGRect { didSet { if frame.size != oldValue.size { layoutIfNeeded() } } }
    override var bounds: CGRect { didSet { if bounds.size != oldValue.size { layoutIfNeeded() } } }

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        clipsToBounds = true
        for lane in [upcoming, shown] {
            addSubview(lane.view)
            lane.onChange = { [weak self, unowned lane] in self?.onChange?(lane) }
        }
        pageArea.isHidden = true
        addSubview(pageArea)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError()
    }

    func show(_ choice: PipTargetChoice, videoKey: String) {
        if !choice.isEmpty && upcoming.choice == choice && shown.choice != choice {
            let leaving = shown
            shown = upcoming
            upcoming = leaving
            sendSubviewToBack(leaving.view)
        }
        shown.show(choice, videoKey: videoKey)
        setNeedsLayout()
    }

    func prepare(_ choice: PipTargetChoice, videoKey: String) {
        upcoming.show(choice, videoKey: videoKey)
        setNeedsLayout()
    }

    func hold(page next: BrowserPageHost?, isShown: Bool) {
        if page !== next { page?.returnHome() }
        page = next
        pageArea.isHidden = next == nil
        pageArea.alpha = isShown ? 1 : 0
        next?.float(in: pageArea)
    }

    func layOutInPresentShape() {
        UIView.performWithoutAnimation { layoutIfNeeded() }
        CATransaction.flush()
    }

    func clear() {
        shown.clear()
        upcoming.clear()
        hold(page: nil, isShown: false)
    }

    func stop() {
        shown.stop()
        upcoming.stop()
        hold(page: nil, isShown: false)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        for lane in [shown, upcoming] {
            let height = pictureHeight(lane.choice, ratio: lane === shown ? pictureRatio : 0)
            lane.view.bounds = CGRect(x: 0, y: 0, width: bounds.width, height: height)
            lane.view.center = CGPoint(x: bounds.midX, y: height / 2)
        }
        pageArea.frame = CGRect(x: 0, y: 0, width: bounds.width, height: pictureHeight(shown.choice, ratio: pictureRatio))
    }

    private func pictureHeight(_ choice: PipTargetChoice, ratio: Double) -> CGFloat {
        CGFloat(PipStageLayoutPolicy.pictureHeight(choice, isGroup: isGroup, pictureRatio: ratio, width: Double(bounds.width),
                                                   height: Double(bounds.height)))
    }
}

@MainActor
final class PipPictureLane {
    let view = SampleBufferVideoCallView()
    private(set) var choice = PipTargetChoice.none
    private(set) var videoKey = ""
    private(set) var pictureSize = CGSize.zero
    private(set) var isReceiving = true

    var onChange: (() -> Void)? = nil

    #if canImport(WebRTC)
    private lazy var sink = PipVideoTrackSink(renderer: PipSampleBufferRenderer(view: view))
    #endif
    private var receiving: AnyCancellable? = nil

    var hasPicture: Bool { pictureSize != .zero && isReceiving }

    func show(_ next: PipTargetChoice, videoKey: String) {
        #if canImport(WebRTC)
        self.videoKey = videoKey
        let track = StageLiveTracks.track(userId: next.userId, isLocal: next.isLocal, isShare: next.isShare, videoKey: videoKey)
        if choice == next && sink.track === track { return }
        forget()
        choice = next
        guard let track else { return }
        view.setFitsWholeFrame(next.isShare)
        view.setMirrored(next.isLocal && LocalVideoMirrorPolicy.mirrors(
            isFront: MeetingViewModel.shared.webRTCClient.currentCameraFacing == .front,
            preference: LocalVideoMirrorPreference.shared.isOn))
        sink.renderer.onPicture = { [weak self] size in self?.pictureArrived(size) }
        sink.attach(track)
        if !next.isLocal && !next.isShare { followReceiving(next.userId) }
        #endif
    }

    func clear() {
        forget()
        choice = PipTargetChoice.none
    }

    func stop() {
        onChange = nil
        receiving = nil
        #if canImport(WebRTC)
        sink.detach()
        #endif
    }

    private func forget() {
        receiving = nil
        isReceiving = true
        pictureSize = .zero
        view.setPictureRatio(0)
        #if canImport(WebRTC)
        sink.detach()
        sink.renderer.startOver()
        #endif
        view.clear()
    }

    private func pictureArrived(_ size: CGSize) {
        #if canImport(WebRTC)
        guard sink.isAttached else { return }
        #endif
        if size == pictureSize { return }
        pictureSize = size
        if size.height > 0 { view.setPictureRatio(size.width / size.height) }
        onChange?()
    }

    #if canImport(WebRTC)
    private func followReceiving(_ userId: String) {
        guard let wrapper = MeetingViewModel.shared.webRTCClient.remoteVideoTrack(forUserId: userId) else { return }
        isReceiving = wrapper.isReceivingFrames
        receiving = wrapper.$isReceivingFrames.removeDuplicates().sink { [weak self] value in
            MainActor.assumeIsolated {
                guard let self, self.isReceiving != value else { return }
                self.isReceiving = value
                self.onChange?()
            }
        }
    }
    #endif
}
#endif
