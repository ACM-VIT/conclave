#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct ENT7AccountTests {

    @Test func iosOffersAppleFirstAndGoogleOnlyBesideItWhileAndroidOffersGoogleAlone() {
        func offer(_ apple: Bool, _ google: Bool, configured: Bool = true, _ platform: AccountPlatform) -> AccountProviderOffer {
            AccountProvidersPolicy.offer(listsApple: apple, listsGoogle: google, googleConfigured: configured, platform: platform)
        }
        #expect(offer(true, true, .ios) == AccountProviderOffer(offersApple: true, offersGoogle: true))

        #expect(offer(false, true, .ios) == AccountProviderOffer(offersApple: false, offersGoogle: false))
        #expect(offer(true, false, .ios) == AccountProviderOffer(offersApple: true, offersGoogle: false))

        #expect(offer(true, true, configured: false, .ios) == AccountProviderOffer(offersApple: true, offersGoogle: false))
        #expect(offer(false, true, .android) == AccountProviderOffer(offersApple: false, offersGoogle: true))
        #expect(offer(true, true, .android) == AccountProviderOffer(offersApple: false, offersGoogle: true))
        #expect(offer(true, false, .android) == AccountProviderOffer(offersApple: false, offersGoogle: false))
        #expect(offer(false, true, configured: false, .android) == AccountProviderOffer(offersApple: false, offersGoogle: false))
        #expect(AccountProvidersPolicy.isParityGap(listsApple: false, listsGoogle: true))
        #expect(!AccountProvidersPolicy.isParityGap(listsApple: true, listsGoogle: true))
        let none = AccountProviderOffer(offersApple: false, offersGoogle: false)
        #expect(AccountProvidersPolicy.state(hasLoaded: true, isLoading: false, failed: false, offer: none) == .none)
        #expect(AccountProvidersPolicy.state(hasLoaded: false, isLoading: true, failed: true, offer: none) == .loading)
        #expect(AccountProvidersPolicy.state(hasLoaded: false, isLoading: false, failed: true, offer: none) == .failed)

        let recorder = ENT7Recorder()
        let ios = ent7Presenter(recorder: recorder)
        ent7LoadProviders(ios, recorder, apple: false, google: true)
        #expect(ios.snapshot.providersState == .none)
        #expect(!ios.snapshot.offersGoogle && !ios.snapshot.offersApple && !ios.snapshot.showsAppleFootnote)

        let android = ent7Presenter(platform: .android, recorder: ENT7Recorder())
        let androidRecorder = ENT7Recorder()
        android.onRequest = { androidRecorder.requests.append($0) }
        ent7LoadProviders(android, androidRecorder, apple: true, google: true)
        #expect(android.snapshot.providersState == .ready)
        #expect(android.snapshot.offersGoogle && !android.snapshot.offersApple)
        #expect(android.snapshot.showsAppleFootnote)
    }

    @Test func providersLoadOncePerPresentationAndAFailureRetries() throws {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(recorder: recorder)
        #expect(presenter.snapshot.providersState == .loading)
        presenter.didPresent()
        #expect(recorder.count(.loadProviders) == 1)
        let first = try #require(recorder.requests.first).generation
        presenter.providersFailedToLoad(generation: first)
        #expect(presenter.snapshot.providersState == .failed)
        presenter.retryProviders()
        #expect(recorder.count(.loadProviders) == 2)
        #expect(presenter.snapshot.providersState == .loading)

        presenter.providersLoaded(generation: first, listsApple: true, listsGoogle: true)
        #expect(presenter.snapshot.providersState == .loading)
        try #require(recorder.requests.count > 1)
        presenter.providersLoaded(generation: recorder.requests[1].generation, listsApple: true, listsGoogle: true)
        #expect(presenter.snapshot.providersState == .ready)
        #expect(presenter.snapshot.offersApple && presenter.snapshot.offersGoogle)

        presenter.didDismiss()
        presenter.didPresent()
        #expect(recorder.count(.loadProviders) == 2)

        let failing = ENT7Recorder()
        let other = ent7Presenter(recorder: failing)
        other.didPresent()
        other.providersFailedToLoad(generation: try #require(failing.requests.first).generation)
        other.didDismiss()
        other.didPresent()
        #expect(failing.count(.loadProviders) == 2, "a failed fetch is retried on the next presentation")
    }

    @Test func googleSignInDisablesEverythingWhilePendingAndSucceedsWithOneToken() throws {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(recorder: recorder)
        ent7LoadProviders(presenter, recorder, apple: true, google: true)
        presenter.signInWithGoogle()
        #expect(presenter.snapshot.pendingProvider == "google")
        #expect(presenter.snapshot.isBusy)
        #expect(recorder.signingIn == [true])
        presenter.signInWithGoogle()
        #expect(recorder.count(.signInWithGoogle) == 1, "both providers disable while one is pending")
        #expect(!presenter.beginAppleSignIn())
        let generation = try #require(recorder.requests.last).generation

        presenter.apply(ent7SignedIn(provider: "google"))
        presenter.finishSignIn(generation: generation, outcome: .succeeded)
        #expect(presenter.snapshot.isSignedIn && presenter.snapshot.provider == "google")
        #expect(presenter.snapshot.pendingProvider.isEmpty && !presenter.snapshot.isBusy)
        #expect(recorder.feedback == [.signInSucceeded])
        #expect(recorder.signingIn == [true, false])

        presenter.finishSignIn(generation: generation, outcome: .succeeded)
        presenter.apply(ent7SignedIn(provider: "google"))
        #expect(recorder.feedback == [.signInSucceeded])
    }

    @Test func aCancelledSignInIsSilentAndAFailureShowsTheFailedCopy() throws {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(recorder: recorder)
        ent7LoadProviders(presenter, recorder, apple: true, google: true)
        presenter.signInWithGoogle()
        presenter.finishSignIn(generation: try #require(recorder.requests.last).generation, outcome: .cancelled)
        #expect(presenter.snapshot.errorKind == .none)
        #expect(presenter.snapshot.pendingProvider.isEmpty)
        #expect(recorder.feedback.isEmpty)
        presenter.signInWithGoogle()
        presenter.finishSignIn(generation: try #require(recorder.requests.last).generation, outcome: .failed)
        #expect(presenter.snapshot.errorKind == .signInFailed)
        #expect(!presenter.snapshot.isSignedIn)

        presenter.signInWithGoogle()
        #expect(presenter.snapshot.errorKind == .none)
    }

    @Test func closingCancelsAnInFlightSignInButNeverACompletedOne() throws {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(recorder: recorder)
        ent7LoadProviders(presenter, recorder, apple: true, google: true)
        presenter.signInWithGoogle()
        let generation = try #require(recorder.requests.last).generation
        presenter.didDismiss()
        #expect(recorder.requests.last?.kind == .cancelSignIn)
        #expect(!presenter.isCurrent(generation: generation))
        #expect(presenter.snapshot.pendingProvider.isEmpty)
        presenter.finishSignIn(generation: generation, outcome: .succeeded)
        #expect(recorder.feedback.isEmpty, "a late success after Close is dropped")
        #expect(!presenter.snapshot.isSignedIn)

        presenter.didPresent()
        presenter.signInWithGoogle()
        let second = try #require(recorder.requests.last).generation
        presenter.apply(ent7SignedIn(provider: "google"))
        presenter.finishSignIn(generation: second, outcome: .succeeded)
        presenter.didDismiss()
        #expect(presenter.snapshot.isSignedIn, "Close never undoes a completed sign-in")
        #expect(recorder.count(.cancelSignIn) == 1)
    }

    @Test func appleSignInSendsTheTokenAndNonceAndACancelIsSilent() throws {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(recorder: recorder)
        ent7LoadProviders(presenter, recorder, apple: true, google: true)
        #expect(presenter.beginAppleSignIn())
        #expect(presenter.snapshot.pendingProvider == "apple")
        presenter.signInWithApple(identityToken: " token ", authorizationCode: "one-use", nonce: "raw-nonce",
                                  fullName: "Avery Lee", email: "avery@example.com")
        let request = try #require(recorder.requests.last)
        #expect(request.kind == .signInWithApple)
        #expect(request.identityToken == "token" && request.nonce == "raw-nonce" && request.authorizationCode == "one-use")
        #expect(request.fullName == "Avery Lee" && request.email == "avery@example.com")
        #expect(presenter.isCurrent(generation: request.generation))
        presenter.finishSignIn(generation: request.generation, outcome: .cancelled)
        #expect(presenter.snapshot.errorKind == .none)

        #expect(presenter.beginAppleSignIn())
        presenter.appleAuthorizationFailed(cancelled: true)
        #expect(presenter.snapshot.errorKind == .none && presenter.snapshot.pendingProvider.isEmpty)
        #expect(presenter.beginAppleSignIn())
        presenter.appleAuthorizationFailed(cancelled: false)
        #expect(presenter.snapshot.errorKind == .signInFailed)
        #expect(presenter.beginAppleSignIn())
        presenter.signInWithApple(identityToken: "  ", nonce: "", fullName: "", email: "")
        #expect(presenter.snapshot.errorKind == .signInFailed && presenter.snapshot.pendingProvider.isEmpty)

        let android = ent7Presenter(platform: .android, recorder: ENT7Recorder())
        let androidRecorder = ENT7Recorder()
        android.onRequest = { androidRecorder.requests.append($0) }
        ent7LoadProviders(android, androidRecorder, apple: true, google: true)
        #expect(!android.beginAppleSignIn(), "Android never offers Apple (Q10)")
    }

    @Test func signOutShowsAPendingRowUntilTheCoordinatorFinishes() throws {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(signedIn: true, recorder: recorder)
        presenter.signOut()
        #expect(presenter.snapshot.isSigningOut && presenter.snapshot.isBusy)
        #expect(recorder.requests.last?.kind == .signOut)
        let generation = try #require(recorder.requests.last).generation
        presenter.apply(AccountPresenterInputs.make(platform: .ios))
        presenter.finishSignOut(generation: generation)
        #expect(!presenter.snapshot.isSigningOut && !presenter.snapshot.isSignedIn)
        presenter.signOut()
        #expect(recorder.count(.signOut) == 1, "signed out: nothing to sign out")
    }

    @Test func deletionWaitsForTheServerAndReportsEachOutcomeOnce() throws {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(signedIn: true, recorder: recorder)
        presenter.deleteAccount()
        #expect(presenter.snapshot.isDeleting && !presenter.snapshot.canDismiss)
        #expect(recorder.requests.last?.kind == .deleteAccount)
        presenter.didDismiss()
        #expect(presenter.snapshot.isDeleting, "Close never cancels a deletion")
        #expect(recorder.count(.cancelSignIn) == 0)
        presenter.finishDelete(generation: try #require(recorder.requests.last).generation, succeeded: false)
        #expect(presenter.snapshot.errorKind == .deleteFailed && presenter.snapshot.isSignedIn)
        #expect(presenter.snapshot.outcome == .deleteFailed && presenter.snapshot.outcomeId == 1)
        #expect(presenter.needsOutcomeNotice(id: 1))
        presenter.acknowledgeOutcome(id: 1)
        #expect(!presenter.needsOutcomeNotice(id: 1))

        presenter.deleteAccount()
        #expect(presenter.snapshot.errorKind == .none)
        let generation = try #require(recorder.requests.last).generation

        presenter.apply(AccountPresenterInputs.make(platform: .ios))
        presenter.finishDelete(generation: generation, succeeded: true)
        #expect(!presenter.snapshot.isSignedIn && !presenter.snapshot.isDeleting)
        #expect(presenter.snapshot.context == .accountDeleted)
        #expect(presenter.snapshot.outcome == .deleted && presenter.snapshot.outcomeId == 2)
        #expect(presenter.needsOutcomeNotice(id: 2))
        presenter.didDismiss()
        #expect(presenter.snapshot.context == .none)
    }

    @Test func theServerSaysWhatIsLeftAfterADeletionAndAPlainSuccessStaysQuiet() throws {
        func outcome(succeeded: Bool, _ message: String) throws -> AccountSnapshot {
            let recorder = ENT7Recorder()
            let presenter = ent7Presenter(signedIn: true, recorder: recorder)
            presenter.deleteAccount()
            let generation = try #require(recorder.requests.last).generation
            if succeeded { presenter.apply(AccountPresenterInputs.make(platform: .ios)) }
            presenter.finishDelete(generation: generation, succeeded: succeeded, serverMessage: message)
            return presenter.snapshot
        }
        #expect(try outcome(succeeded: true, "Account deleted.").outcomeText.isEmpty)
        #expect(try outcome(succeeded: true, "").outcomeText.isEmpty)
        #expect(try outcome(succeeded: true, " Account deleted. Remove Conclave at Apple. ").outcomeText
            == "Account deleted. Remove Conclave at Apple.")
        let failed = try outcome(succeeded: false, "Some data may already be gone. Try again.")
        #expect(failed.outcomeText == "Some data may already be gone. Try again.")
        #expect(failed.isSignedIn && !failed.isBusy, "the person can try again")
    }

    @Test func anAppleCodeIsOptional() {
        #expect(NativeAppleCode.text(Data(" one-use ".utf8)) == "one-use")
        #expect(NativeAppleCode.text(nil) == nil)
        #expect(NativeAppleCode.text(Data()) == nil)
        #expect(NativeAppleCode.text(Data([0xFF, 0xFE, 0xFD])) == nil)
    }

    @Test func contextsFollowTheS10Table() {
        #expect(AccountContextPolicy.context(isSignedIn: true, deleted: true, signInRequired: true, expired: true) == .none)
        #expect(AccountContextPolicy.context(isSignedIn: false, deleted: true, signInRequired: true, expired: true) == .accountDeleted)
        #expect(AccountContextPolicy.context(isSignedIn: false, deleted: false, signInRequired: true, expired: true) == .signInRequired)
        #expect(AccountContextPolicy.context(isSignedIn: false, deleted: false, signInRequired: false, expired: true) == .sessionExpired)

        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(recorder: recorder)
        presenter.setContext(.signInRequired)
        #expect(presenter.snapshot.context == .signInRequired)
        presenter.sessionDidExpire()
        #expect(recorder.feedback == [.sessionExpired])
        presenter.setContext(.none)
        #expect(presenter.snapshot.context == .sessionExpired)
        presenter.didDismiss()
        #expect(presenter.snapshot.context == .none)
        presenter.setContext(.signInRequired)
        presenter.apply(ent7SignedIn(provider: "apple"))
        #expect(presenter.snapshot.context == .none)
        presenter.apply(AccountPresenterInputs.make(platform: .ios))
        #expect(presenter.snapshot.context == .none, "a sign-in clears the requirement")
    }

    @Test func guestNameCommitsNormalizedAndCapped() {
        let recorder = ENT7Recorder()
        let presenter = ent7Presenter(recorder: recorder)
        presenter.setGuestName("  Avery   Lee ")
        #expect(recorder.requests.last?.kind == .saveGuestName)
        #expect(recorder.requests.last?.guestName == "Avery Lee")
        presenter.apply(AccountPresenterInputs.make(userId: "guest-1", guestName: "Avery Lee", platform: .ios))
        #expect(presenter.snapshot.guestName == "Avery Lee")
        presenter.setGuestName("Avery Lee")
        #expect(recorder.count(.saveGuestName) == 1)
        presenter.setGuestName(String(repeating: "a", count: 45))
        #expect(recorder.requests.last?.guestName.count == 40)
        presenter.apply(ent7SignedIn(provider: "google"))
        presenter.setGuestName("Someone")
        #expect(recorder.count(.saveGuestName) == 2, "signed in: no guest record")
        #expect(presenter.snapshot.guestName.isEmpty)

        #expect(AccountGuestNamePolicy.limit == 40)
        #expect(AccountGuestNamePolicy.capped(String(repeating: "b", count: 45)).count == 40)
        #expect(AccountGuestNamePolicy.capped("Avery") == "Avery")
        #expect(!AccountGuestNamePolicy.isCounterVisible(count: 29) && AccountGuestNamePolicy.isCounterVisible(count: 30))
    }

    @Test func identityPolicyKeepsTheLegacyRecordRules() {
        let fromEmail = AccountIdentityPolicy.signedInUser(id: nil, email: " avery@example.com ", name: nil, fallbackName: nil,
                                                           fallbackEmail: nil, provider: .google, fallbackId: "google-1")
        #expect(fromEmail.id == "avery@example.com" && fromEmail.name == "avery" && fromEmail.email == "avery@example.com")
        #expect(fromEmail.provider == .google)
        let named = AccountIdentityPolicy.signedInUser(id: "u1", email: nil, name: "  ", fallbackName: "Avery Lee",
                                                       fallbackEmail: "a@x.com", provider: .apple, fallbackId: "apple-1")
        #expect(named.id == "u1" && named.name == "Avery Lee" && named.email == "a@x.com")
        let empty = AccountIdentityPolicy.signedInUser(id: nil, email: nil, name: nil, fallbackName: nil, fallbackEmail: nil,
                                                       provider: .google, fallbackId: "google-2")
        #expect(empty.id == "google-2" && empty.name == "User" && empty.email == nil)

        let existingGuest = AppState.User(id: "guest-abc", name: "Old", email: "guest-abc@guest.conclave", provider: .guest)
        let kept = AccountIdentityPolicy.guestUser(name: "Avery", existing: existingGuest, newGuestId: "guest-new")
        #expect(kept.id == "guest-abc" && kept.email == "guest-abc@guest.conclave" && kept.name == "Avery" && kept.provider == .guest)
        let signedIn = AppState.User(id: "u1", name: "Avery", email: "a@x.com", provider: .google)
        let fresh = AccountIdentityPolicy.guestUser(name: "Avery", existing: signedIn, newGuestId: "guest-new")
        #expect(fresh.id == "guest-new" && fresh.email == "guest-new@guest.conclave")

        #expect(AccountIdentityPolicy.appleDisplayName(givenName: "Avery", familyName: "Lee") == "Avery Lee")
        #expect(AccountIdentityPolicy.appleDisplayName(givenName: "Avery", familyName: nil) == "Avery")
        #expect(AccountIdentityPolicy.appleDisplayName(givenName: nil, familyName: "Lee") == "")
        #expect(AccountIdentityPolicy.restoredProvider(.apple) == .apple)
        #expect(AccountIdentityPolicy.restoredProvider(.guest) == .account)
        #expect(AccountIdentityPolicy.restoredProvider(nil) == .account)
        #expect(AccountIdentityPolicy.appStateProvider(.apple) == .apple && AccountIdentityPolicy.appStateProvider(.google) == .google)

        let signedInInputs = AccountPresenterInputs.from(user: signedIn, googleConfigured: true, platform: .ios)
        #expect(signedInInputs.isSignedIn && signedInInputs.provider == "google" && signedInInputs.email == "a@x.com")
        #expect(signedInInputs.guestName.isEmpty && signedInInputs.userId == "u1")
        let guestInputs = AccountPresenterInputs.from(user: existingGuest, googleConfigured: false, platform: .android)
        #expect(!guestInputs.isSignedIn && guestInputs.guestName == "Old" && guestInputs.provider.isEmpty)
        #expect(!guestInputs.googleConfigured && guestInputs.platform == .android)
        let account = AccountPresenterInputs.from(user: AppState.User(id: "u2", name: nil, email: "b@x.com", provider: .account),
                                                  googleConfigured: true, platform: .ios)
        #expect(account.isSignedIn && account.provider.isEmpty && account.name == "b@x.com")
        #expect(AccountPresenterInputs.from(user: nil, googleConfigured: true, platform: .ios) == AccountPresenterInputs.make(platform: .ios))
    }

    @Test func typedAuthErrorsKeepTheLegacyMessages() throws {
        let legacy = NativeAuthError(message: "Webinar lookup failed.")
        #expect(legacy.kind == .unknown && legacy.errorDescription == "Webinar lookup failed.")
        #expect(NativeAuthService.errorKind(NativeAuthError(message: "x", kind: .cancelled)) == .cancelled)
        #expect(NativeAuthService.errorKind(URLError(.notConnectedToInternet)) == .network)
        #expect(NativeAuthService.errorKind(CancellationError()) == .unknown)
        let table: [(String, NativeAuthErrorKind)] = [("cancelled", .cancelled), ("not_configured", .notConfigured),
                                                      ("unavailable", .unavailable), ("in_progress", .inProgress),
                                                      ("timed_out", .timedOut), ("no_credential", .noCredential),
                                                      ("invalid_response", .invalidResponse), ("failed", .providerFailed),
                                                      ("", .providerFailed)]
        for (code, kind) in table {
            #expect(NativeAuthService.kind(forGoogleBridgeCode: code) == kind, "\(code)")
        }
    }

    @Test func fixtureStatesScriptEveryS10CellWithoutTheNetwork() {
        for state in AccountFixtureState.allCases {
            #expect(AccountFixtureScript.state(named: " \(state.rawValue) ") == state)
            let premeeting = PremeetingPresenter()
            let account = AccountPresenter()
            let responder = AccountFixtureScript.install(fixtureState: state.rawValue, account: account, premeeting: premeeting,
                                                         answerDelayMillis: 0)
            #expect(responder.state == state)
            #expect(premeeting.isAccountSheetPresented == (state != .expired), "\(state)")
            let snapshot = account.snapshot
            switch state {
            case .signedOut:
                #expect(snapshot.providersState == .ready && snapshot.offersApple && snapshot.offersGoogle)
                account.signInWithGoogle()
                #expect(account.snapshot.isSignedIn && account.snapshot.provider == "google")
            case .signedIn:
                #expect(snapshot.isSignedIn && snapshot.name == AccountFixtureScript.userName)
                account.deleteAccount()
                #expect(!account.snapshot.isSignedIn && account.snapshot.context == .accountDeleted)
            case .signInCancel:
                account.signInWithGoogle()
                #expect(!account.snapshot.isSignedIn && account.snapshot.errorKind == .none)
            case .signInFailure:
                account.signInWithGoogle()
                #expect(account.snapshot.errorKind == .signInFailed)
            case .expired:
                #expect(!snapshot.isSignedIn && snapshot.context == .sessionExpired)
                #expect(premeeting.home.noticeKind == .sessionExpired)
            case .deleteFailure:
                account.deleteAccount()
                #expect(account.snapshot.errorKind == .deleteFailed && account.snapshot.isSignedIn)
                #expect(account.snapshot.outcomeText == AccountFixtureScript.deleteFailureText)
            case .deleteAppleNote:
                account.deleteAccount()
                #expect(account.snapshot.context == .accountDeleted)
                #expect(account.snapshot.outcomeText == AccountFixtureScript.appleNoteText)
            case .googleOnly:
                #expect(snapshot.providersState == .none, "iOS: Google without Apple offers nothing")
            case .appleOnly:
                #expect(snapshot.offersApple && !snapshot.offersGoogle)
            case .providersFailed:
                #expect(snapshot.providersState == .failed)
                account.retryProviders()
                #expect(account.snapshot.providersState == .ready)
            }
            #expect(!responder.handledRequests.contains(.refreshSession))
        }

        let premeeting = PremeetingPresenter()
        let account = AccountPresenter()
        let responder = AccountFixtureScript.install(fixtureState: "home", account: account, premeeting: premeeting,
                                                     answerDelayMillis: 0)
        #expect(responder.state == nil && !premeeting.isAccountSheetPresented && !account.isPresented)
        account.didPresent()
        #expect(account.snapshot.providersState == .ready)
        #expect(responder.handledRequests == [.loadProviders])
    }

    @Test func legalPagesCarryTheirHeadingsTablesAndLinks() throws {
        for page in LegalPage.allCases {
            let blocks = page.blocks
            #expect(blocks.map { $0.id } == Array(0..<blocks.count))
            #expect(!blocks.contains { $0.text.isEmpty })
            for block in blocks {
                #expect((block.kind == .bullet || block.kind == .step) == !block.marker.isEmpty)
                #expect((block.kind == .row) == !block.cells.isEmpty)
            }
        }
        let terms = LegalPage.terms.blocks
        #expect(try #require(terms.first).text.contains("Effective "))
        let links = LegalPage.privacy.blocks.flatMap { block in block.spans + block.cells.flatMap { $0.spans } }.map { $0.link }
        #expect(links.contains("mailto:conclave@acmvit.in"))
        for link in links where !link.isEmpty {
            #expect(link.hasPrefix("https://") || link.hasPrefix("mailto:"), "\(link)")
        }
    }

    @Test func legalPagesOpenTheMatchingWebPage() {
        #expect(LegalPage.allCases.map { $0.rawValue } == ["terms", "privacy", "support"])
        for page in LegalPage.allCases {
            #expect(page.webURLString.hasPrefix("http") && page.webURLString.hasSuffix("/\(page.rawValue)"))
        }
    }
}

@MainActor
struct ENT7AccountHookTests {
    @Test func openingAccountFetchesProvidersOnceAndClosingCancelsASignIn() throws {
        let premeeting = PremeetingPresenter()
        let recorder = ENT7Recorder()
        premeeting.account.onRequest = { recorder.requests.append($0) }
        premeeting.openAccount()
        #expect(premeeting.isAccountSheetPresented && premeeting.account.isPresented)
        #expect(recorder.count(.loadProviders) == 1)
        premeeting.account.providersLoaded(generation: try #require(recorder.requests.first).generation, listsApple: true, listsGoogle: true)
        premeeting.account.signInWithGoogle()
        premeeting.dismissAccountSheet()
        premeeting.accountSheetDidDismiss()
        #expect(!premeeting.account.isPresented)
        #expect(recorder.requests.last?.kind == .cancelSignIn)
        #expect(premeeting.account.snapshot.pendingProvider.isEmpty)
        premeeting.openAccount()
        #expect(recorder.count(.loadProviders) == 1, "cached for the process")
    }

    @Test func accountTokensJoinThePremeetingStream() throws {
        let premeeting = PremeetingPresenter()
        let recorder = ENT7Recorder()
        premeeting.account.onRequest = { recorder.requests.append($0) }
        premeeting.openAccount()
        premeeting.account.providersLoaded(generation: try #require(recorder.requests.first).generation, listsApple: true, listsGoogle: true)
        premeeting.account.signInWithGoogle()
        let generation = try #require(recorder.requests.last).generation
        premeeting.account.apply(ent7SignedIn(provider: "google"))
        premeeting.account.finishSignIn(generation: generation, outcome: .succeeded)
        #expect(premeeting.feedbackState.token.kind == .signInSucceeded)
        let sequence = premeeting.feedbackState.token.sequence
        premeeting.account.finishSignIn(generation: generation, outcome: .succeeded)
        #expect(premeeting.feedbackState.token.sequence == sequence)
        premeeting.account.sessionDidExpire()
        #expect(premeeting.feedbackState.token.kind == .sessionExpired)
    }

    @Test func legalPagesArePushedRoutesAndForegroundRefreshesTheSession() throws {
        let premeeting = PremeetingPresenter()
        for page in LegalPage.allCases {
            premeeting.openLegalPage(page)
            let top = try #require(premeeting.path.last)
            #expect(top.kind.legalPage == page && premeeting.target(forRoute: top.id) != nil)
        }
        let recorder = ENT7Recorder()
        premeeting.account.onRequest = { recorder.requests.append($0) }
        premeeting.apply(PremeetingInputs.make(isAppActive: false))
        premeeting.apply(PremeetingInputs.make(isAppActive: true))
        #expect(recorder.requests.last?.kind == .refreshSession)
    }

    @Test func theRequestedHooksAreInPlace() throws {
        for state in AccountFixtureState.allCases {
            #expect(PremeetingFixtureScript.state(named: state.rawValue) != nil, "\(state.rawValue)")
        }
    }
}

@MainActor
private final class ENT7Recorder {
    var requests: [AccountRequest] = []
    var feedback: [FeedbackKind] = []
    var signingIn: [Bool] = []

    func count(_ kind: AccountRequestKind) -> Int {
        requests.filter { $0.kind == kind }.count
    }
}

@MainActor
private func ent7Presenter(platform: AccountPlatform = .ios, signedIn: Bool = false, recorder: ENT7Recorder) -> AccountPresenter {
    let presenter = AccountPresenter()
    presenter.onRequest = { recorder.requests.append($0) }
    presenter.onFeedback = { recorder.feedback.append($0) }
    presenter.onSigningInChanged = { recorder.signingIn.append($0) }
    presenter.apply(signedIn ? ent7SignedIn(provider: "google", platform: platform) : AccountPresenterInputs.make(platform: platform))
    return presenter
}

private func ent7SignedIn(provider: String, platform: AccountPlatform = .ios) -> AccountPresenterInputs {
    AccountPresenterInputs.make(isSignedIn: true, userId: "u1", name: "Avery Lee", email: "avery@example.com",
                                provider: provider, platform: platform)
}

@MainActor
private func ent7LoadProviders(_ presenter: AccountPresenter, _ recorder: ENT7Recorder, apple: Bool, google: Bool) {
    presenter.didPresent()
    let request = recorder.requests.last { $0.kind == .loadProviders }
    presenter.providersLoaded(generation: request?.generation ?? -1, listsApple: apple, listsGoogle: google)
}
#endif
