#if os(iOS) && !SKIP
import MediaAccessibility
import SwiftUI
import UIKit

struct CaptionsStripSlot: View {
    let stage: StagePresenter

    var body: some View {
        if stage.captionsActive {
            CaptionsStrip(feed: stage.captions, onOpen: { stage.openTranscript(destination: PanelDestination.transcriptLive) })
        }
    }
}

struct CaptionsStrip: View {
    let feed: CaptionLineFeed
    let onOpen: () -> Void
    @State private var appearance = CaptionAppearance.current()
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var verticalSizeClass

    var body: some View {
        let lines = feed.lines
        if !lines.isEmpty {
            Button(action: onOpen) {
                rows(lines)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(appearance.background ?? HostingTheme.token(DesignTokens.iosInCallSurface),
                                in: RoundedRectangle(cornerRadius: CaptionsStripMetrics.radius))
                    .overlay {
                        RoundedRectangle(cornerRadius: CaptionsStripMetrics.radius).strokeBorder(HostingTheme.inCallBorder, lineWidth: 1)
                    }
                    .contentShape(RoundedRectangle(cornerRadius: CaptionsStripMetrics.radius))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ConclaveStrings.text("Open Transcript"))
            .accessibilityValue(CaptionsStripText.accessibilityValue(lines))
            .accessibilityIdentifier("stage.captions")
            .onReceive(NotificationCenter.default.publisher(for: CaptionAppearance.changedNotification)) { _ in
                appearance = CaptionAppearance.current()
            }
        }
    }

    @ViewBuilder
    private func rows(_ lines: [CaptionLine]) -> some View {
        if lines.count == 1 {
            CaptionsStripText(line: lines[0], appearance: appearance, lineLimit: typeSize.isAccessibilitySize ? 3 : 2)
        } else {
            VStack(alignment: .leading, spacing: CaptionsStripMetrics.speakerGap) {
                ForEach(lines) { line in
                    CaptionsStripSpeaker(line: line, appearance: appearance, isShort: verticalSizeClass == .compact)
                }
            }
        }
    }
}

enum CaptionsStripMetrics {
    static let radius = CGFloat(DesignTokens.radiusMedium)
    static let speakerGap = CGFloat(DesignTokens.space8)
}

struct CaptionsStripSpeaker: View {
    let line: CaptionLine
    let appearance: CaptionAppearance
    let isShort: Bool

    var body: some View {
        if isShort {
            HStack(alignment: .firstTextBaseline, spacing: CaptionsStripMetrics.speakerGap) {
                name
                words
                    .lineLimit(1)
                    .truncationMode(.head)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            VStack(alignment: .leading, spacing: 0) {
                name
                CaptionTailLayout(height: appearance.wordsHeight(lineLimit: 2)) {
                    words.multilineTextAlignment(.leading)
                }
                .clipped()
            }
        }
    }

    private var name: some View {
        Text(line.speakerName)
            .font(appearance.scaledFont(.subheadline, weight: .semibold))
            .foregroundStyle(appearance.ink)
            .lineLimit(1)
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }

    private var words: some View {
        Text(line.text)
            .font(appearance.scaledFont(.body, weight: .regular))
            .foregroundStyle(appearance.wordsColor(isFinal: line.isFinal))
    }
}

private struct CaptionTailLayout: Layout {
    let height: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        CGSize(width: proposal.replacingUnspecifiedDimensions().width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let wide = ProposedViewSize(width: bounds.width, height: nil)
        for words in subviews {
            let overflow = max(0, words.sizeThatFits(wide).height - bounds.height)
            words.place(at: CGPoint(x: bounds.minX, y: bounds.minY - overflow), proposal: wide)
        }
    }
}

struct CaptionsStripText: View {
    let line: CaptionLine
    let appearance: CaptionAppearance
    let lineLimit: Int

    var body: some View {
        if line.isPlaceholder {
            Text(ConclaveStrings.text("Captions will appear here."))
                .font(.body)
                .foregroundStyle(HostingTheme.inCallTextSecondary)
                .lineLimit(lineLimit)
        } else {

            Text(attributed)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, maxHeight: appearance.wordsHeight(lineLimit: lineLimit), alignment: .bottomLeading)
                .clipped()
        }
    }

    private var attributed: AttributedString {
        var name = AttributedString(line.speakerName.isEmpty ? "" : line.speakerName + "  ")
        name.font = appearance.scaledFont(.subheadline, weight: .semibold)
        name.foregroundColor = appearance.ink
        var text = AttributedString(line.text)
        text.font = appearance.scaledFont(.body, weight: .regular)

        text.foregroundColor = appearance.wordsColor(isFinal: line.isFinal)
        return name + text
    }

    static func accessibilityValue(_ lines: [CaptionLine]) -> String {
        lines.map { accessibilityValue($0) }.joined(separator: "\n")
    }

    private static func accessibilityValue(_ line: CaptionLine) -> String {
        if line.isPlaceholder { return ConclaveStrings.text("Captions will appear here.") }
        if line.speakerName.isEmpty { return line.text }
        return line.speakerName + ", " + line.text
    }
}

struct CaptionAppearance: Equatable {
    let foreground: Color?
    let background: Color?
    let relativeSize: CGFloat

    static let standard = CaptionAppearance(foreground: nil, background: nil, relativeSize: 1)
    static let changedNotification = Notification.Name(kMACaptionAppearanceSettingsChangedNotification as String)

    static func current() -> CaptionAppearance {
        var foregroundBehavior = MACaptionAppearanceBehavior.useContentIfAvailable
        let foregroundColor = MACaptionAppearanceCopyForegroundColor(.user, &foregroundBehavior).takeRetainedValue()
        var backgroundBehavior = MACaptionAppearanceBehavior.useContentIfAvailable
        let backgroundColor = MACaptionAppearanceCopyBackgroundColor(.user, &backgroundBehavior).takeRetainedValue()
        var opacityBehavior = MACaptionAppearanceBehavior.useContentIfAvailable
        let opacity = MACaptionAppearanceGetBackgroundOpacity(.user, &opacityBehavior)
        var sizeBehavior = MACaptionAppearanceBehavior.useContentIfAvailable
        let size = MACaptionAppearanceGetRelativeCharacterSize(.user, &sizeBehavior)
        var background: Color? = nil
        let hidesBackground = opacityBehavior == .useValue && opacity <= 0
        if backgroundBehavior == .useValue && !hidesBackground {
            background = Color(cgColor: backgroundColor.copy(alpha: 1) ?? backgroundColor)
        }
        let usesForeground = foregroundBehavior == .useValue && (background != nil || isReadableOnStrip(foregroundColor))
        let foreground: Color? = usesForeground ? Color(cgColor: foregroundColor) : nil
        let relative: CGFloat = sizeBehavior == .useValue && size > 0 ? size : 1
        return CaptionAppearance(foreground: foreground, background: background, relativeSize: relative)
    }

    private static func isReadableOnStrip(_ color: CGColor) -> Bool {
        var red: CGFloat = 0
        var green: CGFloat = 0
        var blue: CGFloat = 0
        guard UIColor(cgColor: color).getRed(&red, green: &green, blue: &blue, alpha: nil) else { return false }
        let channel: (CGFloat) -> Int64 = { Int64((min(max($0, 0), 1) * 255).rounded()) }
        let argb = 0xFF00_0000 + channel(red) * 0x1_0000 + channel(green) * 0x100 + channel(blue)
        return ContrastRatio.meets(ContrastRatio.wcag(foreground: argb, background: DesignTokens.iosInCallSurface), .text)
    }

    var ink: Color { foreground ?? HostingTheme.token(DesignTokens.iosInCallText) }

    func wordsColor(isFinal: Bool) -> Color {
        isFinal ? ink : (foreground ?? HostingTheme.inCallTextSecondary)
    }

    func wordsHeight(lineLimit: Int) -> CGFloat {
        let lineHeight = UIFont.preferredFont(forTextStyle: .body).lineHeight * relativeSize
        return (lineHeight * CGFloat(lineLimit)).rounded(.up)
    }

    func scaledFont(_ style: Font.TextStyle, weight: Font.Weight) -> Font {
        if relativeSize == 1 { return Font.system(style, weight: weight) }
        let base = UIFont.preferredFont(forTextStyle: style == .subheadline ? .subheadline : .body)
        return Font.system(size: base.pointSize * relativeSize, weight: weight)
    }
}
#endif
