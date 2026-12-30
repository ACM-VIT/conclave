#if os(iOS) && !SKIP
import SwiftUI
import UIKit

private struct RendererFrameSizesKey: EnvironmentKey {
    static let defaultValue: RendererFrameSizeStore? = nil
}

extension EnvironmentValues {

    var rendererFrameSizes: RendererFrameSizeStore? {
        get { self[RendererFrameSizesKey.self] }
        set { self[RendererFrameSizesKey.self] = newValue }
    }
}

@MainActor
final class StagePipAnchorRegistry {
    static let shared = StagePipAnchorRegistry()

    private(set) weak var view: UIView?

    private(set) var createdCount = 0

    func register(_ anchor: UIView) {
        if view === anchor { return }
        view = anchor
        createdCount += 1

        VideoCallPictureInPicture.shared.anchorDidChange()
    }

    func unregister(_ anchor: UIView) {
        if view === anchor {
            view = nil
            VideoCallPictureInPicture.shared.anchorDidChange()
        }
    }
}

struct StagePipAnchor: View {
    let stage: StagePresenter
    @State private var size: CGSize = .zero
    @Environment(\.layoutDirection) private var layoutDirection

    var body: some View {
        let start = startRect()
        Color.clear
            .overlay(alignment: .topLeading) {
                StagePipAnchorView()
                    .frame(width: max(1, start.width), height: max(1, start.height))
                    .offset(x: start.minX, y: start.minY)
            }

            .environment(\.layoutDirection, .leftToRight)
            .onGeometryChange(for: CGSize.self) { proxy in proxy.size } action: { next in
                if next != size { size = next }
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private func startRect() -> CGRect {
        let choice = stage.pipTarget
        _ = stage.frameSizes.revision
        let picture = stage.frameSizes.size(slotId: choice.slotId)
        guard let tile = PipTargetPolicy.frame(choice: choice, frames: stage.currentFrames(), canvasWidth: Double(size.width),
                                               originX: 0, originY: 0, scale: 1, isRightToLeft: layoutDirection == .rightToLeft,
                                               frameSize: picture, isGroup: stage.pip.isGroup) else { return .zero }
        if stage.pip.isGroup && !tile.showsWholePicture {
            return CGRect(x: tile.left, y: tile.top, width: tile.right - tile.left, height: tile.bottom - tile.top)
        }
        let shape = PipShapePolicy.shape(showsWholePicture: tile.showsWholePicture, isGroup: stage.pip.isGroup, pictureWidth: picture.width,
                                         pictureHeight: picture.height, current: nil)
        guard let cut = PipShapePolicy.sourceRect(tile, shape: shape) else { return .zero }
        return CGRect(x: cut.left, y: cut.top, width: cut.right - cut.left, height: cut.bottom - cut.top)
    }
}

struct StagePipAnchorView: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView {
        let view = UIView(frame: .zero)
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        view.accessibilityIdentifier = "stage.pipAnchor"
        StagePipAnchorRegistry.shared.register(view)
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {}

    static func dismantleUIView(_ uiView: UIView, coordinator: ()) {
        StagePipAnchorRegistry.shared.unregister(uiView)
    }
}
#endif
