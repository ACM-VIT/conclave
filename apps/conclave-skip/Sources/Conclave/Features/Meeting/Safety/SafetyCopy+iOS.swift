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

    static var failure: String {
        ConclaveStrings.format("Couldn’t send the report. Email %@ instead.", ReportContact.email)
    }
}

#endif
