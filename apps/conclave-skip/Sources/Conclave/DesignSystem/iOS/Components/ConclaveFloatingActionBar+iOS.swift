#if os(iOS) && !SKIP
import SwiftUI

extension View {
    func conclaveFloatingActionBar<Bar: View>(shaded: Bool = true, isVisible: Bool = true, @ViewBuilder _ bar: () -> Bar) -> some View {
        modifier(ConclaveFloatingActionBar(bar: bar(), shaded: shaded, isVisible: isVisible))
    }

    func conclaveFloatingActionBar<Bar: View>(shaded: Bool, over surface: Color, @ViewBuilder _ bar: () -> Bar) -> some View {
        modifier(ConclaveFloatingActionBar(bar: bar(), shaded: shaded, surface: surface))
    }
}

private struct ConclaveFloatingActionBar<Bar: View>: ViewModifier {
    let bar: Bar
    let shaded: Bool
    var isVisible = true
    var surface: Color? = nil
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    private var needsOpaqueSurface: Bool { reduceTransparency || contrast == .increased }
    private var ground: Color { surface ?? Color(uiColor: .systemBackground) }

    @ViewBuilder
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content
                .scrollEdgeEffectStyle(.soft, for: .bottom)
                .safeAreaBar(edge: .bottom, spacing: 0) {
                    if isVisible {
                        bar.background {
                            if needsOpaqueSurface {
                                ground.ignoresSafeArea(edges: .bottom)
                            }
                        }
                    }
                }
        } else {
            content.safeAreaInset(edge: .bottom, spacing: 0) {
                if isVisible {
                    bar.background {
                        if needsOpaqueSurface || shaded {
                            ground.ignoresSafeArea(edges: .bottom)
                        } else {
                            Rectangle().fill(.ultraThinMaterial).ignoresSafeArea(edges: .bottom)
                        }
                    }
                }
            }
        }
    }
}
#endif
