#if os(iOS) && !SKIP
import Foundation

enum AICopy {
    static func use(_ use: RoomAIUse) -> String {
        switch use {
        case .assistant: return ConclaveStrings.text("Chat Assistant")
        case .notes: return ConclaveStrings.text("Live Notes")
        case .voice: return ConclaveStrings.text("Voice Assistant")
        case .games: return ConclaveStrings.text("Game Questions")
        }
    }

    static func symbol(_ use: RoomAIUse) -> String {
        switch use {
        case .assistant: return ConclaveSymbols.sparkles
        case .notes: return ConclaveSymbols.textQuote
        case .voice: return ConclaveSymbols.waveform
        case .games: return ConclaveSymbols.gamecontrollerFill
        }
    }

    static func logo(_ provider: RoomAIProvider) -> String {
        switch provider {
        case .openai: return "CompanyOpenai"
        case .anthropic: return "CompanyAnthropic"
        case .sarvam: return "CompanySarvam"
        case .cloudflare: return "CompanyCloudflare"
        case .typesafe: return "CompanyTypesafe"
        }
    }

    static func status(_ status: RoomAIUseStatus) -> String {
        switch status {
        case .on: return ConclaveStrings.text("On")
        case .off: return ConclaveStrings.text("Off")
        case .needsKey: return ConclaveStrings.text("Needs a Key")
        }
    }

    static func key(_ status: RoomAIKeyStatus) -> String {
        switch status {
        case .missing: return ConclaveStrings.text("Add")
        case .included: return ConclaveStrings.text("Included")
        case .mine: return ConclaveStrings.text("Added by You")
        case .added: return ConclaveStrings.text("Added")
        }
    }

    static func connected(_ state: RoomAIState) -> String {
        let names = RoomAIPolicy.connected(in: state)
        return names.isEmpty ? ConclaveStrings.text("Not Set Up") : names
    }

    static func purpose(_ provider: RoomAIProvider) -> String {
        switch provider {
        case .openai: return ConclaveStrings.text("For Chat, Notes, Voice and Games")
        case .anthropic: return ConclaveStrings.text("For Chat, Written Notes and Games")
        case .sarvam: return ConclaveStrings.text("For Notes in Indian Languages")
        case .cloudflare, .typesafe: return ConclaveStrings.text("For Judging Game Answers")
        }
    }

    static func notesStep(_ use: RoomAIUse, choices: [RoomAIProvider]) -> String? {
        if use != RoomAIUse.notes { return nil }
        return choices.contains(RoomAIProvider.sarvam) ? ConclaveStrings.text("Listens With") : ConclaveStrings.text("Writes With")
    }

    static func names(_ choices: [RoomAIProvider]) -> String {
        choices.map { $0.label }.formatted(.list(type: .or))
    }

    static func fieldPrompt(_ choices: [RoomAIProvider]) -> String {
        ConclaveStrings.format("Paste your %@ key", names(choices))
    }

    @MainActor
    static func problem(_ editor: RoomAIKeyEditor) -> String? {
        switch editor.problem {
        case .none: return nil
        case .notAKey:
            if editor.choices.count > 1 { return ConclaveStrings.format("Use a key from %@.", names(editor.choices)) }
            return ConclaveStrings.format("That isn\u{2019}t a key from %@.", editor.provider.label)
        case .account: return ConclaveStrings.text("Check the account ID and the key.")
        case .otherCompany:
            guard let found = RoomAIKeyPolicy.recognize(editor.key) else { return nil }
            return ConclaveStrings.format("That key is from %@.", found.label)
        case .notForThis: return ConclaveStrings.format("Use a key from %@.", names(editor.choices))
        case .refused: return editor.refusal
        case .notSaved: return notSaved()
        }
    }

    static func notSaved() -> String {
        ConclaveStrings.text("Couldn\u{2019}t save. Try again.")
    }
}
#endif
