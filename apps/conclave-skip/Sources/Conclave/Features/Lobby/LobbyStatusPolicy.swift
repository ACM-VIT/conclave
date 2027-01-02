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
        let devices = media.audioOnlyOn ? [microphone] : [microphone, camera]
        for device in devices {
            if device.kind == media.refusedKind && device.priming != PermissionPrimingKind.none { return row(device) }
        }
        for device in devices {
            if rowAction(device.priming) != LobbyStatusRowAction.none { return row(device) }
        }
        for device in devices {
            if device.priming == PermissionPrimingKind.restricted { return row(device) }
        }
        return nil
    }

    private static func row(_ device: PermissionPrimingModel) -> LobbyStatusRowModel {
        LobbyStatusRowModel(kind: device.kind == .camera ? LobbyStatusRowKind.camera : LobbyStatusRowKind.microphone,
                            mediaKind: device.kind, restricted: device.priming == .restricted, action: rowAction(device.priming))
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
