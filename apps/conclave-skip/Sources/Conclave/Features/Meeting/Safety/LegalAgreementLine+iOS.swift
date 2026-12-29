#if os(iOS) && !SKIP
import SwiftUI

struct LegalAgreementLine: View {
    let agreement: LegalAgreement
    var isLeading = false

    var body: some View {
        Text(line)
            .font(.footnote)
            .foregroundStyle(HostingTheme.floatingBarSecondaryText)
            .tint(HostingTheme.coralText)
            .multilineTextAlignment(isLeading ? .leading : .center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: isLeading ? .leading : .center)
            .environment(\.openURL, OpenURLAction { url in
                ChatInAppBrowser.present(url)
                return .handled
            })
            .accessibilityIdentifier("legal.agreement")
    }

    private var line: AttributedString {
        var text = AttributedString(agreement == LegalAgreement.starting
            ? ConclaveStrings.text("By starting, you agree to the Terms and Privacy Policy.")
            : ConclaveStrings.text("By joining, you agree to the Terms and Privacy Policy."))
        link(ConclaveStrings.text("Terms"), to: LegalLinks.termsURL, in: &text)
        link(ConclaveStrings.text("Privacy Policy"), to: LegalLinks.privacyURL, in: &text)
        return text
    }

    private func link(_ label: String, to address: String, in text: inout AttributedString) {
        guard let range = text.range(of: label) else { return }
        text[range].link = URL(string: address)
        text[range].underlineStyle = .single
    }
}
#endif
