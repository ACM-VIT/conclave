import Foundation

enum EntryCardTitle: String, CaseIterable, Equatable {
    case readyToJoin, newMeeting, joinAsSpeaker, stillJoining, stillStarting, couldNotJoin, couldNotStart,
         askingToJoin, nobodyHere, notLetIn, offline, reconnecting, updateNeeded, signInToJoin, notFound, inviteCode
}

enum EntryCardDetail: String, CaseIterable, Equatable {
    case roomAndPeople, roomCode, nameMissing, takingLonger, checkConnection, hostCanLetIn, someoneCanLetIn,
         askWhenSomeoneArrives, hostDeclined, declined, askAgainLater, connectToJoin, keepsPlace, versionTooOld,
         noGuests, checkCode, codeNeeded, codeWrong, mediaFailed, serverBusy, serverText, meetingEnded, appPaused

    var hasFixedWords: Bool {
        switch self {
        case .roomAndPeople, .roomCode, .hostCanLetIn, .hostDeclined, .serverText:
            return false
        default:
            return true
        }
    }
}

enum EntryCardButton: String, CaseIterable, Equatable {
    case join, start, joinAsSpeaker, joining, starting, cancel, tryAgain, askAgain, signIn, update, openSettings

    var isPending: Bool { self == .joining || self == .starting }

    static func possible(for intent: LobbyIntent) -> [EntryCardButton] {
        let own: [EntryCardButton]
        switch intent {
        case .newMeeting:
            own = [.start, .starting]
        case .promotion:
            own = [.joinAsSpeaker, .joining]
        case .join, .rejoin, .resume:
            own = [.join, .joining]
        }
        let common: [EntryCardButton] = [.cancel, .tryAgain, .askAgain, .signIn, .update, .openSettings]
        return own + common
    }
}

enum EntryCardLeading: String, CaseIterable, Equatable {
    case back, cancel
}

enum EntryCardAnnouncement: String, CaseIterable, Equatable {
    case none, joining, letIn, words
}

struct EntryCard: Equatable {
    let title: EntryCardTitle
    let detail: EntryCardDetail
    let detailText: String
    let button: EntryCardButton
    let isButtonEnabled: Bool
    let leading: EntryCardLeading
    let showsSignIn: Bool

    var isBusy: Bool { button.isPending || button == .cancel }

    func hasSameWords(as other: EntryCard) -> Bool {
        title == other.title && detail == other.detail && detailText == other.detailText
    }
}

struct EntryCardInputs: Equatable {
    let intent: LobbyIntent
    let mode: LobbyMode
    let issue: LobbyIssue
    let serverText: String
    let roomLabel: String
    let needsName: Bool
    let needsInviteCode: Bool
    let isSignedIn: Bool
    let isOffline: Bool
    let isCheckingCode: Bool
    let isSlow: Bool
    let isReconnecting: Bool
    let waitingFor: WaitingFor?

    static func make(intent: LobbyIntent = LobbyIntent.join, mode: LobbyMode = LobbyMode.editing,
                     issue: LobbyIssue = LobbyIssue.none, serverText: String = "", roomLabel: String = "",
                     needsName: Bool = false, needsInviteCode: Bool = false, isSignedIn: Bool = false,
                     isOffline: Bool = false, isCheckingCode: Bool = false, isSlow: Bool = false,
                     isReconnecting: Bool = false, waitingFor: WaitingFor? = nil) -> EntryCardInputs {
        EntryCardInputs(intent: intent, mode: mode, issue: issue, serverText: serverText, roomLabel: roomLabel,
                        needsName: needsName, needsInviteCode: needsInviteCode, isSignedIn: isSignedIn,
                        isOffline: isOffline, isCheckingCode: isCheckingCode, isSlow: isSlow,
                        isReconnecting: isReconnecting, waitingFor: waitingFor)
    }
}

private struct EntryCardWords {
    let title: EntryCardTitle
    let detail: EntryCardDetail
    let text: String

    init(_ title: EntryCardTitle, _ detail: EntryCardDetail, _ text: String = "") {
        self.title = title
        self.detail = detail
        self.text = text
    }
}

enum EntryCardPolicy {

    static func card(_ inputs: EntryCardInputs) -> EntryCard {
        switch inputs.mode {
        case .waiting:
            return waiting(inputs)
        case .connecting:
            return joining(inputs)
        case .editing, .failed:
            return inputs.isCheckingCode ? joining(inputs) : settled(inputs)
        }
    }

    static func announcement(from previous: LobbyStatusSnapshot, to next: LobbyStatusSnapshot) -> EntryCardAnnouncement {
        guard previous.routeId == next.routeId, previous != next else { return .none }
        if previous.mode == .waiting && next.mode == .connecting { return .letIn }
        if next.card.button.isPending && !previous.card.button.isPending && isReady(next.card.title) { return .joining }
        if next.card.hasSameWords(as: previous.card) || isReady(next.card.title) { return .none }
        return .words
    }

    static func serverLine(_ text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.hasSuffix(".") ? String(trimmed.dropLast()) : trimmed
    }

    static func isReady(_ title: EntryCardTitle) -> Bool {
        title == .readyToJoin || title == .newMeeting || title == .joinAsSpeaker
    }

    private static func ready(_ inputs: EntryCardInputs) -> EntryCardWords {
        switch inputs.intent {
        case .newMeeting:
            return EntryCardWords(.newMeeting, .roomCode, inputs.roomLabel)
        case .promotion:
            return EntryCardWords(.joinAsSpeaker, .roomAndPeople, inputs.roomLabel)
        case .join, .rejoin, .resume:
            return EntryCardWords(.readyToJoin, .roomAndPeople, inputs.roomLabel)
        }
    }

    private static func waiting(_ inputs: EntryCardInputs) -> EntryCard {
        if inputs.isOffline {
            return busy(EntryCardWords(.offline, .keepsPlace), .cancel, inputs)
        }
        if inputs.isReconnecting {
            return busy(EntryCardWords(.reconnecting, .keepsPlace), .cancel, inputs)
        }
        return busy(asking(inputs.waitingFor ?? WaitingFor.notToldYet), .cancel, inputs)
    }

    private static func asking(_ waitingFor: WaitingFor) -> EntryCardWords {
        if !waitingFor.hostPresent {
            return EntryCardWords(.nobodyHere, .askWhenSomeoneArrives)
        }
        if waitingFor.hostName.isEmpty {
            return EntryCardWords(.askingToJoin, .someoneCanLetIn)
        }
        return EntryCardWords(.askingToJoin, .hostCanLetIn, waitingFor.hostName)
    }

    private static func joining(_ inputs: EntryCardInputs) -> EntryCard {
        let starts = inputs.intent == .newMeeting
        let button: EntryCardButton = starts ? .starting : .joining
        if inputs.isOffline {
            return busy(EntryCardWords(.offline, .connectToJoin), button, inputs)
        }
        if inputs.isSlow || inputs.isReconnecting {
            return busy(EntryCardWords(starts ? .stillStarting : .stillJoining, .takingLonger), button, inputs)
        }
        if let waitingFor = inputs.waitingFor {
            return busy(asking(waitingFor), .cancel, inputs)
        }
        return busy(ready(inputs), button, inputs)
    }

    private static func busy(_ words: EntryCardWords, _ button: EntryCardButton, _ inputs: EntryCardInputs) -> EntryCard {
        EntryCard(title: words.title, detail: words.detail, detailText: words.text, button: button, isButtonEnabled: true,
                  leading: button == .cancel && inputs.intent != .promotion ? .back : .cancel, showsSignIn: false)
    }

    private static func settled(_ inputs: EntryCardInputs) -> EntryCard {
        let starts = inputs.intent == .newMeeting
        let failed: EntryCardTitle = starts ? .couldNotStart : .couldNotJoin
        if inputs.issue == .updateRequired {
            return still(EntryCardWords(.updateNeeded, .versionTooOld), .update, inputs)
        }
        if inputs.isOffline || inputs.issue == .offline {
            return still(EntryCardWords(.offline, .connectToJoin), .tryAgain, inputs,
                         isEnabled: !inputs.needsName && inputs.intent != .promotion)
        }
        if inputs.issue == .signInRequired && !inputs.isSignedIn {
            return still(EntryCardWords(.signInToJoin, .noGuests), .signIn, inputs)
        }
        if inputs.needsName {
            return still(EntryCardWords(ready(inputs).title, .nameMissing), readyButton(inputs), inputs, isEnabled: false)
        }
        switch inputs.issue {
        case .roomNotFound:
            return still(EntryCardWords(.notFound, .checkCode), .tryAgain, inputs)
        case .inviteCodeInvalid:
            return still(EntryCardWords(.inviteCode, .codeWrong), readyButton(inputs), inputs)
        case .declined:
            let host = inputs.waitingFor?.hostName ?? ""
            let words = host.isEmpty ? EntryCardWords(.notLetIn, .declined) : EntryCardWords(.notLetIn, .hostDeclined, host)
            return still(words, .askAgain, inputs)
        case .askedTooOften:
            return still(EntryCardWords(.notLetIn, .askAgainLater), .askAgain, inputs)
        case .failedMedia:
            return still(EntryCardWords(failed, .mediaFailed), .tryAgain, inputs)
        case .failedServerBusy:
            return still(EntryCardWords(failed, .serverBusy), .tryAgain, inputs)
        case .failedServerText:
            let text = serverLine(inputs.serverText)
            return still(text.isEmpty ? EntryCardWords(failed, .checkConnection) : EntryCardWords(failed, .serverText, text),
                         .tryAgain, inputs)
        case .meetingEnded:
            return still(EntryCardWords(failed, .meetingEnded), .tryAgain, inputs)
        case .failedNetwork, .failedUnknown:
            return still(EntryCardWords(failed, .checkConnection), .tryAgain, inputs)
        case .appSuspended:
            return still(EntryCardWords(failed, .appPaused), .openSettings, inputs)
        case .none, .offline, .nameMissing, .inviteCodeRequired, .signInRequired, .updateRequired:
            if inputs.needsInviteCode {
                return still(EntryCardWords(.inviteCode, .codeNeeded), readyButton(inputs), inputs)
            }
            return still(ready(inputs), readyButton(inputs), inputs)
        }
    }

    private static func readyButton(_ inputs: EntryCardInputs) -> EntryCardButton {
        switch inputs.intent {
        case .newMeeting:
            return .start
        case .promotion:
            return .joinAsSpeaker
        case .join, .rejoin, .resume:
            return .join
        }
    }

    private static func still(_ words: EntryCardWords, _ button: EntryCardButton, _ inputs: EntryCardInputs,
                              isEnabled: Bool = true) -> EntryCard {
        EntryCard(title: words.title, detail: words.detail, detailText: words.text, button: button,
                  isButtonEnabled: isEnabled, leading: inputs.intent == .promotion ? .cancel : .back,
                  showsSignIn: !inputs.isSignedIn && inputs.intent != .promotion && button != .signIn)
    }
}
