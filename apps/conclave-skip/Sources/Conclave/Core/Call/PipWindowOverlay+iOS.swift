#if os(iOS) && !SKIP
import Observation
import SwiftUI
import UIKit

@MainActor
@Observable
final class PipOverlayState {
    private(set) var status = PipStatus.none
    private(set) var stage: StagePresenter? = nil
    private(set) var hasPicture = false
    private(set) var pictureRatio = 0.0
    private(set) var isStopped = false
    @ObservationIgnored fileprivate var lastContent = PipOverlayContent.none

    func stop() {
        isStopped = true
    }

    func update(status next: PipStatus) {
        if status != next { status = next }
    }

    func update(hasPicture next: Bool) {
        if hasPicture != next { hasPicture = next }
    }

    func update(pictureRatio next: Double) {
        if pictureRatio != next { pictureRatio = next }
    }

    func attach(stage next: StagePresenter) {
        if stage !== next { stage = next }
    }
}

private struct PipOverlayContent {
    let model: PipContentModel
    let avatarSeed: String
    let labelHeight: CGFloat

    static let none = PipOverlayContent(model: PipContentModel(kind: .empty, userId: "", name: "", label: PipLabelModel.none), avatarSeed: "",
                                        labelHeight: 0)
}

struct PipOverlayView: View {
    let state: PipOverlayState

    var body: some View {
        if let stage = state.stage {
            PipStageOverlay(stage: stage, pip: stage.pip, state: state)
        } else {
            Color.clear
        }
    }
}

private struct PipStageOverlay: View {
    let stage: StagePresenter
    let pip: PipWindowPresenter
    let state: PipOverlayState
    @State private var size = CGSize.zero
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        let content = content()
        let model = content.model
        ZStack {
            if model.kind != .picture {
                HostingTheme.token(DesignTokens.iosInCallStage)
            }
            if model.kind == .avatar {
                ConclaveAvatar(identity: ConclaveAvatarIdentity.fromSeed(content.avatarSeed), size: .lobby,
                               diameter: CGFloat(PipContentPolicy.avatarDiameter(windowWidth: Double(size.width), windowHeight: Double(size.height))))
                    .padding(.bottom, model.label.isEmpty ? 0 : content.labelHeight)
            }
            if !model.label.isEmpty {
                PipLabel(model: model.label, height: content.labelHeight)
                    .frame(maxHeight: .infinity, alignment: .bottom)
            }
        }
        .environment(\.colorScheme, .dark)
        .dynamicTypeSize(.large)
        .onGeometryChange(for: CGSize.self) { proxy in proxy.size } action: { next in
            if next == size { return }
            size = next
            pip.setWindow(shortSidePixels: Double(min(next.width, next.height) * displayScale))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(PipCopy.description(model))
        .accessibilityValue(PipCopy.state(model.label))
    }

    private func content() -> PipOverlayContent {
        if state.isStopped { return state.lastContent }
        let choice = pip.shown
        let person = choice.isEmpty || choice.isPage ? nil : stage.tileChrome.entry(for: choice.userId).model
        let model = PipContentPolicy.content(choice: choice, person: person?.displayName ?? "", page: pip.page, hasPicture: state.hasPicture,
                                             isGroup: pip.isGroup, isYouMuted: pip.isYouMuted, asking: pip.asking, status: state.status,
                                             windowWidth: Double(size.width))
        let labelHeight = PipStageLayoutPolicy.labelHeight(choice, pictureRatio: state.pictureRatio, width: Double(size.width),
                                                           height: Double(size.height))
        let next = PipOverlayContent(model: model, avatarSeed: person?.avatarSeed ?? model.name, labelHeight: CGFloat(labelHeight))
        state.lastContent = next
        return next
    }
}

private struct PipLabel: View {
    let model: PipLabelModel
    let height: CGFloat

    var body: some View {
        ViewThatFits(in: .horizontal) {
            if model.saysYou { line(PipCopy.title(model), saysYou: true) }
            line(PipCopy.title(model), saysYou: false)
            line(PipCopy.shortTitle(model), saysYou: false)
        }
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(HostingTheme.token(DesignTokens.iosInCallText))
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity)
        .frame(height: height)
        .background(HostingTheme.token(DesignTokens.iosInCallStage))
    }

    private func line(_ title: String?, saysYou: Bool) -> some View {
        HStack(spacing: 6) {
            if let title {
                Text(title)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            Spacer(minLength: 0)
            if model.showsYouAreMuted {
                HStack(spacing: 3) {
                    Image(systemName: ConclaveSymbols.micSlashFill)
                        .font(.system(size: 11, weight: .semibold))
                    if saysYou { Text(ConclaveStrings.text("You")) }
                }
                .fixedSize()
            }
        }
    }
}

private enum PipCopy {
    static func title(_ model: PipLabelModel) -> String? {
        text(model, model.title)
    }

    static func shortTitle(_ model: PipLabelModel) -> String? {
        text(model, model.shortTitle)
    }

    private static func text(_ model: PipLabelModel, _ kind: PipTitleKind) -> String? {
        switch model.status {
        case .reconnecting: return ConclaveStrings.text("Reconnecting")
        case .onHold: return ConclaveStrings.text("On hold")
        case .audioPaused: return ConclaveStrings.text("Audio paused")
        case .none: break
        }
        switch kind {
        case .none: return nil
        case .person: return model.name
        case .presenter: return ConclaveStrings.format("%@ is presenting", model.name)
        case .pageSharer: return ConclaveStrings.format("Shared by %@", model.name)
        case .yourPage: return ConclaveStrings.text("You’re sharing")
        case .alone: return ConclaveStrings.text("Just you")
        case .asking: return ConclaveStrings.format("%@ wants to join", model.name)
        case .askingMany: return ConclaveStrings.format("%lld waiting to join", model.count)
        case .waiting: return ConclaveStrings.format("%lld waiting", model.count)
        }
    }

    static func description(_ model: PipContentModel) -> String {
        if let title = title(model.label), model.label.title != .person { return title }
        return model.kind == .picture ? ConclaveStrings.format("Video of %@", model.name) : model.name
    }

    static func state(_ model: PipLabelModel) -> String {
        model.showsYouAreMuted ? ConclaveStrings.text("You") + ", " + ConclaveStrings.text("Muted") : ""
    }
}
#endif
