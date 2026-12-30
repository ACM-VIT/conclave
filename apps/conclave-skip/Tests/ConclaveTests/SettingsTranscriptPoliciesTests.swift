#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct SettingsTranscriptPoliciesTests {
    static let all = SettingsRowCapabilities.make(screenSharing: true, hostAlertSounds: true, messageNotifications: true,
                                                  callNotificationStatus: true, linkVerification: true, exportDiagnostics: true,
                                                  attendeeChromeAutoHides: true, isSignedIn: true)
    static let none = SettingsRowCapabilities.make()

    static func layout(scope: SettingsScope = .call, isAttendee: Bool = false, isHost: Bool = false,
                       platform: SettingsPlatform = .ios, _ capabilities: SettingsRowCapabilities) -> SettingsLayout {
        SettingsLayout(scope: scope, isAttendee: isAttendee, isHost: isHost, platform: platform, capabilities: capabilities)
    }

    @Test func aCallSplitsSettingsIntoYoursAndEveryones() {
        for platform in SettingsPlatform.allCases {
            let host = Self.layout(isHost: true, platform: platform, Self.all).sections()
            #expect(host.map { $0.section } == [.you, .everyone])
            #expect(host.map { $0.rows } == [
                [.microphone, .output, .camera, .screenSharing, .captions, .voiceMessages, .notifications, .connection, .account, .general],
                [.hostControls, .aiProviders]
            ])
            let guest = Self.layout(platform: platform, Self.none).sections()
            #expect(guest.map { $0.rows } == [
                [.microphone, .output, .camera, .captions, .voiceMessages, .notifications, .connection, .account, .general], [.aiProviders]
            ])
        }
    }

    @Test func everySettingHasOnePlaceInACall() {
        for platform in SettingsPlatform.allCases {
            for isHost in [false, true] {
                let layout = Self.layout(isHost: isHost, platform: platform, Self.all)
                let rows = SettingsRoute.allCases.flatMap { layout.rows($0) }
                #expect(Set(rows).count == rows.count, "\(platform) \(isHost)")
                let opened = Set(layout.rows().compactMap { SettingsRoutePolicy.rowRoute($0) })
                #expect(opened.count == layout.rows().count - 1, "captions switch in place, every other row opens its own page")
            }
        }
    }

    @Test func hostSoundsAreInNotificationsForHostsOnly() {
        #expect(Self.layout(isHost: true, Self.all).rows(.notifications) == [.messageNotifications, .chatPreviews, .knockSound, .handSound])
        #expect(Self.layout(Self.all).rows(.notifications) == [.messageNotifications, .chatPreviews])
        #expect(Self.layout(isHost: true, platform: .android, Self.none).rows(.notifications) == [.chatPreviews])
        #expect(Self.layout(platform: .android, Self.all).rows(.notifications) == [.messageNotifications, .callNotification, .chatPreviews])
    }

    @Test func accountShowsSignOutOnlyWhenSignedIn() {
        #expect(Self.layout(Self.all).sections(.account).map { $0.rows } == [[.name, .identity], [.signOut]])
        #expect(Self.layout(Self.none).sections(.account).map { $0.rows } == [[.name]])
    }

    @Test func generalFollowsThePlatform() {
        #expect(Self.layout(Self.all).sections(.general).map { $0.rows } == [
            [.appearance, .alwaysShowControls, .haptics], [.crashReports, .exportDiagnostics, .terms, .privacy, .support, .version]
        ])
        #expect(Self.layout(platform: .android, Self.all).sections(.general).map { $0.rows } == [
            [.appearance, .alwaysShowControls, .captionStyle, .openLinks], [.crashReports, .exportDiagnostics, .terms, .privacy, .support, .version]
        ])
        #expect(!Self.layout(platform: .android, Self.none).rows(.general).contains(.openLinks))
    }

    @Test func settingsOutsideACallHoldNoRowThatNeedsOne() {
        for platform in SettingsPlatform.allCases {
            let layout = Self.layout(scope: .app, isHost: true, platform: platform, Self.all)
            let rows = Set(layout.rows() + layout.rows(.notifications))
            let needsCall: Set<SettingsRowID> = [.microphone, .output, .camera, .cameraFacing, .screenSharing, .connection, .account,
                                                 .hostControls, .aiProviders, .knockSound, .handSound, .name, .identity, .signOut]
            #expect(rows.isDisjoint(with: needsCall), "\(platform)")
        }
        #expect(Self.layout(scope: .app, Self.all).sections().map { $0.rows } == [
            [.noiseSuppression, .mirror, .cameraQuality, .dataSaver, .captions], [.voiceMessages, .notifications],
            [.appearance, .alwaysShowControls, .haptics], [.crashReports, .exportDiagnostics, .version]
        ])
    }

    @Test func attendeesKeepOnlyWhatAffectsWatching() {
        #expect(Self.layout(isAttendee: true, isHost: true, Self.none).rows() == [
            .dataSaver, .appearance, .haptics, .crashReports, .terms, .privacy, .support, .version
        ])
        #expect(Self.layout(isAttendee: true, platform: .android, Self.all).rows() == [
            .dataSaver, .appearance, .alwaysShowControls, .crashReports, .exportDiagnostics, .terms, .privacy, .support, .version
        ])
    }

    @Test func routesMapDestinationsAndHostPages() {
        #expect(SettingsRoutePolicy.initialPath(destination: .settingsVoice) == [.voice])
        #expect(SettingsRoutePolicy.initialPath(destination: .settingsAudio).isEmpty)
        for page in PeopleRoute.allCases where page != .root {
            let route = SettingsRoutePolicy.hostRoute(page)
            #expect(SettingsRoutePolicy.peopleRoute(route) == page)
            #expect(SettingsRoutePolicy.hostRouteForPeopleRoute(rawValue: page.rawValue) == route)
        }
        #expect(SettingsRoutePolicy.hostRoute(.root) == .hostControls)
        #expect(SettingsRoutePolicy.peopleRoute(.voice) == nil)
        #expect(SettingsRoutePolicy.hostRouteForPeopleRoute(rawValue: "nope") == nil)
        #expect(SettingsRoutePolicy.pathAfterHostLoss([.voice, .hostControls, .hostInviteCode]) == [.voice])
        #expect(SettingsRoutePolicy.pathAfterHostLoss([.microphone]) == [.microphone])
        #expect(SettingsRoute.allCases.compactMap { SettingsRoutePolicy.legalPage($0) } == LegalPage.allCases)
        #expect(SettingsRoute.hostCustomLink.rawValue == "hostCustomLink")
    }

    @Test func aiPagesRoundTripThroughTheirRoutes() {
        for use in RoomAIUse.allCases { #expect(SettingsRoutePolicy.aiUse(SettingsRoutePolicy.aiUseRoute(use)) == use) }
        for provider in RoomAIProvider.allCases {
            #expect(SettingsRoutePolicy.aiProvider(SettingsRoutePolicy.aiProviderRoute(provider)) == provider)
        }
        #expect(SettingsRoutePolicy.aiUse(.aiProviders) == nil && SettingsRoutePolicy.aiProvider(.aiAssistant) == nil)
        #expect(SettingsRoutePolicy.pathAfterHostLoss([.aiProviders, .aiOpenAI]) == [.aiProviders, .aiOpenAI])
    }

    @Test func settingsStoresUseTheirKeysAndDefaults() {
        let defaults = Self.freshDefaults()
        #expect(SettingsPreferences.noiseSuppression(defaults: defaults))
        #expect(!SettingsPreferences.alwaysShowControls(defaults: defaults))
        #expect(SettingsPreferences.haptics(defaults: defaults))
        #expect(!SettingsPreferences.knockSound(defaults: defaults) && !SettingsPreferences.handSound(defaults: defaults))
    }

    @Test func aChangeInTheAppScopeReadsTheSameInTheNextCall() {
        let defaults = Self.freshDefaults()
        let app = SettingsPresenter(scope: .app, platform: .ios, defaults: defaults)
        app.setCaptions(true)
        app.setNoiseSuppression(false)
        app.setShowsChatPreviews(false)
        app.setAlwaysShowControls(true)
        let call = SettingsPresenter(scope: .call, platform: .ios, defaults: defaults)
        call.apply(SettingsFixtureState.guest.inputs())
        #expect(call.chat.captionsOn)
        #expect(!call.audio.noiseSuppressionOn)
        #expect(!call.chat.showsChatPreviews)
        #expect(call.general.alwaysShowControls)

        #expect(!app.dispatchedKinds.contains(SettingsCommandKind.setNoiseSuppression.rawValue))
    }

    @Test func preferenceWritesTellTheCoreWhichStoreChanged() {
        let presenter = SettingsPresenter(scope: .call, platform: .ios, defaults: Self.freshDefaults())
        let core = SettingsRecordingCore()
        core.install(on: presenter)
        presenter.apply(SettingsFixtureState.host.inputs())
        presenter.setKnockSound(true)
        presenter.setKnockSound(true)
        presenter.setHandSound(true)
        presenter.setCaptions(true)
        #expect(core.calls == ["preferenceChanged", "preferenceChanged", "preferenceChanged"])
        #expect(presenter.general.knockSoundOn && presenter.general.handSoundOn && presenter.chat.captionsOn)
    }

    @Test func refreshPicksUpAStoreWrittenElsewhere() {
        let defaults = Self.freshDefaults()
        let presenter = SettingsPresenter(scope: .call, platform: .ios, defaults: defaults)
        let before = presenter.chat.revision
        CaptionsPreference.set(!presenter.chat.captionsOn, defaults: defaults)
        presenter.refreshPreferences()
        #expect(presenter.chat.revision == before + 1)
        presenter.refreshPreferences()
        #expect(presenter.chat.revision == before + 1)
    }

    @Test func snapshotsAreEqualityGuardedAndPerSection() {
        let presenter = SettingsPresenter(scope: .call, platform: .ios, defaults: Self.freshDefaults())
        presenter.apply(SettingsFixtureState.guest.inputs())
        let audio = presenter.audio.revision, video = presenter.video.revision, account = presenter.account.revision
        presenter.apply(SettingsFixtureState.guest.inputs())
        #expect(presenter.audio.revision == audio && presenter.video.revision == video)

        let flipped = SettingsInputs.make(callSession: 1, roomId: "fixture-room", isJoined: true, isMuted: false, isFrontCamera: false,
                                          canFlipCamera: true, connection: .good, savedDisplayName: "Avery Lee", account: .guest,
                                          noiseSuppressionLive: true, hasCore: true)
        presenter.apply(flipped)
        #expect(presenter.video.revision == video + 1 && presenter.video.cameraFacing == "back")
        #expect(presenter.audio.revision == audio && presenter.account.revision == account)
    }

    @Test func recoveringDisablesHostControlsAndTheNameButNotMedia() {
        let presenter = SettingsPresenter(scope: .call, platform: .ios, defaults: Self.freshDefaults())
        presenter.apply(SettingsFixtureState.recovering.inputs())
        #expect(presenter.general.isRecovering && presenter.general.hostReason == .reconnecting)
        #expect(!presenter.account.canEditName && presenter.account.nameReason == .reconnecting)
        #expect(presenter.audio.noiseSuppression == .available)
        #expect(presenter.video.canFlipCamera)
    }

    @Test func audioOnlyDisablesTheCameraWithItsReason() {
        let presenter = SettingsPresenter(scope: .call, platform: .ios, defaults: Self.freshDefaults())
        presenter.apply(SettingsFixtureState.audioOnly.inputs())
        #expect(!presenter.video.canFlipCamera && presenter.video.flipReason == .audioOnly)
        #expect(presenter.setCameraFacing(front: false) == .ignored)
    }

    @Test func cameraFlipDispatchesOnlyAChange() {
        let presenter = SettingsPresenter(scope: .call, platform: .android, defaults: Self.freshDefaults())
        let core = SettingsRecordingCore()
        core.install(on: presenter)
        presenter.apply(SettingsFixtureState.guest.inputs())
        #expect(presenter.setCameraFacing(front: true) == .ignored)
        #expect(presenter.setCameraFacing(front: false) == .dispatched)
        #expect(core.calls == ["setCameraFacing"])
    }

    @Test func namePolicyStatusAndEditability() {
        #expect(SettingsNamePolicy.status(isSaving: true, refusal: "", draft: "A", saved: "B", hasEdited: true) == .saving)
        #expect(SettingsNamePolicy.status(isSaving: false, refusal: "renameRateLimited", draft: "A", saved: "B", hasEdited: true) == .failed)
        #expect(SettingsNamePolicy.status(isSaving: false, refusal: "", draft: " Avery  Lee ", saved: "Avery Lee", hasEdited: true) == .saved)
        #expect(SettingsNamePolicy.status(isSaving: false, refusal: "", draft: "Avery Lee", saved: "Avery Lee", hasEdited: false) == .idle)
        #expect(SettingsNamePolicy.canEdit(isJoined: true, isAttendee: false, isRecovering: false, isOffline: false, isRenameDisabled: false))
        #expect(!SettingsNamePolicy.canEdit(isJoined: true, isAttendee: false, isRecovering: false, isOffline: false, isRenameDisabled: true))
        #expect(!SettingsNamePolicy.canEdit(isJoined: true, isAttendee: true, isRecovering: false, isOffline: false, isRenameDisabled: false))
        #expect(!SettingsNamePolicy.canEdit(isJoined: false, isAttendee: false, isRecovering: false, isOffline: false, isRenameDisabled: false))
    }

    @Test func signOutIsSingleFlightWithTheGenerationAndRoomGuard() throws {
        let presenter = SettingsPresenter(scope: .call, platform: .ios, defaults: Self.freshDefaults())
        var commands: [SettingsCommand] = []
        presenter.onCommand = { commands.append($0) }
        presenter.apply(SettingsFixtureState.host.inputs())
        presenter.signOut()
        presenter.signOut()
        #expect(commands.count == 1 && commands[0].kind == .signOut)
        try #require(commands.count == 1)
        #expect(presenter.account.signOutPending)

        presenter.signOutFinished(generation: commands[0].generation + 1)
        #expect(presenter.account.signOutPending)
        presenter.signOutFinished(generation: commands[0].generation)
        #expect(!presenter.account.signOutPending)
        #expect(SettingsSignOutCompletionPolicy.shouldApply(generation: 2, currentGeneration: 2, actionRoomId: "room-a", currentRoomId: "room-a"))
        #expect(!SettingsSignOutCompletionPolicy.shouldApply(generation: 2, currentGeneration: 2, actionRoomId: "room-a", currentRoomId: "room-b"))
        #expect(!SettingsSignOutCompletionPolicy.shouldApply(generation: 1, currentGeneration: 2, actionRoomId: "room-a", currentRoomId: "room-a"))
    }

    @Test func guestsAndTheAppScopeCannotSignOutHere() {
        let guest = SettingsPresenter(scope: .call, platform: .ios, defaults: Self.freshDefaults())
        var count = 0
        guest.onCommand = { if $0.kind == .signOut { count += 1 } }
        guest.apply(SettingsFixtureState.guest.inputs())
        guest.signOut()
        let app = SettingsPresenter(scope: .app, platform: .ios, defaults: Self.freshDefaults())
        app.onCommand = { if $0.kind == .signOut { count += 1 } }
        app.signOut()
        #expect(count == 0)
    }

    @Test func aNewCallSessionClearsAPendingSignOut() {
        let presenter = SettingsPresenter(scope: .call, platform: .ios, defaults: Self.freshDefaults())
        presenter.onCommand = { _ in }
        presenter.apply(SettingsFixtureState.host.inputs(callSession: 1))
        presenter.signOut()
        presenter.apply(SettingsFixtureState.host.inputs(callSession: 2))
        #expect(!presenter.account.signOutPending)
    }

    static func freshDefaults() -> UserDefaults {
        IsolatedDefaults.make()
    }

    static func matches(_ pattern: String, in text: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let range = NSRange(text.startIndex..., in: text)
        return regex.matches(in: text, range: range).compactMap { match in
            guard match.numberOfRanges > 1, let found = Range(match.range(at: 1), in: text) else { return nil }
            return String(text[found])
        }
    }
}
#endif
