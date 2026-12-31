#if os(iOS) && !SKIP
import SwiftUI

struct ConclaveFullScreenStatus<Actions: View>: View {
    let title: String
    let message: String
    var titleIdentifier = ""
    var messageIdentifier = ""
    var titleFocus: AccessibilityFocusState<Bool>.Binding? = nil
    @ViewBuilder let actions: () -> Actions
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @State private var height: CGFloat = 0

    var body: some View {
        ScrollView {
            content
                .frame(maxWidth: .infinity, minHeight: height)
        }
        .scrollBounceBehavior(.basedOnSize)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .conclaveScreenBackground()
    }

    @ViewBuilder
    private var content: some View {
        if verticalSizeClass == .compact {
            HStack(spacing: 32) {
                ConclaveLockup()
                    .frame(maxWidth: .infinity)
                VStack(spacing: 20) {
                    words
                    actions()
                }
                .frame(maxWidth: ConclaveFullScreenMetrics.contentWidth)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        } else {
            VStack(spacing: 0) {
                Spacer(minLength: 24)
                ConclaveLockup()
                    .padding(.horizontal, 20)
                    .offset(y: -10)
                Spacer(minLength: 24)
                words
                    .padding(.bottom, 28)
                actions()
                    .frame(maxWidth: ConclaveFullScreenMetrics.contentWidth)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 8)
        }
    }

    private var words: some View {
        VStack(spacing: 8) {
            heading
            Text(message.isEmpty ? " " : message)
                .font(.subheadline)
                .foregroundStyle(HostingTheme.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(message.isEmpty)
                .accessibilityIdentifier(messageIdentifier)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: ConclaveFullScreenMetrics.contentWidth)
    }

    @ViewBuilder
    private var heading: some View {
        let text = Text(title)
            .conclaveHeading(size: 21)
            .dynamicTypeSize(...DynamicTypeSize.accessibility3)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(titleIdentifier)
        if let titleFocus {
            text.accessibilityFocused(titleFocus)
        } else {
            text
        }
    }
}

enum ConclaveFullScreenMetrics {
    static let contentWidth: CGFloat = 440
}
#endif
