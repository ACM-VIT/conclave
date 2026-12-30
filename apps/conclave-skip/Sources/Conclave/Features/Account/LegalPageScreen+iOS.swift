#if os(iOS) && !SKIP
import SwiftUI

enum LegalPageCopy {
    static func title(_ page: LegalPage) -> String {
        switch page {
        case .terms: return ConclaveStrings.text("Terms of Use")
        case .privacy: return ConclaveStrings.text("Privacy Policy")
        case .support: return ConclaveStrings.text("Support")
        }
    }
}

struct LegalPageScreen: View {
    let page: LegalPage

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                ForEach(page.blocks) { block in
                    LegalBlockView(block: block)
                }
                if let url = URL(string: page.webURLString) {
                    Link(ConclaveStrings.text("View on the Web"), destination: url)
                        .padding(.top, 8)
                        .accessibilityIdentifier("legal.web")
                }
            }
            .frame(maxWidth: 680, alignment: .leading)
            .padding(.horizontal, 20)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity)
        }
        .tint(HostingTheme.coralText)
        .environment(\.openURL, OpenURLAction { url in
            guard url.scheme == "https" || url.scheme == "http" else { return .systemAction }
            ChatInAppBrowser.present(url)
            return .handled
        })
        .navigationTitle(LegalPageCopy.title(page))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("legal.page.\(page.rawValue)")
    }
}

private struct LegalBlockView: View {
    let block: LegalBlock

    var body: some View {
        switch block.kind {
        case .heading:
            Text(verbatim: block.text)
                .font(.headline)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)
                .accessibilityAddTraits(.isHeader)
        case .paragraph:
            LegalText(spans: block.spans)
        case .bullet, .step:
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(verbatim: block.marker)
                    .monospacedDigit()
                    .accessibilityHidden(block.kind == .bullet)
                LegalText(spans: block.spans)
            }
            .font(.body)
        case .row:
            VStack(alignment: .leading, spacing: 4) {
                LegalText(spans: block.spans)
                    .fontWeight(.semibold)
                ForEach(block.cells, id: \.label) { cell in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(verbatim: cell.label)
                            .font(.footnote)
                            .foregroundStyle(HostingTheme.secondaryText)
                        LegalText(spans: cell.spans)
                    }
                }
                Divider()
                    .padding(.top, 6)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

private struct LegalText: View {
    let spans: [LegalSpan]

    var body: some View {
        Text(attributed)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var attributed: AttributedString {
        var result = AttributedString()
        for span in spans {
            var part = AttributedString(span.text)
            if span.isBold { part.inlinePresentationIntent = .stronglyEmphasized }
            if let url = URL(string: span.link) {
                part.link = url
                part.underlineStyle = .single
            }
            result.append(part)
        }
        return result
    }
}
#endif
