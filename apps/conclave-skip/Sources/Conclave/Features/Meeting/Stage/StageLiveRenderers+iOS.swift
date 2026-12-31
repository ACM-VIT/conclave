#if os(iOS) && !SKIP
import SwiftUI
#if canImport(WebRTC)
import UIKit
import WebRTC
#endif

struct StageLiveVideo: View {
    let slotId: String
    let userId: String
    let isLocal: Bool
    let isShare: Bool
    let videoKey: String
    let fit: StageVideoFit
    let isMirrored: Bool
    let avatarSeed: String
    let isSpotlight: Bool
    let picture: TilePicture?

    var body: some View {
        surface
            .overlay {
                if let picture, picture.isWaiting {
                    TileAvatarCover(avatarSeed: avatarSeed, isSpotlight: isSpotlight)
                }
            }
    }

    @ViewBuilder
    private var surface: some View {
        #if canImport(WebRTC)
        if !isLocal, !isShare, !videoKey.isEmpty,
           let wrapper = MeetingViewModel.shared.webRTCClient.remoteVideoTrack(forUserId: userId) {
            StageLiveRemoteVideo(wrapper: wrapper, slotId: slotId, fit: fit, avatarSeed: avatarSeed, isSpotlight: isSpotlight,
                                 picture: picture)
        } else {
            StageVideoSurface(track: StageLiveTracks.track(userId: userId, isLocal: isLocal, isShare: isShare, videoKey: videoKey),
                              fit: fit, isMirrored: isMirrored, slotId: slotId, picture: picture, turn: picture?.turn ?? 0)
        }
        #else
        Color.clear
        #endif
    }
}

struct TileAvatarCover: View {
    let avatarSeed: String
    let isSpotlight: Bool

    var body: some View {
        GeometryReader { proxy in
            let density = TileChromePolicy.density(width: Double(proxy.size.width), height: Double(proxy.size.height),
                                                   isSpotlight: isSpotlight)
            ZStack {
                HostingTheme.token(DesignTokens.iosInCallTile)
                ConclaveAvatar(identity: ConclaveAvatarIdentity.fromSeed(avatarSeed), size: .tile,
                               diameter: CGFloat(TileChromePolicy.avatarSize(density)))
            }
        }
    }
}

#if canImport(WebRTC)
private struct StageLiveRemoteVideo: View {
    @ObservedObject var wrapper: VideoTrackWrapper
    let slotId: String
    let fit: StageVideoFit
    let avatarSeed: String
    let isSpotlight: Bool
    let picture: TilePicture?

    var body: some View {
        ZStack {
            StageVideoSurface(track: wrapper.rtcVideoTrack, fit: fit, isMirrored: false, slotId: slotId, picture: picture,
                              turn: picture?.turn ?? 0)
            if !wrapper.isReceivingFrames {
                TileAvatarCover(avatarSeed: avatarSeed, isSpotlight: isSpotlight)
            }
        }
    }
}

enum StageLiveTracks {

    @MainActor
    static func track(userId: String, isLocal: Bool, isShare: Bool, videoKey: String) -> RTCVideoTrack? {
        if videoKey.isEmpty { return nil }
        let client = MeetingViewModel.shared.webRTCClient
        if isLocal && !isShare {
            return client.getLocalVideoTrack()
        }
        let consumerUserId = isShare ? userId + "-screen" : userId
        return client.remoteVideoTrack(forUserId: consumerUserId)?.rtcVideoTrack
    }
}

struct StageVideoSurface: UIViewRepresentable {
    let track: RTCVideoTrack?
    let fit: StageVideoFit
    let isMirrored: Bool

    var slotId: String = ""
    var picture: TilePicture? = nil
    var turn = 0

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> RTCMTLVideoView {
        let view = RTCMTLVideoView()
        view.backgroundColor = UIColor(HostingTheme.token(DesignTokens.iosInCallStage))
        view.clipsToBounds = true
        view.isUserInteractionEnabled = false
        view.accessibilityIgnoresInvertColors = true
        apply(to: view)

        view.delegate = context.coordinator.sizes
        context.coordinator.sizes.configure(slotId: slotId, store: context.environment.rendererFrameSizes)
        context.coordinator.attach(track: track, to: view, picture: picture, turn: turn)
        return view
    }

    func updateUIView(_ uiView: RTCMTLVideoView, context: Context) {
        context.coordinator.attach(track: track, to: uiView, picture: picture, turn: turn)
        context.coordinator.sizes.configure(slotId: slotId, store: context.environment.rendererFrameSizes)
        apply(to: uiView)
    }

    static func dismantleUIView(_ uiView: RTCMTLVideoView, coordinator: Coordinator) {
        coordinator.attach(track: nil, to: uiView, picture: nil, turn: 0)
        coordinator.sizes.detach()
    }

    private func apply(to view: RTCMTLVideoView) {
        let mode: UIView.ContentMode = fit == StageVideoFit.fit ? .scaleAspectFit : .scaleAspectFill
        if view.videoContentMode != mode { view.videoContentMode = mode }
        let transform = isMirrored ? CGAffineTransform(scaleX: -1, y: 1) : .identity
        if view.transform != transform { view.transform = transform }
    }

    @MainActor
    final class Coordinator {
        weak var attachedTrack: RTCVideoTrack?

        let sizes = RendererFrameSizeObserver()
        private let firstPicture = FirstPictureWatch()
        private weak var picture: TilePicture?
        private var turn = 0
        private var attachment = 0

        func attach(track: RTCVideoTrack?, to view: RTCMTLVideoView, picture: TilePicture?, turn: Int) {
            if attachedTrack === track && self.picture === picture && self.turn == turn { return }
            attachedTrack?.remove(view)
            attachedTrack = track
            self.picture = picture
            self.turn = turn
            attachment += 1
            let current = attachment
            firstPicture.stop()
            sizes.onPictureSize = nil
            if track != nil, let picture, picture.isWaiting {
                DispatchQueue.main.async { [weak self, weak picture] in
                    guard let self, self.attachment == current else { return }
                    self.firstPicture.start { picture?.drawn(inTurn: turn) }
                    self.sizes.onPictureSize = { [firstPicture = self.firstPicture] in firstPicture.pictureArrived() }
                }
            }
            track?.add(view)
        }
    }
}

@MainActor
final class FirstPictureWatch: NSObject {
    private static let framesPerSecond = 30
    private static let framesUntilOnScreen = 3

    private var onScreen: (@MainActor () -> Void)?
    private var link: CADisplayLink?
    private var framesLeft = 0

    func start(_ onScreen: @escaping @MainActor () -> Void) {
        stop()
        self.onScreen = onScreen
    }

    func pictureArrived() {
        if onScreen == nil || link != nil { return }
        framesLeft = Self.framesUntilOnScreen
        let next = CADisplayLink(target: self, selector: #selector(step))
        next.preferredFramesPerSecond = Self.framesPerSecond
        next.add(to: .main, forMode: .common)
        link = next
    }

    func stop() {
        link?.invalidate()
        link = nil
        onScreen = nil
    }

    @objc private func step() {
        framesLeft -= 1
        if framesLeft > 0 { return }
        let shown = onScreen
        stop()
        shown?()
    }
}
#endif
#endif
