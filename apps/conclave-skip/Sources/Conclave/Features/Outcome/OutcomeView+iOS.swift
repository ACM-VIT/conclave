#if os(iOS) && !SKIP
import SwiftUI

struct OutcomeView: View {
    let outcome: OutcomeModel
    let premeeting: PremeetingPresenter
    @AccessibilityFocusState private var isTitleFocused: Bool

    private var message: String {
        if OutcomeCopy.hasBody(outcome.variant) { return OutcomeCopy.body(outcome) }
        guard outcome.variant == .removed, !outcome.serverDetail.isEmpty else { return "" }
        return OutcomeCopy.quoted(outcome.serverDetail)
    }

    var body: some View {
        ConclaveFullScreenStatus(title: OutcomeCopy.title(outcome.variant), message: message,
                                 titleIdentifier: "outcome.title", messageIdentifier: "outcome.detail",
                                 titleFocus: $isTitleFocused) {
            actions
        }
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("outcome." + outcome.variant.rawValue)

        .task(id: outcome.id) {
            AccessibilityNotification.ScreenChanged().post()
            isTitleFocused = true
        }
    }

    private var actions: some View {
        VStack(spacing: 10) {
            if outcome.primary != .none {
                ConclaveButton(OutcomeCopy.action(outcome.primary), role: .primary, identifier: "outcome.primary") {
                    premeeting.performOutcomeAction(outcome.primary)
                }
            }
            if outcome.secondary != .none {
                ConclaveButton(OutcomeCopy.action(outcome.secondary), role: .tonal, identifier: "outcome.secondary") {
                    premeeting.performOutcomeAction(outcome.secondary)
                }
            }
            if let agreement = LegalLinks.agreement(outcomeAction: outcome.primary) {
                LegalAgreementLine(agreement: agreement)
            }
        }
    }
}

enum OutcomeCopy {
    static func title(_ variant: OutcomeVariant) -> String {
        switch variant {
        case .removed:
            return ConclaveStrings.text("Removed From Meeting")
        case .denied:
            return ConclaveStrings.text("Request Declined")
        case .connectionLost:
            return ConclaveStrings.text("Connection Lost")
        case .serverDisconnected:
            return ConclaveStrings.text("You Were Disconnected")
        case .rejoinFailed:
            return ConclaveStrings.text("Couldn\u{2019}t Rejoin")
        }
    }

    static func hasBody(_ variant: OutcomeVariant) -> Bool {
        switch variant {
        case .removed, .denied:
            return false
        case .connectionLost, .serverDisconnected, .rejoinFailed:
            return true
        }
    }

    static func body(_ outcome: OutcomeModel) -> String {
        switch outcome.variant {
        case .removed, .denied:
            return ""
        case .connectionLost:
            return ConclaveStrings.text("Check your connection, then rejoin.")
        case .serverDisconnected:
            return ConclaveStrings.text("You can rejoin.")
        case .rejoinFailed:

            if outcome.failure == .failedServerText && !outcome.serverDetail.isEmpty {
                return outcome.serverDetail
            }
            return EntryStatusCopy.failureBody(outcome.failure)
        }
    }

    static func action(_ action: OutcomeAction) -> String {
        switch action {
        case .rejoin:
            return ConclaveStrings.text("Rejoin")
        case .tryAgain:
            return ConclaveStrings.text("Try Again")
        case .backHome, .none:
            return ConclaveStrings.text("Back to Home")
        }
    }

    static func quoted(_ detail: String) -> String {
        "\u{201C}" + detail + "\u{201D}"
    }
}
#endif
