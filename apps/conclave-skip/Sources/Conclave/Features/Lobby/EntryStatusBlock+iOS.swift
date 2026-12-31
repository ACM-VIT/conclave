#if os(iOS) && !SKIP
import SwiftUI

struct EntryStatusBlock: View {
    let premeeting: PremeetingPresenter
    let routeId: Int
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @State private var presses = 0

    var body: some View {
        if let status = premeeting.lobbyStatus, status.routeId == routeId {
            let button = status.card.button
            let isPaired = verticalSizeClass == .compact && !dynamicTypeSize.isAccessibilitySize
            let layout = isPaired
                ? AnyLayout(HStackLayout(spacing: 20))
                : AnyLayout(VStackLayout(spacing: 12))
            layout {
                ConclaveButton(LobbyCardCopy.button(button), role: button == .cancel ? .tonal : .primary,
                               isEnabled: status.card.isButtonEnabled, isPending: button.isPending,
                               reservedTitles: EntryCardButton.possible(for: status.intent).map(LobbyCardCopy.button),
                               identifier: LobbyCardCopy.identifier(button)) {
                    if button != .cancel { presses += 1 }
                    premeeting.pressCardButton()
                }
                .keyboardShortcut(button == .cancel ? .cancelAction : nil)
                .conclaveGestureFeedback(.primaryActionPressed, trigger: presses)
                if let agreement = LegalLinks.agreement(lobbyIntent: status.intent) {
                    LegalAgreementLine(agreement: agreement)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 2)
            .onChange(of: status) { previous, next in
                EntryStatusAnnouncer.changed(from: previous, to: next, room: premeeting.lobbyLink?.roomLabel ?? "")
            }
        }
    }
}

enum EntryStatusAnnouncer {
    @MainActor
    static func changed(from previous: LobbyStatusSnapshot, to next: LobbyStatusSnapshot, room: String) {
        switch EntryCardPolicy.announcement(from: previous, to: next) {
        case .none:
            break
        case .joining:
            AccessibilityNotification.Announcement(ConclaveStrings.format("Joining %@", room)).post()
        case .letIn:
            AccessibilityNotification.Announcement(ConclaveStrings.text("You\u{2019}re in. Joining now.")).post()
        case .words:
            announce(LobbyCardCopy.title(next.card.title) + ". " + LobbyCardCopy.detail(next.card, place: room))
        }
    }

    @MainActor
    static func announce(_ text: String) {
        guard !text.isEmpty else { return }
        var announcement = AttributedString(text)
        announcement.accessibilitySpeechAnnouncementPriority = .low
        AccessibilityNotification.Announcement(announcement).post()
    }
}

enum LobbyCardCopy {
    static func title(_ title: EntryCardTitle) -> String {
        switch title {
        case .readyToJoin:
            return ConclaveStrings.text("Ready to join?")
        case .newMeeting:
            return ConclaveStrings.text("New meeting")
        case .joinAsSpeaker:
            return ConclaveStrings.text("Join as a Speaker")
        case .stillJoining:
            return ConclaveStrings.text("Still joining")
        case .stillStarting:
            return ConclaveStrings.text("Still starting")
        case .couldNotJoin:
            return ConclaveStrings.text("Couldn\u{2019}t join")
        case .couldNotStart:
            return ConclaveStrings.text("Couldn\u{2019}t start")
        case .askingToJoin:
            return ConclaveStrings.text("Asking to join")
        case .nobodyHere:
            return ConclaveStrings.text("No one is here yet")
        case .notLetIn:
            return ConclaveStrings.text("You weren\u{2019}t let in")
        case .offline:
            return ConclaveStrings.text("You\u{2019}re offline")
        case .reconnecting:
            return ConclaveStrings.text("Reconnecting\u{2026}")
        case .updateNeeded:
            return ConclaveStrings.text("Update needed")
        case .signInToJoin:
            return ConclaveStrings.text("Sign in to join")
        case .notFound:
            return ConclaveStrings.text("Meeting not found")
        case .inviteCode:
            return ConclaveStrings.text("Enter the invite code")
        }
    }

    static func detail(_ card: EntryCard, place: String) -> String {
        switch card.detail {
        case .roomAndPeople:
            return place
        case .roomCode, .serverText:
            return card.detailText
        case .hostCanLetIn:
            return ConclaveStrings.format("%@ can let you in", card.detailText)
        case .hostDeclined:
            return ConclaveStrings.format("%@ declined your request", card.detailText)
        default:
            return detail(card.detail)
        }
    }

    static func detail(_ detail: EntryCardDetail) -> String {
        switch detail {
        case .roomAndPeople, .roomCode, .serverText, .hostCanLetIn, .hostDeclined:
            return ""
        case .nameMissing:
            return ConclaveStrings.text("Add your name")
        case .takingLonger:
            return ConclaveStrings.text("This is taking longer than usual")
        case .checkConnection:
            return ConclaveStrings.text("Check your connection")
        case .someoneCanLetIn:
            return ConclaveStrings.text("Someone in the call can let you in")
        case .askWhenSomeoneArrives:
            return ConclaveStrings.text("We\u{2019}ll ask to join when someone arrives")
        case .declined:
            return ConclaveStrings.text("Your request was declined")
        case .askAgainLater:
            return ConclaveStrings.text("You can ask again in a few minutes")
        case .connectToJoin:
            return ConclaveStrings.text("Connect to the internet to join")
        case .keepsPlace:
            return ConclaveStrings.text("You\u{2019}ll keep your place")
        case .versionTooOld:
            return ConclaveStrings.text("This version can\u{2019}t join meetings")
        case .noGuests:
            return ConclaveStrings.text("This meeting doesn\u{2019}t allow guests")
        case .checkCode:
            return ConclaveStrings.text("Check the code with whoever sent it")
        case .codeNeeded:
            return ConclaveStrings.text("This meeting asks for one")
        case .codeWrong:
            return ConclaveStrings.text("That code isn\u{2019}t right")
        case .mediaFailed:
            return ConclaveStrings.text("Audio and video didn\u{2019}t connect")
        case .serverBusy:
            return ConclaveStrings.text("Server is busy")
        case .meetingEnded:
            return ConclaveStrings.text("The meeting ended")
        case .appPaused:
            return ConclaveStrings.text("Your phone paused Conclave")
        }
    }

    static func place(room: String, presence: LobbyPresenceSnapshot?) -> String {
        [room, people(presence)].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }

    private static func people(_ presence: LobbyPresenceSnapshot?) -> String {
        guard let presence else { return "" }
        switch presence.kind {
        case .hidden:
            return ""
        case .checking:
            return ConclaveStrings.text("Checking who\u{2019}s here")
        case .empty:
            return ConclaveStrings.text("No one here yet")
        case .count:
            return ConclaveStrings.format("%lld people here", presence.count)
        }
    }

    static func button(_ button: EntryCardButton) -> String {
        switch button {
        case .join:
            return ConclaveStrings.text("Join")
        case .start:
            return ConclaveStrings.text("Start Meeting")
        case .joinAsSpeaker:
            return ConclaveStrings.text("Join as a Speaker")
        case .joining:
            return ConclaveStrings.text("Joining\u{2026}")
        case .starting:
            return ConclaveStrings.text("Starting\u{2026}")
        case .cancel:
            return ConclaveStrings.text("Cancel")
        case .tryAgain:
            return ConclaveStrings.text("Try again")
        case .askAgain:
            return ConclaveStrings.text("Ask again")
        case .signIn:
            return ConclaveStrings.text("Sign in")
        case .update:
            return ConclaveStrings.text("Update Conclave")
        case .openSettings:
            return ConclaveStrings.text("Open Settings")
        }
    }

    static func identifier(_ button: EntryCardButton) -> String {
        switch button {
        case .cancel:
            return "lobby.cancel"
        case .tryAgain, .askAgain:
            return "lobby.retry"
        case .join, .start, .joinAsSpeaker, .joining, .starting, .signIn, .update, .openSettings:
            return "lobby.primary"
        }
    }
}
#endif
