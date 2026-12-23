#if !SKIP
import Testing
@testable import Conclave

struct LegalAgreementTests {
    @Test func theAgreementLineFollowsWhatTheButtonDoes() {
        #expect(LegalLinks.agreement(lobbyIntent: .newMeeting) == .starting)
        for intent in [LobbyIntent.join, .rejoin, .resume] {
            #expect(LegalLinks.agreement(lobbyIntent: intent) == .joining)
        }
        #expect(LegalLinks.agreement(lobbyIntent: .promotion) == nil)
        #expect(LegalLinks.agreement(outcomeAction: .rejoin) == .joining && LegalLinks.agreement(outcomeAction: .tryAgain) == .joining)
        #expect(LegalLinks.agreement(outcomeAction: .backHome) == nil && LegalLinks.agreement(outcomeAction: .none) == nil)
        #expect(LegalLinks.termsURL == "https://conclave.acmvit.in/terms" && LegalLinks.privacyURL == "https://conclave.acmvit.in/privacy")
    }
}
#endif
