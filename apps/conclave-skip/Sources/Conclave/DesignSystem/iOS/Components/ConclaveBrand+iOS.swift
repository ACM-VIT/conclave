#if os(iOS) && !SKIP
import SwiftUI

enum ConclaveBrandArt {
    static let wordmark = "ConclaveWordmark"
    static let camera = "ConclaveCamera"
    static let wordmarkWidth: CGFloat = 138
    static let cameraWidth: CGFloat = 220
    static let cameraOffset: CGFloat = 14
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

struct ConclaveCameraMark: View {
    var body: some View {
        Image(decorative: ConclaveBrandArt.camera)
            .resizable()
            .scaledToFit()
            .frame(maxWidth: ConclaveBrandArt.cameraWidth)
            .offset(x: ConclaveBrandArt.cameraOffset)
            .environment(\.layoutDirection, .leftToRight)
    }
}

struct ConclaveLockup: View {
    var body: some View {
        Color.clear
            .aspectRatio(CGFloat(ConclaveLockupGeometry.width / ConclaveLockupGeometry.height), contentMode: .fit)
            .overlay {
                GeometryReader { proxy in
                    let scale = proxy.size.width / CGFloat(ConclaveLockupGeometry.width)
                    part(ConclaveBrandArt.camera, frame: CGRect(x: ConclaveLockupGeometry.cameraX, y: ConclaveLockupGeometry.cameraY,
                                                                width: ConclaveLockupGeometry.cameraWidth,
                                                                height: ConclaveLockupGeometry.cameraHeight), scale: scale)
                    part(ConclaveBrandArt.wordmark, frame: CGRect(x: ConclaveLockupGeometry.wordmarkX, y: ConclaveLockupGeometry.wordmarkY,
                                                                  width: ConclaveLockupGeometry.wordmarkWidth,
                                                                  height: ConclaveLockupGeometry.wordmarkHeight), scale: scale)
                }
            }
            .frame(maxWidth: CGFloat(ConclaveLockupGeometry.shownWidth))
            .environment(\.layoutDirection, .leftToRight)
            .accessibilityHidden(true)
    }

    private func part(_ name: String, frame: CGRect, scale: CGFloat) -> some View {
        Image(decorative: name)
            .resizable()
            .frame(width: frame.width * scale, height: frame.height * scale)
            .offset(x: frame.minX * scale, y: frame.minY * scale)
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
