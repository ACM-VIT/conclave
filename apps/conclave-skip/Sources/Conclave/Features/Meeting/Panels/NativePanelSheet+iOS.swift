#if os(iOS) && !SKIP
import SwiftUI
import UIKit

@MainActor
func nativePanelHostStyle(_ coordinator: PanelCoordinator, window: PanelWindow) -> PanelHostStyle {
    PanelPresentationPolicy.style(window: window, platform: .iOS, panel: coordinator.snapshot.current?.panel ?? .participants)
}

struct NativePanelSheetHost<PanelContent: View>: ViewModifier {
    let coordinator: PanelCoordinator
    let adapter: NativePanelHostAdapter
    let window: PanelWindow
    @ViewBuilder let panelContent: (NativePanelPresentation, PanelPresentation) -> PanelContent
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func body(content: Content) -> some View {
        let style = nativePanelHostStyle(coordinator, window: window)
        let captured = adapter.capturedSheet
        let accessibilitySize = dynamicTypeSize.isAccessibilitySize
        content
            .onChange(of: coordinator.snapshot, initial: true) { _, _ in
                adapter.synchronize(coordinator, style: style, isAccessibilitySize: accessibilitySize)
            }
            .onChange(of: style) { _, newStyle in
                adapter.synchronize(coordinator, style: newStyle, isAccessibilitySize: accessibilitySize)
            }
            .sheet(item: Binding(get: { style == .sheet ? adapter.sheetItem : nil }, set: { [captured] value in
                if value == nil { adapter.sheetBindingLost(captured, coordinator: coordinator) }
            }), onDismiss: { [captured] in
                adapter.sheetDidDismiss(captured, coordinator: coordinator)
            }) { presentation in
                let resolved = PanelPresentationPolicy.resolve(presentation.request, window: window, platform: .iOS,
                                                               isAccessibilitySize: accessibilitySize)
                let shortHeight = adapter.shortDetentHeight
                let activities = presentation.request.panel == .activities
                panelContent(presentation, resolved)
                    .environment(\.panelReportShortDetentHeight, PanelShortDetentHeightAction(action: { adapter.setShortDetentHeight($0) }))
                    .presentationDetents(Set(resolved.detents.map { Self.systemDetent($0, shortHeight: shortHeight, activities: activities) }), selection: Binding(
                        get: {
                            let selected = resolved.detents.contains(adapter.detent) ? adapter.detent : resolved.initialDetent ?? .large
                            return Self.systemDetent(selected, shortHeight: shortHeight, activities: activities)
                        },
                        set: { adapter.selectDetent(Self.panelDetent($0, shortHeight: shortHeight, activities: activities)) }
                    ))
                    .modifier(PanelStageInteraction(upThrough: PanelPresentationPolicy.stageInteractiveDetent(resolved)
                        .map { Self.systemDetent($0, shortHeight: shortHeight, activities: activities) }))
                    .modifier(PanelCompactHeightRule(keepsSheet: PanelPresentationPolicy.keepsSheetInCompactHeight(resolved)))
                    .presentationBackground(Color(uiColor: .systemGroupedBackground))
            }
    }

    private static func systemDetent(_ detent: PanelDetent, shortHeight: Double, activities: Bool) -> PresentationDetent {
        switch detent {
        case .short:
            return .height(CGFloat(shortHeight))
        case .medium:
            return activities ? .fraction(0.78) : .medium
        case .large:
            return .large
        }
    }

    private static func panelDetent(_ detent: PresentationDetent, shortHeight: Double, activities: Bool) -> PanelDetent {
        if detent == .medium || (activities && detent == .fraction(0.78)) { return .medium }
        if detent == .height(CGFloat(shortHeight)) { return .short }
        return .large
    }
}

struct NativePanelInspectorHost<PanelContent: View>: ViewModifier {
    let coordinator: PanelCoordinator
    let adapter: NativePanelHostAdapter
    let window: PanelWindow
    var foot: CGFloat = 0
    @ViewBuilder let panelContent: (NativePanelPresentation, PanelPresentation) -> PanelContent
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @StateObject private var keyboard = KeyboardFrameObserver()

    func body(content: Content) -> some View {
        let style = nativePanelHostStyle(coordinator, window: window)
        let accessibilitySize = dynamicTypeSize.isAccessibilitySize
        content
            .onChange(of: coordinator.snapshot, initial: true) { _, _ in
                adapter.synchronize(coordinator, style: style, isAccessibilitySize: accessibilitySize)
            }
            .onChange(of: style) { _, newStyle in
                adapter.synchronize(coordinator, style: newStyle, isAccessibilitySize: accessibilitySize)
            }
            .inspector(isPresented: Binding(get: { style == .inspector && adapter.inspectorItem != nil }, set: { presented in
                if !presented { adapter.inspectorClosedByUser(coordinator) }
            })) {
                if let presentation = adapter.inspectorItem {
                    let resolved = PanelPresentationPolicy.resolve(presentation.request, window: window, platform: .iOS,
                                                                   isAccessibilitySize: accessibilitySize)
                    let freeFoot = keyboard.keyboardHeight > foot + PanelFoot.homeBarHeight ? nil : foot
                    panelContent(presentation, resolved)
                        .id(presentation.id)
                        .scrollContentBackground(.hidden)
                        .background(Color(uiColor: .systemGroupedBackground), ignoresSafeAreaEdges: .all)
                        .background { RaisedPanelLevel().accessibilityHidden(true) }
                        .environment(\.panelFoot, freeFoot)
                        .overlay { PanelFoot(height: freeFoot ?? 0) }
                        .ignoresSafeArea(freeFoot == nil ? [] : .keyboard)
                        .inspectorColumnWidth(min: CGFloat(PanelPresentationPolicy.paneMinWidth),
                                              ideal: CGFloat(PanelPresentationPolicy.paneWidth), max: 440)
                }
            }
    }
}

private struct PanelFoot: View {
    static let homeBarHeight: CGFloat = 20

    let height: CGFloat

    var body: some View {
        if height > 0 {
            GeometryReader { proxy in
                HostingTheme.token(DesignTokens.iosInCallStage)
                    .frame(height: height + proxy.safeAreaInsets.bottom)
                    .offset(y: proxy.size.height - height)
            }
            .accessibilityHidden(true)
        }
    }
}

private struct RaisedPanelLevel: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> RaisedPanelLevelController { RaisedPanelLevelController() }

    func updateUIViewController(_ controller: RaisedPanelLevelController, context: Context) {}
}

private final class RaisedPanelLevelController: UIViewController {
    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        parent?.traitOverrides.userInterfaceLevel = .elevated
    }
}

private struct PanelStageInteraction: ViewModifier {
    let upThrough: PresentationDetent?

    func body(content: Content) -> some View {
        content.presentationBackgroundInteraction(upThrough.map { .enabled(upThrough: $0) } ?? .disabled)
    }
}

private struct PanelCompactHeightRule: ViewModifier {
    let keepsSheet: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if keepsSheet {
            content.presentationCompactAdaptation(horizontal: .automatic, vertical: .sheet)
        } else {
            content
        }
    }
}
#endif
