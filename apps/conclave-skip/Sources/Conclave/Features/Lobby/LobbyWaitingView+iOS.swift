#if os(iOS) && !SKIP
import SwiftUI

struct LobbyWaitingView: View {
    let premeeting: PremeetingPresenter
    let routeId: Int
    @AccessibilityFocusState private var isTitleFocused: Bool

    var body: some View {
        if let status = premeeting.lobbyStatus, status.routeId == routeId {
            ConclaveFullScreenStatus(title: EntryStatusCopy.primaryTitle(status),
                                     message: LobbyStatusCopy.line(status: status, isSignedIn: isSignedIn)?.text ?? "",
                                     titleIdentifier: "lobby.waiting.title", messageIdentifier: "lobby.waiting.body",
                                     titleFocus: $isTitleFocused) {
                VStack(spacing: 12) {
                    AdmissionNotifySection(premeeting: premeeting)
                        .padding(.horizontal, -20)
                    ConclaveButton(ConclaveStrings.text("Cancel"), role: .tonal, identifier: "lobby.cancel") {
                        if status.intent == .promotion {
                            premeeting.cancelPromotion()
                        } else {
                            premeeting.cancelJoin()
                        }
                    }
                    .keyboardShortcut(.cancelAction)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("lobby.waiting")
            .task {
                isTitleFocused = true
            }
        }
    }

    private var isSignedIn: Bool {
        guard let identity = premeeting.lobbyIdentity, identity.routeId == routeId else { return false }
        return identity.isSignedIn
    }
}
#endif
