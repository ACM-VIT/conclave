#if os(iOS) && !SKIP
import SwiftUI

enum ConclaveBrandArt {
    static let wordmark = "ConclaveWordmark"
    static let wordmarkWidth: CGFloat = 138
}

struct ConclaveWordmark: View {
    var body: some View {
        Image(ConclaveBrandArt.wordmark, label: Text(ConclaveStrings.text("Conclave")))
            .resizable()
            .scaledToFit()
            .frame(width: ConclaveBrandArt.wordmarkWidth)
            .accessibilityRemoveTraits(.isImage)
            .accessibilityAddTraits(.isHeader)
            .accessibilityHeading(.h1)
    }
}

private struct ConclaveHeading: ViewModifier {
    @ScaledMetric private var size: CGFloat

    init(size: CGFloat, relativeTo style: Font.TextStyle) {
        _size = ScaledMetric(wrappedValue: size, relativeTo: style)
    }

    func body(content: Content) -> some View {
        content
            .font(.system(size: size, weight: .heavy).width(.expanded))
            .foregroundStyle(HostingTheme.text)
    }
}

extension View {
    func conclaveHeading(size: CGFloat, relativeTo style: Font.TextStyle = .title2) -> some View {
        modifier(ConclaveHeading(size: size, relativeTo: style))
    }

    func conclaveScreenBackground() -> some View {
        scrollContentBackground(.hidden)
            .background(HostingTheme.background.ignoresSafeArea())
    }

    func conclaveCard() -> some View {
        modifier(ConclaveCard())
    }
}

private struct ConclaveCard: ViewModifier {
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: CGFloat(DesignTokens.radiusCard), style: .continuous)
        content
            .background(HostingTheme.card)
            .clipShape(shape)
            .overlay { shape.strokeBorder(HostingTheme.line, lineWidth: 1).allowsHitTesting(false) }
    }
}

struct ConclaveCardDivider: View {
    var body: some View {
        Rectangle()
            .fill(HostingTheme.line)
            .frame(height: 1)
            .padding(.leading, 16)
            .accessibilityHidden(true)
    }
}
#endif
