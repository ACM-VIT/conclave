enum LegalAgreement: String, CaseIterable, Equatable {
    case joining, starting
}

enum LegalLinks {
    static let termsURL = "https://conclave.acmvit.in/terms"
    static let privacyURL = "https://conclave.acmvit.in/privacy"

    static func agreement(lobbyIntent: LobbyIntent) -> LegalAgreement? {
        switch lobbyIntent {
        case .newMeeting: return LegalAgreement.starting
        case .join, .rejoin, .resume: return LegalAgreement.joining
        case .promotion: return nil
        }
    }
}
