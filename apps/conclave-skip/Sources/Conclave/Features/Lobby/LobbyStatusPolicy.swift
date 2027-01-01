import Foundation

enum LobbyStatusRowKind: String, CaseIterable, Equatable {
    case microphone, camera, media
}

enum LobbyStatusRowAction: String, CaseIterable, Equatable {
    case none, openSettings, allow
}

struct LobbyStatusRowModel: Equatable {
    let kind: LobbyStatusRowKind
    let mediaKind: LobbyMediaKind
    let restricted: Bool
    let action: LobbyStatusRowAction
}

enum LobbyStatusPolicy {
    static func row(media: LobbyMediaSnapshot?, supportsRationale: Bool) -> LobbyStatusRowModel? {
        guard let media else { return nil }
        let microphone = PermissionPrimingPolicy.model(kind: .microphone, permission: media.micPermission,
                                                       canAskAgain: media.canAskAgainMicrophone,
                                                       supportsRationale: supportsRationale, rationaleDismissed: false)
        let camera = PermissionPrimingPolicy.model(kind: .camera, permission: media.cameraPermission,
                                                   canAskAgain: media.canAskAgainCamera,
                                                   supportsRationale: supportsRationale, rationaleDismissed: false)
        if !media.audioOnlyOn && microphone.priming == camera.priming
            && (microphone.priming == .openSettings || microphone.priming == .restricted) {
            let restricted = microphone.priming == .restricted
            return LobbyStatusRowModel(kind: .media, mediaKind: .microphone, restricted: restricted,
                                       action: restricted ? LobbyStatusRowAction.none : LobbyStatusRowAction.openSettings)
        }
        if rowAction(microphone.priming) != LobbyStatusRowAction.none {
            return LobbyStatusRowModel(kind: .microphone, mediaKind: .microphone, restricted: false,
                                       action: rowAction(microphone.priming))
        }
        if !media.audioOnlyOn && rowAction(camera.priming) != LobbyStatusRowAction.none {
            return LobbyStatusRowModel(kind: .camera, mediaKind: .camera, restricted: false,
                                       action: rowAction(camera.priming))
        }
        if microphone.priming == .restricted {
            return LobbyStatusRowModel(kind: .microphone, mediaKind: .microphone, restricted: true, action: .none)
        }
        if !media.audioOnlyOn && camera.priming == .restricted {
            return LobbyStatusRowModel(kind: .camera, mediaKind: .camera, restricted: true, action: .none)
        }
        return nil
    }

    private static func rowAction(_ priming: PermissionPrimingKind) -> LobbyStatusRowAction {
        switch priming {
        case .rationale:
            return .allow
        case .openSettings:
            return .openSettings
        case .none, .restricted:
            return .none
        }
    }
}
