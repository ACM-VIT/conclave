#if os(iOS) && !SKIP
import SwiftUI

enum ConclaveButtonRole: String, CaseIterable {

    case primary

    case tonal

    case text

    case destructive
}

struct ConclaveButton: View {
    let title: String
    let systemImage: String
    let role: ConclaveButtonRole
    let isEnabled: Bool
    let isPending: Bool
    let lineLimit: Int?
    let fillsWidth: Bool
    let reservedTitles: [String]
    let identifier: String
    let action: () -> Void
    @Environment(\.conclaveInCallRoot) private var isInCall

    init(_ title: String, systemImage: String = "", role: ConclaveButtonRole = .primary, isEnabled: Bool = true,
         isPending: Bool = false, lineLimit: Int? = nil, fillsWidth: Bool = false, reservedTitles: [String] = [], identifier: String,
         action: @escaping () -> Void) {
        self.title = title
        self.systemImage = systemImage
        self.role = role
        self.isEnabled = isEnabled
        self.isPending = isPending
        self.lineLimit = lineLimit
        self.fillsWidth = fillsWidth
        self.reservedTitles = reservedTitles
        self.identifier = identifier
        self.action = action
    }

    var body: some View {
        styled
            .disabled(!isEnabled || isPending)
            .modifier(PendingValue(isPending: isPending))
            .accessibilityIdentifier(identifier)
    }

    @ViewBuilder
    private var styled: some View {
        switch role {
        case .primary where !isInCall, .tonal where !isInCall:
            Button(action: action) {
                ConclaveBrandButtonLabel(title: title, systemImage: systemImage, isPending: isPending, lineLimit: lineLimit)
                    .modifier(ConclaveReservedTitles(titles: reservedTitles))
            }
            .buttonStyle(ConclaveBrandButtonStyle(isMain: role == .primary, isPending: isPending))
        case .primary:
            Button(action: action) {
                ButtonTitle(title: title, isPending: isPending, lineLimit: lineLimit, neutralWhenDisabled: true,
                            spinnerTint: HostingTheme.onCoral)
                    .frame(maxWidth: fillsWidth ? CGFloat.infinity : nil)
                    .foregroundStyle(HostingTheme.onCoral)
            }
            .buttonStyle(.borderedProminent)
            .tint(HostingTheme.coralFill)
            .controlSize(.large)
            .opacity(isEnabled ? 1 : ConclaveButtonMetrics.disabledOpacity)
        case .tonal:
            Button(action: action) {
                ButtonTitle(title: title, isPending: isPending, lineLimit: lineLimit, spinnerTint: nil)
            }
            .buttonStyle(.bordered)
            .tint(Color.primary)
            .controlSize(.large)
        case .text:
            Button(action: action) {
                ButtonTitle(title: title, isPending: isPending, lineLimit: lineLimit, spinnerTint: nil)
                    .frame(minHeight: ConclaveButtonMetrics.minimumHeight)
            }
            .buttonStyle(.borderless)
            .tint(HostingTheme.coralText)
        case .destructive:
            Button(role: .destructive, action: action) {
                ButtonTitle(title: title, isPending: isPending, lineLimit: lineLimit, spinnerTint: nil)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
        }
    }
}

struct ConclaveBrandButtonLabel: View {
    let title: String
    let systemImage: String
    let isPending: Bool
    let lineLimit: Int?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: 8) {
            if isPending {
                ProgressView()
                    .accessibilityHidden(true)
            } else if !systemImage.isEmpty && !dynamicTypeSize.isAccessibilitySize {
                Image(systemName: systemImage)
                    .accessibilityHidden(true)
            }
            Text(title)
                .lineLimit(lineLimit)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct ConclaveReservedTitles: ViewModifier {
    let titles: [String]
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func body(content: Content) -> some View {
        ZStack {
            if dynamicTypeSize.isAccessibilitySize {
                ForEach(titles, id: \.self) { title in
                    Text(title)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .hidden()
                        .accessibilityHidden(true)
                }
            }
            content
        }
    }
}

struct ConclaveBrandButtonStyle: ButtonStyle {
    let isMain: Bool
    var isPending = false
    var isCompact = false

    func makeBody(configuration: Configuration) -> some View {
        ConclaveBrandButtonSurface(isMain: isMain, isPending: isPending, isCompact: isCompact, isPressed: configuration.isPressed) {
            configuration.label
        }
    }
}

private struct ConclaveBrandButtonSurface<Label: View>: View {
    let isMain: Bool
    let isPending: Bool
    let isCompact: Bool
    let isPressed: Bool
    @ViewBuilder let label: () -> Label
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.colorScheme) private var colorScheme

    private var isReady: Bool { isEnabled || isPending }

    private var fill: Color {
        if !isMain { return isPressed ? HostingTheme.control : HostingTheme.secondButtonFill }
        guard isReady else { return HostingTheme.control }
        return isPressed ? HostingTheme.mainButtonPressedFill : HostingTheme.mainButtonFill
    }

    private var ink: Color {
        guard isReady else { return HostingTheme.secondaryText }
        return isMain ? HostingTheme.token(DesignTokens.iosAppOnCoral) : HostingTheme.text
    }

    private var edge: Color {
        if isMain { return Color.clear }
        return isReady ? HostingTheme.secondButtonEdge : HostingTheme.line
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: CGFloat(DesignTokens.radiusButton), style: .continuous)
        label()
            .font((isCompact ? Font.subheadline : Font.body).weight(isMain ? .bold : .semibold))
            .foregroundStyle(ink)
            .tint(ink)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(maxWidth: isCompact ? nil : .infinity,
                   minHeight: isCompact ? ConclaveButtonMetrics.minimumHeight : ConclaveButtonMetrics.brandHeight)
            .background(fill, in: shape)
            .overlay {
                shape.strokeBorder(edge, lineWidth: colorScheme == .dark ? 1 : ConclaveButtonMetrics.secondEdgeWidth)
            }
            .contentShape(shape)
            .contentShape(.hoverEffect, shape)
            .hoverEffect()
    }
}

enum ConclaveButtonMetrics {
    static let brandHeight: CGFloat = 54
    static let secondEdgeWidth: CGFloat = 1.5

    static let disabledOpacity = 0.4
    static let minimumHeight: CGFloat = 44
}

private struct ButtonTitle: View {
    let title: String
    let isPending: Bool
    let lineLimit: Int?
    var neutralWhenDisabled = false

    let spinnerTint: Color?
    @Environment(\.isEnabled) private var isEnabled

    private var usesNeutralLabel: Bool { neutralWhenDisabled && !isEnabled }

    var body: some View {
        HStack(spacing: 8) {
            if isPending {
                ProgressView()
                    .tint(usesNeutralLabel ? Color.primary : spinnerTint)
                    .accessibilityHidden(true)
            }
            Text(title)
                .lineLimit(lineLimit)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .modifier(NeutralLabel(isActive: usesNeutralLabel))
    }
}

private struct NeutralLabel: ViewModifier {
    let isActive: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if isActive {
            content.foregroundStyle(Color.primary)
        } else {
            content
        }
    }
}

private struct PendingValue: ViewModifier {
    let isPending: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if isPending {
            content.accessibilityValue(ConclaveStrings.text("In Progress"))
        } else {
            content
        }
    }
}

enum ConclaveIconButtonTone: String, CaseIterable {
    case primary, secondary
}

struct ConclaveIconButton: View {
    let title: String
    let systemImage: String
    let tone: ConclaveIconButtonTone
    let isEnabled: Bool
    let identifier: String
    let action: () -> Void

    init(_ title: String, systemImage: String, tone: ConclaveIconButtonTone = .primary, isEnabled: Bool = true,
         identifier: String, action: @escaping () -> Void) {
        self.title = title
        self.systemImage = systemImage
        self.tone = tone
        self.isEnabled = isEnabled
        self.identifier = identifier
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .accessibilityHidden(true)
                .frame(minWidth: ConclaveButtonMetrics.minimumHeight, minHeight: ConclaveButtonMetrics.minimumHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .foregroundStyle(tone == .primary ? AnyShapeStyle(.primary) : AnyShapeStyle(HostingTheme.secondaryText))
        .disabled(!isEnabled)
        .accessibilityLabel(title)
        .accessibilityIdentifier(identifier)
    }
}

struct ConclaveIconToggleButton: View {
    let title: String
    let systemImage: String
    let selectedSystemImage: String
    @Binding var isOn: Bool
    let identifier: String

    var body: some View {
        Toggle(isOn: $isOn) {
            Label(title, systemImage: isOn ? selectedSystemImage : systemImage)
                .labelStyle(.iconOnly)
                .frame(minWidth: ConclaveButtonMetrics.minimumHeight, minHeight: ConclaveButtonMetrics.minimumHeight)
        }
        .toggleStyle(.button)
        .accessibilityIdentifier(identifier)
    }
}

struct ConclaveCloseButton: View {
    let title: String?
    let identifier: String
    let action: () -> Void

    init(title: String?, identifier: String = "panel.close", action: @escaping () -> Void) {
        self.title = title
        self.identifier = identifier
        self.action = action
    }

    private var label: String {
        if let title { return ConclaveStrings.format("Close %@", title) }
        return ConclaveStrings.text("Close")
    }

    var body: some View {
        closeButton
            .keyboardShortcut(.cancelAction)
            .accessibilityLabel(label)
            .accessibilityIdentifier(identifier)
    }

    @ViewBuilder
    private var closeButton: some View {
        if #available(iOS 26.0, *) {
            Button(role: .close, action: action)
        } else {
            Button(action: action) {
                Image(systemName: ConclaveSymbols.xmark)
                    .accessibilityHidden(true)
            }
        }
    }
}
#endif
