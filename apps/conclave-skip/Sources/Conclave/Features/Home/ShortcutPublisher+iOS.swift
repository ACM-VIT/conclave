#if os(iOS) && !SKIP
import SwiftUI
import UIKit

@MainActor
enum ShortcutPublisher {
    static let rejoinSymbol = "arrow.uturn.backward"

    static func publish(_ card: HomeCard?) {
        let rejoinType = ConclaveShortcut.rejoin.platformType
        let kept = (UIApplication.shared.shortcutItems ?? []).filter { $0.type != rejoinType }
        guard let card, card.kind.canRejoin else {
            UIApplication.shared.shortcutItems = kept
            return
        }
        let item = UIApplicationShortcutItem(
            type: rejoinType,
            localizedTitle: ConclaveStrings.format("Rejoin %@", EntryPolicies.roomLabel(card.roomLabel)),
            localizedSubtitle: nil,
            icon: UIApplicationShortcutIcon(systemImageName: rejoinSymbol),
            userInfo: nil
        )
        UIApplication.shared.shortcutItems = kept + [item]
    }
}
struct RejoinShortcutPublisher: View {
    let premeeting: PremeetingPresenter

    var body: some View {
        Color.clear
            .accessibilityHidden(true)
            .onChange(of: premeeting.home.card, initial: true) { _, card in ShortcutPublisher.publish(card) }
    }
}
#endif
