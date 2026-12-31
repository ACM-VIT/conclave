#if os(iOS) && !SKIP
import AVFoundation
import SwiftUI
import UIKit
#if canImport(WebRTC)
import WebRTC
#endif

private struct SettingsPresentationIDKey: EnvironmentKey {
    static let defaultValue = 0
}

extension EnvironmentValues {
    var settingsPresentationID: Int {
        get { self[SettingsPresentationIDKey.self] }
        set { self[SettingsPresentationIDKey.self] = newValue }
    }
}

struct SettingsLivePreviewCard: View {
    let settings: SettingsPresenter
    @Environment(\.settingsPresentationID) private var presentationID
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let video = settings.video
        SettingsLivePreviewContent(settings: settings, video: video, presentationID: presentationID)
            .aspectRatio(4.0 / 3.0, contentMode: .fit)
            .frame(maxWidth: .infinity)
            .background(HostingTheme.token(DesignTokens.iosInCallTile))
            .clipShape(RoundedRectangle(cornerRadius: CGFloat(DesignTokens.radiusTile), style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: CGFloat(DesignTokens.radiusTile), style: .continuous)
                    .strokeBorder(HostingTheme.inCallBorder, lineWidth: 1)
            )
            .conclaveInCallRegion()
            .padding(16)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(ConclaveStrings.text("Camera Preview"))
            .accessibilityValue(SettingsPreviewCardText.value(video))
            .modifier(SettingsPreviewCardActions(settings: settings, video: video))
            .accessibilityIdentifier("settings.preview.card")
            .task {

                settings.previewCardVisible(true)
                await SettingsTaskLifetime.waitForCancellation()
                settings.previewCardVisible(false)
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .background { settings.previewSceneBackgrounded() }
            }
    }
}

private struct SettingsPreviewCardActions: ViewModifier {
    let settings: SettingsPresenter
    let video: SettingsVideo

    func body(content: Content) -> some View {
        if video.canStartPreview {
            content.accessibilityAction(named: Text(ConclaveStrings.text("Start Preview"))) { settings.startPreview() }
        } else if SettingsPreviewPolicy.canStop(state: video.preview) {
            content.accessibilityAction(named: Text(ConclaveStrings.text("Stop Preview"))) { settings.stopPreview() }
        } else {
            content
        }
    }
}

enum SettingsPreviewCardText {

    static func value(_ video: SettingsVideo) -> String {
        if let reason = SettingsCopy.previewReason(video.previewReason) { return reason }
        if let status = SettingsCopy.previewStatus(video.preview) { return status }
        return ConclaveStrings.text("Camera Off")
    }
}

private struct SettingsLivePreviewContent: View {
    let settings: SettingsPresenter
    let video: SettingsVideo
    let presentationID: Int

    private var surfaceMode: SettingsPreviewSurfaceMode {
        guard settings.usesLiveRenderers else { return .none }
        switch video.preview {
        case .live, .interrupted, .starting: return .local
        case .published: return .published
        case .off, .unavailable, .blocked: return .none
        }
    }

    var body: some View {
        let isFront = video.cameraFacing == "front"
        let isFlipped = surfaceMode == .local
            ? LocalVideoMirrorPolicy.flipsSystemPreview(isFront: isFront, preference: video.mirrorsSelfView)
            : LocalVideoMirrorPolicy.mirrors(isFront: isFront, preference: video.mirrorsSelfView)
        ZStack {
            if surfaceMode != .none {
                SettingsPreviewSurface(key: presentationID, mode: surfaceMode, isFlipped: isFlipped,
                                       sessionId: video.previewSessionId)
                    .accessibilityHidden(true)
                    .accessibilityIgnoresInvertColors()
            } else if video.preview != .blocked {
                SettingsPreviewIdle(video: video)
            }
            if video.preview == .starting {
                ProgressView()
                    .tint(HostingTheme.token(DesignTokens.iosInCallText))
            }
            if video.preview == .interrupted {
                SettingsPreviewCaption(text: ConclaveStrings.text("Camera paused"))
                    .accessibilityIdentifier("settings.preview.paused")
            }
            if video.preview == .blocked {
                SettingsPreviewBlocked(settings: settings)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay(alignment: .topLeading) {
            if let status = SettingsCopy.previewStatus(video.preview) {
                SettingsPreviewCaption(text: status)
                    .padding(12)
                    .accessibilityIdentifier("settings.preview.status")
            }
        }
        .overlay(alignment: .bottomTrailing) {
            SettingsPreviewButton(settings: settings, video: video)
                .padding(12)
        }
    }
}

private struct SettingsPreviewIdle: View {
    let video: SettingsVideo

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: video.isAudioOnly || video.preview == .unavailable ? ConclaveSymbols.videoSlashFill : ConclaveSymbols.videoFill)
                .font(.title2)
                .foregroundStyle(HostingTheme.inCallTextSecondary)
                .accessibilityHidden(true)
            if video.preview == .unavailable {
                Text(ConclaveStrings.text("Camera unavailable"))
                    .font(.footnote)
                    .foregroundStyle(HostingTheme.inCallTextSecondary)
                    .multilineTextAlignment(.center)
            }
            if video.isAudioOnly, let reason = SettingsCopy.reason(SettingsReason.audioOnly) {
                Text(reason)
                    .font(.footnote)
                    .foregroundStyle(HostingTheme.inCallTextSecondary)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(.horizontal, 24)
    }
}

private struct SettingsPreviewCaption: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(HostingTheme.token(DesignTokens.iosInCallText))
            .lineLimit(2)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Capsule().fill(HostingTheme.inCallLabelScrim))
    }
}

private struct SettingsPreviewBlocked: View {
    let settings: SettingsPresenter

    var body: some View {
        VStack(spacing: 10) {
            Text(ConclaveStrings.text("Camera access is off"))
                .font(.subheadline)
                .foregroundStyle(HostingTheme.token(DesignTokens.iosInCallText))
                .multilineTextAlignment(.center)
            Button(ConclaveStrings.text("Open Settings")) {
                settings.openCameraSettings()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(HostingTheme.inCallCoralText)
            .frame(minHeight: 44)
            .accessibilityIdentifier("settings.preview.openSettings")
        }
        .padding(.horizontal, 24)
    }
}

private struct SettingsPreviewButton: View {
    let settings: SettingsPresenter
    let video: SettingsVideo

    var body: some View {
        let stopping = SettingsPreviewPolicy.canStop(state: video.preview)
        let offersStart = !stopping && video.preview != .published && video.preview != .blocked
        if stopping || offersStart {
            Button {
                if stopping { settings.stopPreview() } else { settings.startPreview() }
            } label: {
                Text(stopping ? ConclaveStrings.text("Stop Preview") : ConclaveStrings.text("Start Preview"))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(HostingTheme.token(DesignTokens.iosInCallText))
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .background(Capsule().fill(HostingTheme.inCallLabelScrim))
                    .overlay(Capsule().strokeBorder(HostingTheme.inCallBorder, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .disabled(!stopping && !video.canStartPreview)
            .accessibilityIdentifier(stopping ? "settings.preview.stop" : "settings.preview.start")
        }
    }
}

enum SettingsPreviewSurfaceMode: Equatable {
    case none, local, published
}

@MainActor
final class SettingsPreviewRendererCache {
    static let shared = SettingsPreviewRendererCache()

    private var key = -1
    private var host: SettingsPreviewHostView?

    private(set) var creationCount = 0

    func hostView(for presentationID: Int) -> SettingsPreviewHostView {
        if let host, key == presentationID { return host }
        host?.detach()
        let made = SettingsPreviewHostView()
        creationCount += 1
        key = presentationID
        host = made
        return made
    }

    func release(presentationID: Int) {
        guard key == presentationID else { return }
        host?.detach()
        host?.removeFromSuperview()
        host = nil
        key = -1
    }
}

final class SettingsPreviewHostView: UIView {
    private let previewView = SettingsPreviewLayerView()
    #if canImport(WebRTC)
    private let trackView = RTCMTLVideoView()
    private weak var attachedTrack: RTCVideoTrack?
    #endif
    private var mode = SettingsPreviewSurfaceMode.none

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(HostingTheme.token(DesignTokens.iosInCallTile))
        clipsToBounds = true
        isUserInteractionEnabled = false
        previewView.frame = bounds
        previewView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(previewView)
        #if canImport(WebRTC)
        trackView.videoContentMode = .scaleAspectFill
        trackView.frame = bounds
        trackView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        trackView.isHidden = true
        addSubview(trackView)
        #endif
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    @MainActor
    func apply(mode next: SettingsPreviewSurfaceMode, isFlipped: Bool) {
        mode = next
        let transform = isFlipped ? CGAffineTransform(scaleX: -1, y: 1) : .identity
        switch next {
        case .local:
            detachTrack()
            previewView.isHidden = false
            if previewView.hold(LocalPreviewController.shared.settingsLayer) {
                LocalPreviewController.shared.showInSettings()
            }
            if previewView.transform != transform { previewView.transform = transform }
        case .published:
            hidePreview()
            previewView.isHidden = true
            attachSentTrack(transform: transform)
        case .none:
            detach()
        }
    }

    @MainActor
    func detach() {
        hidePreview()
        detachTrack()
    }

    @MainActor
    private func hidePreview() {
        guard previewView.release(LocalPreviewController.shared.settingsLayer) else { return }
        LocalPreviewController.shared.hideFromSettings()
    }

    @MainActor
    private func attachSentTrack(transform: CGAffineTransform) {
        #if canImport(WebRTC)
        let track = MeetingViewModel.shared.webRTCClient.getLocalVideoTrack()
        if attachedTrack !== track {
            attachedTrack?.remove(trackView)
            attachedTrack = track
            track?.add(trackView)
        }
        trackView.isHidden = track == nil
        if trackView.transform != transform { trackView.transform = transform }
        #endif
    }

    @MainActor
    private func detachTrack() {
        #if canImport(WebRTC)
        attachedTrack?.remove(trackView)
        attachedTrack = nil
        trackView.isHidden = true
        #endif
    }
}

final class SettingsPreviewLayerView: UIView {
    private weak var held: CALayer?

    func hold(_ preview: AVCaptureVideoPreviewLayer) -> Bool {
        guard preview.superlayer !== layer else { return false }
        preview.videoGravity = .resizeAspectFill
        layer.addSublayer(preview)
        held = preview
        setNeedsLayout()
        return true
    }

    func release(_ preview: CALayer) -> Bool {
        guard preview.superlayer === layer else { return false }
        preview.removeFromSuperlayer()
        held = nil
        return true
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        held?.frame = bounds
        CATransaction.commit()
    }
}

final class SettingsPreviewContainerView: UIView {
    private(set) var host: SettingsPreviewHostView?

    func embed(_ next: SettingsPreviewHostView) {
        next.removeFromSuperview()
        next.frame = bounds
        next.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(next)
        host = next
    }

    func releaseHost() {
        host?.removeFromSuperview()
        host = nil
    }
}

struct SettingsPreviewSurface: UIViewRepresentable {
    let key: Int
    let mode: SettingsPreviewSurfaceMode
    let isFlipped: Bool

    let sessionId: Int

    func makeUIView(context: Context) -> SettingsPreviewContainerView {
        let container = SettingsPreviewContainerView()
        container.backgroundColor = UIColor(HostingTheme.token(DesignTokens.iosInCallTile))
        container.clipsToBounds = true
        let host = SettingsPreviewRendererCache.shared.hostView(for: key)
        container.embed(host)
        host.apply(mode: mode, isFlipped: isFlipped)
        return container
    }

    func updateUIView(_ uiView: SettingsPreviewContainerView, context: Context) {
        uiView.host?.apply(mode: mode, isFlipped: isFlipped)
    }

    static func dismantleUIView(_ uiView: SettingsPreviewContainerView, coordinator: ()) {
        uiView.host?.detach()
        uiView.releaseHost()
    }
}
#endif
