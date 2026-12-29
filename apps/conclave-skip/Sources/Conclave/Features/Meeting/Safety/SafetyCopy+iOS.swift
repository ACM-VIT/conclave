#if os(iOS) && !SKIP
import Foundation

enum ReportCopy {
    static func title(_ target: ReportTarget) -> String {
        target.kind == ReportTargetKind.message ? ConclaveStrings.text("Report message")
            : ConclaveStrings.format("Report %@", target.name)
    }

    static func reason(_ reason: ReportReason) -> String {
        switch reason {
        case .harassment: return ConclaveStrings.text("Harassment or bullying")
        case .hate: return ConclaveStrings.text("Hate")
        case .sexual: return ConclaveStrings.text("Sexual content")
        case .violence: return ConclaveStrings.text("Violence or threats")
        case .spam: return ConclaveStrings.text("Spam or scam")
        case .other: return ConclaveStrings.text("Something else")
        }
    }

    static func footnote(_ target: ReportTarget) -> String {
        if target.isAssistantMessage {
            return ConclaveStrings.text("We send this to the Conclave team with the meeting code and your name and account details. The message is included.")
        }
        let text = ConclaveStrings.format("We send this to the Conclave team with the meeting code and both people’s names and account details. %@ is not told.", target.name)
        return target.kind == ReportTargetKind.message ? text + " " + ConclaveStrings.text("The message is included.") : text
    }

    static func failure(waitMinutes: Int) -> String {
        switch waitMinutes {
        case 0: return ConclaveStrings.format("Couldn’t send the report. Email %@ instead.", ReportContact.email)
        case 1: return ConclaveStrings.format("Too many reports right now. Try again in a minute, or email %@.", ReportContact.email)
        default: return ConclaveStrings.format("Too many reports right now. Try again in %lld minutes, or email %@.", waitMinutes,
                                               ReportContact.email)
        }
    }
}

enum AIConsentCopy {
    static func providers(_ names: [String]) -> String {
        names.formatted(.list(type: .and))
    }

    static func title(_ kind: AIConsentKind) -> String {
        switch kind {
        case .liveNotes: return ConclaveStrings.text("Live Notes")
        case .assistant: return ConclaveStrings.text("Conclave AI")
        case .minutes: return ConclaveStrings.text("Minutes")
        case .gameQuestions: return ConclaveStrings.text("Write questions with AI?")
        case .gameAnswers: return ConclaveStrings.text("Let AI check your answers?")
        case .chatImages: return ConclaveStrings.text("Send this image?")
        }
    }

    static func message(_ prompt: AIConsentPrompt) -> String {
        let names = providers(prompt.providers)
        switch prompt.kind {
        case .liveNotes:
            return ConclaveStrings.format("Live notes send everyone’s speech to %@ to write captions, notes and minutes. Everyone in the meeting is told.", names)
        case .assistant:
            return ConclaveStrings.format("Your question, the chat and the live notes go to %@ to write the answer.", names)
        case .minutes:
            return ConclaveStrings.format("The live notes go to %@ to write the minutes.", names)
        case .gameQuestions:
            return ConclaveStrings.format("Your topic goes to %@ to write the questions.", names)
        case .gameAnswers:
            return ConclaveStrings.format("Answers that are not on the game’s list go to %@ to be judged.", names)
        case .chatImages:
            return ConclaveStrings.format("%@ checks it for safety first.", names)
        }
    }

    static func confirm(_ kind: AIConsentKind) -> String {
        switch kind {
        case .liveNotes: return ConclaveStrings.text("Start Live Notes")
        case .chatImages: return ConclaveStrings.text("Send")
        default: return ConclaveStrings.text("Continue")
        }
    }

    static func decline(_ kind: AIConsentKind) -> String {
        kind == AIConsentKind.gameAnswers ? ConclaveStrings.text("Play Without") : ConclaveStrings.text("Cancel")
    }

    static func notice(_ encodedProviders: String) -> String {
        ConclaveStrings.format("Live notes are on. What you say is sent to %@ to write captions and notes.",
                               providers(AIProviderPolicy.decoded(encodedProviders)))
    }
}
#endif
