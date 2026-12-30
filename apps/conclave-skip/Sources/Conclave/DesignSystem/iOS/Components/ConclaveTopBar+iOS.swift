#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct ConclaveTopBar<Leading: View, Trailing: View>: View {
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 12) {
            leading()
            Spacer(minLength: 0)
            trailing()
        }
        .font(.body.weight(.semibold))
        .buttonStyle(ConclaveTopBarButtonStyle())
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, 20)
        .frame(minHeight: 52)
        .background(HostingTheme.background.ignoresSafeArea())
    }
}

private struct ConclaveTopBarButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(configuration.isPressed ? HostingTheme.secondaryText : HostingTheme.text)
            .frame(minWidth: ConclaveButtonMetrics.minimumHeight, minHeight: ConclaveButtonMetrics.minimumHeight)
            .contentShape(Rectangle())
            .hoverEffect()
    }
}

struct ConclaveBackButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: ConclaveSymbols.chevronRight)
                .font(.title3.weight(.semibold))
                .scaleEffect(x: -1)
                .flipsForRightToLeftLayoutDirection(true)
                .frame(width: ConclaveButtonMetrics.minimumHeight, height: ConclaveButtonMetrics.minimumHeight, alignment: .leading)
        }
        .keyboardShortcut("[", modifiers: .command)
        .accessibilityLabel(ConclaveStrings.text("Back"))
        .accessibilityIdentifier("nav.back")
    }
}

struct ConclaveSwipeBack: UIViewControllerRepresentable {
    let isEnabled: Bool

    func makeUIViewController(context: Context) -> Controller { Controller() }

    func updateUIViewController(_ controller: Controller, context: Context) {
        controller.isEnabled = isEnabled
    }

    final class Controller: UIViewController, UIGestureRecognizerDelegate {
        var isEnabled = true
        private weak var original: UIGestureRecognizerDelegate?

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            guard let gesture = navigationController?.interactivePopGestureRecognizer, gesture.delegate !== self else { return }
            original = gesture.delegate
            gesture.delegate = self
        }

        override func viewWillDisappear(_ animated: Bool) {
            super.viewWillDisappear(animated)
            guard let gesture = navigationController?.interactivePopGestureRecognizer, gesture.delegate === self else { return }
            gesture.delegate = original
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            isEnabled && (navigationController?.viewControllers.count ?? 0) > 1
        }
    }
}
#endif
