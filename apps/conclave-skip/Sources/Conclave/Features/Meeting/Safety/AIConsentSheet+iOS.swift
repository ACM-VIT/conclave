#if os(iOS) && !SKIP
import SwiftUI

struct AIConsentSheetHost: ViewModifier {
    let consent: AIConsentPresenter
    let host: AIConsentHost

    func body(content: Content) -> some View {
        let shown = consent.prompt(on: host)
        content.sheet(item: Binding(get: { shown }, set: { next in
            if next == nil, let shown { consent.cancel(id: shown.id) }
        })) { prompt in
            AIConsentSheet(consent: consent, prompt: prompt)
        }
    }
}

private struct AIConsentSheet: View {
    let consent: AIConsentPresenter
    let prompt: AIConsentPrompt
    @State private var contentHeight: CGFloat = 260
    @AccessibilityFocusState private var isTitleFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: CGFloat(DesignTokens.space12)) {
                Text(AIConsentCopy.title(prompt.kind))
                    .font(.title3.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($isTitleFocused)
                Text(AIConsentCopy.message(prompt))
                    .font(.body)
                    .foregroundStyle(HostingTheme.secondaryText)
                    .accessibilityIdentifier("aiConsent.message")
                VStack(spacing: CGFloat(DesignTokens.space8)) {
                    ConclaveFloatingActionButton(title: AIConsentCopy.confirm(prompt.kind), fillsWidth: true,
                                                 identifier: "aiConsent.accept") {
                        consent.accept(id: prompt.id)
                    }
                    .frame(maxWidth: .infinity)
                    Button(role: .cancel) { consent.cancel(id: prompt.id) } label: {
                        Text(AIConsentCopy.decline(prompt.kind))
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(HostingTheme.coralText)
                    .accessibilityIdentifier("aiConsent.cancel")
                }
                .padding(.top, CGFloat(DesignTokens.space8))
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, CGFloat(DesignTokens.space24))
            .padding(.top, CGFloat(DesignTokens.space32))
            .padding(.bottom, CGFloat(DesignTokens.space8))
            .onGeometryChange(for: CGFloat.self) { proxy in proxy.size.height } action: { height in contentHeight = height }
        }
        .scrollBounceBehavior(.basedOnSize)
        .presentationDetents([.height(contentHeight)])
        .presentationBackground(Color(uiColor: .systemGroupedBackground))
        .presentationDragIndicator(.visible)
        .modifier(AIConsentSheetSizing())
        .task { isTitleFocused = true }
        .accessibilityIdentifier("aiConsent.sheet")
    }
}

private struct AIConsentSheetSizing: ViewModifier {
    @ViewBuilder
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.presentationSizing(.form.fitted(horizontal: false, vertical: true))
        } else {
            content
        }
    }
}
#endif
