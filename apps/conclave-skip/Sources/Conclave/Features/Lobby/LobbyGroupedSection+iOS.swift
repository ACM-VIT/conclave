#if os(iOS) && !SKIP
import AVKit
import SwiftUI

struct LobbyGroupedSection<Content: View>: View {
    let footer: String
    let footerIdentifier: String
    @ViewBuilder let content: () -> Content

    init(footer: String = "", footerIdentifier: String = "", @ViewBuilder content: @escaping () -> Content) {
        self.footer = footer
        self.footerIdentifier = footerIdentifier
        self.content = content
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(spacing: 0) {
                content()
            }
            .foregroundStyle(HostingTheme.text)
            .conclaveCard()
            if !footer.isEmpty {
                Text(footer)
                    .font(.footnote)
                    .foregroundStyle(HostingTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 16)
                    .accessibilityIdentifier(footerIdentifier)
            }
        }
        .padding(.horizontal, 20)
    }
}

struct LobbyGroupedRow<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.vertical, 4)
    }
}

struct LobbyDetailRow<Accessory: View>: View {
    let title: String
    let value: String
    var truncation: Text.TruncationMode? = nil
    @ViewBuilder let accessory: () -> Accessory
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        LobbyGroupedRow {
            HStack(spacing: 8) {
                layout {
                    Text(title)
                        .layoutPriority(1)
                    Text(value)
                        .foregroundStyle(HostingTheme.secondaryText)
                        .multilineTextAlignment(stacked ? .leading : .trailing)
                        .lineLimit(truncation == nil ? nil : 1)
                        .truncationMode(truncation ?? .tail)
                        .frame(maxWidth: .infinity, alignment: stacked ? .leading : .trailing)
                }
                .accessibilityElement(children: .combine)
                accessory()
            }
        }
    }
}

struct LobbyAudioRouteRow: View {
    let premeeting: PremeetingPresenter

    var body: some View {
        let audio = premeeting.lobbyAudio
        LobbyDetailRow(title: ConclaveStrings.text("Audio"),
                       value: LobbyAudioCopy.routeName(kind: audio?.routeKind ?? "", name: audio?.routeName ?? "")) {
            LobbyRoutePicker(onDismiss: { premeeting.routePickerDidDismiss() })
                .frame(width: 44, height: 44)
                .padding(.horizontal, -10)
                .accessibilityIdentifier("lobby.audio.picker")
        }
        .accessibilityIdentifier("lobby.audio")
    }
}

struct LobbyMicrophoneInputRow: View {
    let premeeting: PremeetingPresenter

    private var selection: Binding<String> {
        Binding(get: { premeeting.lobbyAudio?.currentInputId ?? "" },
                set: { premeeting.selectAudioInput(id: $0) })
    }

    var body: some View {
        let inputs = premeeting.lobbyAudio?.inputs ?? []
        LobbyGroupedRow {
            Picker(ConclaveStrings.text("Microphone"), selection: selection) {
                ForEach(inputs) { input in
                    Text(input.name).tag(input.id)
                }
            }
            .pickerStyle(.menu)
            .tint(HostingTheme.coralText)
        }
        .accessibilityIdentifier("lobby.microphone")
    }
}

enum LobbyAudioCopy {

    static func routeName(kind: String, name: String) -> String {
        if !name.isEmpty { return name }
        switch AudioRouteKind(rawValue: kind) ?? AudioRouteKind.unknown {
        case .receiver:
            return ConclaveStrings.text("iPhone")
        case .speaker:
            return ConclaveStrings.text("Speaker")
        default:
            return ""
        }
    }
}

private struct LobbyRoutePicker: UIViewRepresentable {
    let onDismiss: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onDismiss: onDismiss)
    }

    func makeUIView(context: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.prioritizesVideoDevices = false
        view.tintColor = UIColor(HostingTheme.secondaryText)
        view.activeTintColor = UIColor(HostingTheme.coralText)
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {
        context.coordinator.onDismiss = onDismiss
    }

    final class Coordinator: NSObject, AVRoutePickerViewDelegate {
        var onDismiss: () -> Void

        init(onDismiss: @escaping () -> Void) {
            self.onDismiss = onDismiss
        }

        func routePickerViewDidEndPresentingRoutes(_ routePickerView: AVRoutePickerView) {
            onDismiss()
        }
    }
}
#endif
