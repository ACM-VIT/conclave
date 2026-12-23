import Foundation

@MainActor
enum AIConsentFixtures {
    static func acceptedDefaults() -> UserDefaults {
        let defaults = IsolatedDefaults.make()
        let store = AIConsentStore(defaults: defaults)
        for kind in AIConsentKind.allCases {
            store.accept(kind, providers: [AIProviderPolicy.openAI, AIProviderPolicy.sarvam, AIProviderPolicy.anthropic])
        }
        return defaults
    }

    static func accepted() -> AIConsentPresenter {
        AIConsentPresenter(defaults: acceptedDefaults())
    }
}
