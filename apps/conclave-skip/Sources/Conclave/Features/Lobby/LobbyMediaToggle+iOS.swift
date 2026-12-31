#if os(iOS) && !SKIP
import SwiftUI

struct LobbyMediaToggle: View {
    let title: String
    let value: String
    let systemImage: String
    let state: ConclaveControlState
    var isEnabled = true
    var inputLabels: [String] = []
    var feedback: FeedbackKind? = nil
    let identifier: String
    let action: () -> Void
    @State private var taps = 0
    @State private var tappedKind = FeedbackKind.none
    @ScaledMetric(relativeTo: .body) private var diameter: CGFloat = 50

    private var fill: Color {
        switch state {
        case .off:
            return HostingTheme.token(DesignTokens.iosAppMediaOff)
        case .engaged:
            return HostingTheme.token(DesignTokens.iosInCallControlOff)
        default:
            return HostingTheme.token(DesignTokens.iosInCallSurfaceRaised)
        }
    }

    var body: some View {
        Button {
            if let feedback {
                tappedKind = feedback
                taps += 1
            }
            action()
        } label: {
            Image(systemName: systemImage)
                .font(.title3)
                .symbolRenderingMode(.monochrome)
                .foregroundStyle(HostingTheme.token(state == .engaged ? DesignTokens.iosInCallOnControlOff : DesignTokens.neutralWhite))
                .frame(width: min(diameter, 64), height: min(diameter, 64))
        }
        .buttonStyle(LobbyMediaToggleStyle(fill: fill))
        .disabled(!isEnabled)
        .opacity(isEnabled ? 1 : HostingTheme.disabledOpacity)
        .conclaveGestureFeedback(tappedKind, trigger: taps)
        .accessibilityLabel(title)
        .accessibilityValue(value)
        .accessibilityAddTraits(.isToggle)
        .accessibilityInputLabels(inputLabels.isEmpty ? [title] : inputLabels)
        .accessibilityShowsLargeContentViewer { Label(title, systemImage: systemImage) }
        .accessibilityIdentifier(identifier)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}

private struct LobbyMediaToggleStyle: ButtonStyle {
    let fill: Color

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(fill, in: Circle())
            .overlay {
                Circle()
                    .fill(HostingTheme.token(DesignTokens.neutralBlack))
                    .opacity(configuration.isPressed ? 0.2 : 0)
            }
            .contentShape(Circle())
            .contentShape(.hoverEffect, Circle())
            .hoverEffect()
    }
}
#endif
