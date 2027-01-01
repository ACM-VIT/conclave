#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct S1bLobbyStatusTests {
    static let link = "https://conclave.acmvit.in/rose-sora-luffy"

    static let permissionConfigs: [(MediaPermissionState, Bool)] = [
        (.granted, false), (.notDetermined, true), (.denied, true), (.denied, false), (.restricted, false), (.unavailable, false)
    ]

    private func media(_ microphone: MediaPermissionState, _ camera: MediaPermissionState, askMicrophone: Bool = false,
                       askCamera: Bool = false) -> LobbyMediaSnapshot {
        let device = LobbyDeviceInputs.initial.withPermissions(microphone: microphone, camera: camera,
                                                               canAskAgainMicrophone: askMicrophone, canAskAgainCamera: askCamera)
        return LobbySnapshotPolicy.media(routeId: 1, micIntentOn: false, cameraIntentOn: false, device: device,
                                         avatarName: "Avery", avatarSeed: "")
    }

    private func row(_ kind: LobbyStatusRowKind, _ action: LobbyStatusRowAction, restricted: Bool = false,
                     mediaKind: LobbyMediaKind = .microphone) -> LobbyStatusRowModel {
        LobbyStatusRowModel(kind: kind, mediaKind: mediaKind, restricted: restricted, action: action)
    }

    private func shown(_ media: LobbyMediaSnapshot?, android: Bool) -> LobbyStatusRowModel? {
        LobbyStatusPolicy.row(media: media, supportsRationale: android)
    }

    private func expectedAction(_ priming: PermissionPrimingKind) -> LobbyStatusRowAction {
        switch priming {
        case .rationale: return .allow
        case .openSettings: return .openSettings
        case .none, .restricted: return .none
        }
    }

    @Test func rowsFollowTheMergeRuleForEveryPrimingPairOnBothPlatforms() {
        for android in [true, false] {
            for (micPermission, micAsk) in Self.permissionConfigs {
                for (cameraPermission, cameraAsk) in Self.permissionConfigs {
                    let snapshot = media(micPermission, cameraPermission, askMicrophone: micAsk, askCamera: cameraAsk)
                    let result = shown(snapshot, android: android)
                    let label = "\(android) \(micPermission) \(micAsk) \(cameraPermission) \(cameraAsk)"
                    let mic = PermissionPrimingPolicy.priming(permission: micPermission, canAskAgain: micAsk,
                                                              supportsRationale: android, rationaleDismissed: false)
                    let camera = PermissionPrimingPolicy.priming(permission: cameraPermission, canAskAgain: cameraAsk,
                                                                 supportsRationale: android, rationaleDismissed: false)
                    var expected: LobbyStatusRowModel? = nil
                    if mic == camera && (mic == .openSettings || mic == .restricted) {
                        expected = row(.media, mic == .restricted ? .none : .openSettings, restricted: mic == .restricted)
                    } else if expectedAction(mic) != LobbyStatusRowAction.none {
                        expected = row(.microphone, expectedAction(mic))
                    } else if expectedAction(camera) != LobbyStatusRowAction.none {
                        expected = row(.camera, expectedAction(camera), mediaKind: .camera)
                    } else if mic == .restricted {
                        expected = row(.microphone, .none, restricted: true)
                    } else if camera == .restricted {
                        expected = row(.camera, .none, restricted: true, mediaKind: .camera)
                    }
                    #expect(result == expected, "\(label)")
                    if mic == .rationale || camera == .rationale {
                        #expect(result?.kind != .media, "\(label): no merged row when either priming is askable")
                    }
                    if (mic == .restricted && camera == .openSettings) || (mic == .openSettings && camera == .restricted) {
                        #expect(result?.restricted == false && result?.action == .openSettings,
                                "\(label): a restricted permission never shares a row with a Settings fix")
                    }
                    if !android {
                        #expect(result?.action != .allow, "\(label): iOS has no Allow")
                    }
                }
            }
        }
    }

    @Test func rowVectorsForTheOwnerStates() {
        #expect(shown(media(.denied, .denied), android: false) == row(.media, .openSettings))
        #expect(shown(media(.denied, .denied, askMicrophone: true, askCamera: true), android: false) == row(.media, .openSettings),
                "iOS has no rationale, so both denied always merge")
        #expect(shown(media(.denied, .denied, askMicrophone: true, askCamera: true), android: true) == row(.microphone, .allow),
                "Allow asks for the microphone alone")
        #expect(shown(media(.denied, .denied, askMicrophone: false, askCamera: true), android: true) == row(.microphone, .openSettings))
        #expect(shown(media(.denied, .denied, askMicrophone: true, askCamera: false), android: true) == row(.microphone, .allow))
        #expect(shown(media(.granted, .denied), android: false) == row(.camera, .openSettings, mediaKind: .camera))
        #expect(shown(media(.notDetermined, .denied, askCamera: true), android: true) == row(.camera, .allow, mediaKind: .camera))
        #expect(shown(media(.restricted, .denied), android: false) == row(.camera, .openSettings, mediaKind: .camera))
        #expect(shown(media(.restricted, .restricted), android: true) == row(.media, .none, restricted: true))
        #expect(shown(media(.restricted, .notDetermined), android: false) == row(.microphone, .none, restricted: true))
        #expect(shown(media(.granted, .restricted), android: false) == row(.camera, .none, restricted: true, mediaKind: .camera))
        #expect(shown(media(.granted, .unavailable), android: false) == nil, "camera unavailable is the tile's label, not a row")
        #expect(shown(media(.notDetermined, .notDetermined, askMicrophone: true, askCamera: true), android: true) == nil,
                "the toggle asks; nothing is said before")
        #expect(shown(nil, android: true) == nil)
    }

    private func drive(_ state: PremeetingFixtureState) -> PremeetingPresenter {
        let shell = MeetingShellPresenter(defaults: IsolatedDefaults.make())
        let premeeting = PremeetingPresenter()
        premeeting.nowMillis = { 1793102400000.0 }
        premeeting.bootstrap(user: nil, recents: [])
        let steps = PremeetingFixtureScript.steps(for: state)
        var index = 0
        while index < steps.count && steps[index].delayMillis == 0 {
            shell.apply(steps[index].shell)
            premeeting.apply(PremeetingInputs.from(session: shell.session, base: steps[index].base))
            index += 1
        }
        if PremeetingFixtureScript.isLobbyFixture(state) {
            premeeting.generateRoomCode = { PremeetingFixtureScript.newMeetingCode }
            if let priming = PermissionPrimingFixture.permissions(forState: state.rawValue) {
                premeeting.applyPermissions(microphone: priming.microphone, camera: priming.camera,
                                            canAskAgainMicrophone: priming.canAskAgainMicrophone,
                                            canAskAgainCamera: priming.canAskAgainCamera)
            } else {
                premeeting.applyPermissions(microphone: PremeetingFixtureScript.micPermission(for: state),
                                            camera: PremeetingFixtureScript.cameraPermission(for: state),
                                            canAskAgainMicrophone: PremeetingFixtureScript.canAskAgainMicrophone(for: state),
                                            canAskAgainCamera: PremeetingFixtureScript.canAskAgainCamera(for: state))
            }
            let link = PremeetingFixtureScript.lobbyLink(for: state)
            if !link.isEmpty {
                premeeting.handleIncomingURL(link)
            }
            if PremeetingFixtureScript.opensNewMeeting(for: state) {
                premeeting.newMeeting()
            }
        }
        while index < steps.count {
            shell.apply(steps[index].shell)
            premeeting.apply(PremeetingInputs.from(session: shell.session, base: steps[index].base))
            index += 1
        }
        return premeeting
    }

    private func fixtureRow(_ premeeting: PremeetingPresenter, android: Bool) -> LobbyStatusRowModel? {
        shown(premeeting.lobbyMedia, android: android)
    }

    @Test func theDriveMatchesTheFixtureSessionForImmediateStates() {
        for state in PremeetingFixtureState.allCases where PremeetingFixtureScript.steps(for: state).allSatisfy({ $0.delayMillis == 0 })
            && !WebinarLandingFixtureScript.isWebinarFixture(state) {
            let session = PremeetingFixtureSession(state: state)
            session.start()
            defer { session.stop() }
            let driven = drive(state)
            #expect(session.premeeting.lobbyStatus?.mode == driven.lobbyStatus?.mode, "\(state)")
            #expect(session.premeeting.lobbyStatus?.issue == driven.lobbyStatus?.issue, "\(state)")
            #expect(session.premeeting.lobbyStatus?.card == driven.lobbyStatus?.card, "\(state)")
            #expect(session.premeeting.lobbyStatus?.intent == driven.lobbyStatus?.intent, "\(state)")
            #expect(session.premeeting.lobbyMedia?.micPermission == driven.lobbyMedia?.micPermission, "\(state)")
            #expect(session.premeeting.lobbyMedia?.cameraPermission == driven.lobbyMedia?.cameraPermission, "\(state)")
        }
    }

    @Test func everyFailedFixtureKeepsTheCardAndCanTryAgain() {
        let failed: [(PremeetingFixtureState, EntryCardTitle, EntryCardDetail)] = [
            (.failedNetwork, .couldNotJoin, .checkConnection), (.failedServerBusy, .couldNotJoin, .serverBusy),
            (.joinFailed, .couldNotJoin, .checkConnection), (.failedMedia, .couldNotJoin, .mediaFailed),
            (.failedServerText, .couldNotJoin, .serverText), (.failedOffline, .offline, .connectToJoin),
            (.failedNewMeeting, .couldNotStart, .checkConnection)
        ]
        for (state, title, detail) in failed {
            let premeeting = drive(state)
            #expect(premeeting.lobbyStatus?.mode == .failed, "\(state)")
            #expect(premeeting.lobbyStatus?.card.title == title && premeeting.lobbyStatus?.card.detail == detail, "\(state)")
            #expect(premeeting.lobbyStatus?.card.button == .tryAgain && premeeting.lobbyStatus?.card.isButtonEnabled == true, "\(state)")
        }
        #expect(drive(.failedServerText).lobbyStatus?.card.detailText == "This meeting has been ended by the host")
    }

    @Test func theOwnerShotFixturesShowTheirRows() {
        let offline = drive(.lobbyOffline)
        #expect(fixtureRow(offline, android: true) == row(.microphone, .allow), "shot 1 on Android")
        #expect(fixtureRow(offline, android: false) == row(.microphone, .openSettings), "shot 1 on iOS")

        let askable = drive(.lobbyMediaAskable)
        #expect(fixtureRow(askable, android: true) == row(.microphone, .allow))
        #expect(fixtureRow(askable, android: false) == row(.media, .openSettings))

        let mixed = drive(.lobbyMediaMixed)
        #expect(fixtureRow(mixed, android: true) == row(.microphone, .openSettings))
        #expect(fixtureRow(mixed, android: false) == row(.media, .openSettings))

        let noCamera = drive(.lobbyCameraUnavailable)
        #expect(fixtureRow(noCamera, android: false) == row(.microphone, .openSettings), "shot 2")
        #expect(noCamera.lobbyMedia?.preview == .unavailable)

        #expect(fixtureRow(drive(.lobbyMicRestricted), android: false) == row(.microphone, .none, restricted: true))
        #expect(fixtureRow(drive(.lobbyCameraRestricted), android: true)
                == row(.camera, .none, restricted: true, mediaKind: .camera))
        #expect(fixtureRow(drive(.lobbyPermissionsDenied), android: false) == row(.media, .openSettings))
        #expect(fixtureRow(drive(.lobbyPermissionsRestricted), android: false) == row(.media, .none, restricted: true))
        #expect(fixtureRow(drive(.lobbyPermissionsUndetermined), android: true) == nil)
        #expect(fixtureRow(drive(.lobby), android: false) == row(.camera, .openSettings, mediaKind: .camera))
    }

    @Test func eachRefusalFixtureReachesItsWords() {
        let refusals: [(PremeetingFixtureState, EntryCardTitle, EntryCardDetail, EntryCardButton)] = [
            (.lobbyRoomNotFound, .notFound, .checkCode, .tryAgain), (.lobbySignInRequired, .signInToJoin, .noGuests, .signIn),
            (.lobbyServerText, .couldNotJoin, .serverText, .tryAgain), (.lobbyAppSuspended, .couldNotJoin, .appPaused, .openSettings),
            (.lobbyInviteInvalid, .inviteCode, .codeWrong, .join), (.lobbyUpdateRequired, .updateNeeded, .versionTooOld, .update)
        ]
        for (state, title, detail, button) in refusals {
            let premeeting = drive(state)
            let card = premeeting.lobbyStatus?.card
            #expect(card?.title == title && card?.detail == detail && card?.button == button, "\(state)")
            #expect(card?.isButtonEnabled == true, "\(state)")
        }
    }

    @Test func signingInClearsTheSignInWordsAndOffersJoin() {
        let premeeting = drive(.lobbySignInRequired)
        premeeting.apply(premeeting.currentInputs.withIdentity(isSignedIn: true, accountName: "Avery Chen", accountSeed: "avery"))
        #expect(premeeting.lobbyStatus?.card.title == .readyToJoin && premeeting.lobbyStatus?.card.button == .join)
        #expect(premeeting.lobbyStatus?.card.showsSignIn == false)
    }

    @Test func allowAsksForTheMicrophoneOnlyAndLeavesTheCameraOff() {
        let recorder = S1bLobbyHookRecorder()
        let presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.apply(PremeetingInputs.make(accountName: "Avery"))
        presenter.lobbyHooks = recorder.hooks
        presenter.handleIncomingURL(Self.link)
        presenter.applyPermissions(microphone: PremeetingFixtureScript.micPermission(for: .lobbyMediaAskable),
                                   camera: PremeetingFixtureScript.cameraPermission(for: .lobbyMediaAskable),
                                   canAskAgainMicrophone: PremeetingFixtureScript.canAskAgainMicrophone(for: .lobbyMediaAskable),
                                   canAskAgainCamera: PremeetingFixtureScript.canAskAgainCamera(for: .lobbyMediaAskable))
        #expect(shown(presenter.lobbyMedia, android: true) == row(.microphone, .allow))
        presenter.setMicIntent(true)
        #expect(recorder.permissionRequests == ["microphone"])
        #expect(recorder.intents == ["true:false"], "the camera intent stays off")
    }

    @Test func theColourRolesMapExistingTokens() throws {
        #expect(abs(ContrastRatio.wcag(foreground: DesignTokens.coralDeepHighContrast, background: 0xFFE3E3E6) - 5.65) < 0.01,
                "the glass label on the sampled light glass")
    }
}

@MainActor
private final class S1bLobbyHookRecorder {
    let hooks = LobbyCoreHooks()
    var intents: [String] = []
    var permissionRequests: [String] = []

    init() {
        hooks.setEntryMediaIntent = { [weak self] mic, camera in
            self?.intents.append("\(mic):\(camera)")
        }
        hooks.requestPermission = { [weak self] kind in
            self?.permissionRequests.append(kind)
        }
    }
}
#endif
