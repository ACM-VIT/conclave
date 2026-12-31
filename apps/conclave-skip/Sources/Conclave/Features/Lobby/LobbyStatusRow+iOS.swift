#if os(iOS) && !SKIP
import SwiftUI

struct LobbyStatusSection: View {
    let premeeting: PremeetingPresenter
    @State private var settled = false

    private static let settleMillis = 300

    var body: some View {
        let row = LobbyStatusPolicy.row(media: premeeting.lobbyMedia,
                                        supportsRationale: PermissionPrimingPolicy.platformSupportsRationale)
        VStack(alignment: .leading, spacing: 0) {
            if let row {
                LobbyStatusRow(model: row, onAction: { perform(row) })
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier(row.kind == .camera ? "lobby.camera.denied" : "")
                    .padding(.top, 8)
            }
        }
        .padding(.horizontal, 20)
        .onChange(of: row) { _, next in
            guard settled, let next else { return }
            EntryStatusAnnouncer.announce(LobbyStatusCopy.text(next))
        }
        .task {
            try? await Task.sleep(for: .milliseconds(Self.settleMillis))
            if Task.isCancelled { return }
            settled = true
        }
    }

    private func perform(_ model: LobbyStatusRowModel) {
        switch model.action {
        case .openSettings:
            premeeting.openSystemSettings()
        case .allow:
            if model.mediaKind == .camera {
                premeeting.setCameraIntent(true)
            } else {
                premeeting.setMicIntent(true)
            }
        case .none:
            break
        }
    }
}

struct LobbyStatusRow: View {
    let model: LobbyStatusRowModel
    let onAction: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        layout {
            Label {
                Text(LobbyStatusCopy.text(model))
                    .font(.footnote)
                    .fixedSize(horizontal: false, vertical: true)
            } icon: {
                Image(systemName: LobbyStatusCopy.symbol(model))
                    .font(.footnote)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(HostingTheme.secondaryText)
            .frame(maxWidth: .infinity, alignment: .leading)
            if model.action != LobbyStatusRowAction.none {
                Button(action: onAction) {
                    Text(LobbyStatusCopy.actionTitle(model.action))
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .tint(HostingTheme.coralText)
                .font(.footnote)
                .accessibilityHint(LobbyStatusCopy.hint(model))
                .accessibilityIdentifier(LobbyStatusCopy.actionIdentifier(model))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(LobbyStatusCopy.identifier(model))
    }
}

enum LobbyStatusCopy {
    static func text(_ model: LobbyStatusRowModel) -> String {
        switch model.kind {
        case .media:
            return model.restricted ? ConclaveStrings.text("Microphone and Camera Restricted")
                : ConclaveStrings.text("No Microphone or Camera Access")
        case .microphone:
            return model.restricted ? ConclaveStrings.text("Microphone Access Is Restricted") : PermissionPrimingCopy.title(.microphone)
        case .camera:
            return model.restricted ? ConclaveStrings.text("Camera Access Is Restricted") : PermissionPrimingCopy.title(.camera)
        }
    }

    static func symbol(_ model: LobbyStatusRowModel) -> String {
        switch model.kind {
        case .camera:
            return PermissionPrimingCopy.symbol(.camera)
        case .microphone, .media:
            return PermissionPrimingCopy.symbol(.microphone)
        }
    }

    static func identifier(_ model: LobbyStatusRowModel) -> String {
        switch model.kind {
        case .media:
            return "lobby.media.permission"
        case .microphone:
            return PermissionPrimingCopy.identifier(.microphone)
        case .camera:
            return PermissionPrimingCopy.identifier(.camera)
        }
    }

    static func actionIdentifier(_ model: LobbyStatusRowModel) -> String {
        let base: String
        switch model.kind {
        case .media:
            base = "lobby.media"
        case .microphone:
            base = "lobby.microphone"
        case .camera:
            base = "lobby.camera"
        }
        return base + "." + model.action.rawValue
    }

    static func actionTitle(_ action: LobbyStatusRowAction) -> String {
        switch action {
        case .openSettings:
            return ConclaveStrings.text("Open Settings")
        case .allow:
            return ConclaveStrings.text("Allow")
        case .none:
            return ""
        }
    }

    static func hint(_ model: LobbyStatusRowModel) -> String {
        switch model.kind {
        case .media:
            return ConclaveStrings.text("Allow microphone and camera access in Settings.")
        case .microphone:
            return PermissionPrimingCopy.body(.microphone, priming: .openSettings)
        case .camera:
            return PermissionPrimingCopy.body(.camera, priming: .openSettings)
        }
    }
}
#endif
