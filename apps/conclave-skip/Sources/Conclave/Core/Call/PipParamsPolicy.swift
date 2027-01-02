import Foundation

struct PipAspect: Equatable {
    let width: Int
    let height: Int

    static let standard = PipAspect(width: 16, height: 9)

    static let widest = PipAspect(width: 239, height: 100)

    static let tallest = PipAspect(width: 100, height: 239)

    static let square = PipAspect(width: 1, height: 1)

    var ratio: Double { Double(width) / Double(height) }
}

struct PipSourceRect: Equatable {
    let left: Int
    let top: Int
    let right: Int
    let bottom: Int
}

enum PipActionKind: String, CaseIterable, Equatable {
    case mute, unmute, cameraOn, cameraOff, leave
}

enum PipSubtitleKind: String, CaseIterable, Equatable {
    case none, muted, reconnecting, onHold
}

enum PipMinimizeAction: String, CaseIterable, Equatable {
    case enterPictureInPicture, moveTaskToBack
}

struct PipParamsModel: Equatable {
    let presenceSession: Int
    let aspect: PipAspect

    let sourceRect: PipSourceRect?
    let actions: [PipActionKind]
    let autoEnterEnabled: Bool

    let title: String
    let subtitle: PipSubtitleKind

    static let inactive = PipParamsModel(presenceSession: 0, aspect: PipAspect.standard, sourceRect: nil,
                                         actions: [PipActionKind.leave], autoEnterEnabled: false, title: "",
                                         subtitle: PipSubtitleKind.none)
}

enum PipParamsPolicy {

    static let maxAspectRatio: Double = 2.39

    static func aspect(width: Int, height: Int) -> PipAspect {
        if width <= 0 || height <= 0 { return PipAspect.standard }
        let ratio = Double(width) / Double(height)
        if ratio > maxAspectRatio { return PipAspect.widest }
        if ratio < 1.0 / maxAspectRatio { return PipAspect.tallest }
        let divisor = greatestCommonDivisor(width, height)
        return PipAspect(width: width / divisor, height: height / divisor)
    }

    static func actions(isMuted: Bool, isCameraOn: Bool, canUseCamera: Bool, isAttendee: Bool) -> [PipActionKind] {
        if isAttendee { return [PipActionKind.leave] }
        var kinds: [PipActionKind] = [isMuted ? PipActionKind.unmute : PipActionKind.mute]
        if canUseCamera { kinds.append(isCameraOn ? PipActionKind.cameraOff : PipActionKind.cameraOn) }
        kinds.append(PipActionKind.leave)
        return kinds
    }

    static func shown(_ kinds: [PipActionKind], limit: Int) -> [PipActionKind] {
        if limit <= 0 || kinds.count <= limit { return kinds }
        var result = kinds.filter { $0 != PipActionKind.cameraOn && $0 != PipActionKind.cameraOff }
        while result.count > limit { result.removeFirst() }
        return result
    }

    static func subtitle(phase: CallPresencePhase, isMuted: Bool, isAttendee: Bool) -> PipSubtitleKind {
        if phase == .recovering { return PipSubtitleKind.reconnecting }
        if phase == .onHold { return PipSubtitleKind.onHold }
        if isMuted && !isAttendee { return PipSubtitleKind.muted }
        return PipSubtitleKind.none
    }

    static func isEligiblePhase(_ phase: CallPresencePhase) -> Bool {
        phase == .live || phase == .recovering || phase == .onHold
    }

    static func params(snapshot: CallPresenceSnapshot, availability: PipAvailability, canUseCamera: Bool,
                       current: PipAspect?) -> PipParamsModel {
        let target = snapshot.pipTarget
        let shape = PipShapePolicy.shape(showsWholePicture: target?.showsWholePicture ?? false, isGroup: target?.isGroup ?? false,
                                         pictureWidth: target?.videoWidth ?? 0, pictureHeight: target?.videoHeight ?? 0, current: current)
        return PipParamsModel(
            presenceSession: snapshot.presenceSession,
            aspect: shape,
            sourceRect: PipShapePolicy.sourceRect(target, shape: shape),
            actions: actions(isMuted: snapshot.isMuted, isCameraOn: snapshot.isCameraOn,
                             canUseCamera: canUseCamera && (snapshot.isCameraOn || !snapshot.isAudioOnly),
                             isAttendee: snapshot.isAttendee),
            autoEnterEnabled: availability == .eligible,
            title: snapshot.title,
            subtitle: subtitle(phase: snapshot.phase, isMuted: snapshot.isMuted, isAttendee: snapshot.isAttendee)
        )
    }

    static func actionTitleName(_ kind: PipActionKind) -> String {
        switch kind {
        case .mute: return "stg_pip_mute"
        case .unmute: return "stg_pip_unmute"
        case .cameraOn: return "stg_pip_camera_on"
        case .cameraOff: return "stg_pip_camera_off"
        case .leave: return "ds_leave_call"
        }
    }

    static func actionDrawableName(_ kind: PipActionKind) -> String {
        switch kind {
        case .mute: return "conclave_mic_fill1"
        case .unmute: return "conclave_mic_off_fill1"
        case .cameraOn: return "conclave_videocam_off_fill1"
        case .cameraOff: return "conclave_videocam_fill1"
        case .leave: return "conclave_call_end_fill1"
        }
    }

    static func subtitleName(_ kind: PipSubtitleKind) -> String {
        switch kind {
        case .none: return ""
        case .muted: return "stg_pip_muted"
        case .reconnecting: return "sys_pip_reconnecting"
        case .onHold: return "sys_pip_on_hold"
        }
    }

    static func readout(_ model: PipParamsModel) -> String {
        var rect = "none"
        if let source = model.sourceRect {
            rect = String(source.left) + "," + String(source.top) + "," + String(source.right) + "," + String(source.bottom)
        }
        return "aspect=" + String(model.aspect.width) + ":" + String(model.aspect.height) + " rect=" + rect
            + " autoEnter=" + (model.autoEnterEnabled ? "1" : "0")
    }

    private static func greatestCommonDivisor(_ first: Int, _ second: Int) -> Int {
        var a = first
        var b = second
        while b != 0 {
            let remainder = a % b
            a = b
            b = remainder
        }
        return a == 0 ? 1 : a
    }
}

enum PipAvailabilityPolicy {
    static func availability(
        isSupported: Bool,
        isAllowedByUser: Bool,
        isSuppressed: Bool,
        isActive: Bool,
        phase: CallPresencePhase
    ) -> PipAvailability {
        if !isSupported { return .unsupported }
        if isActive { return .active }
        if !isAllowedByUser { return .disabledByUser }
        if !PipParamsPolicy.isEligiblePhase(phase) { return .notEligible }
        if isSuppressed { return .suppressed }
        return .eligible
    }
}

enum PipEntryPolicy {

    static func minimize(availability: PipAvailability) -> PipMinimizeAction {
        availability == .eligible ? PipMinimizeAction.enterPictureInPicture : PipMinimizeAction.moveTaskToBack
    }

    static func entersOnUserLeaveHint(api: Int, availability: PipAvailability, isRequestingCapture: Bool) -> Bool {
        api < 31 && availability == .eligible && !isRequestingCapture
    }
}

enum PipContentKind: String, CaseIterable, Equatable {
    case picture, avatar, empty
}

enum PipStatus: String, CaseIterable, Equatable {
    case none, reconnecting, onHold, audioPaused
}

enum PipTitleKind: String, CaseIterable, Equatable {
    case none, person, presenter, pageSharer, yourPage, alone, asking, askingMany, waiting
}

struct PipAsking: Equatable {
    let name: String
    let count: Int

    static let none = PipAsking(name: "", count: 0)
}

struct PipLabelModel: Equatable {
    let status: PipStatus
    let title: PipTitleKind
    let name: String
    let count: Int
    let showsYouAreMuted: Bool
    let saysYou: Bool

    static let none = PipLabelModel(status: PipStatus.none, title: PipTitleKind.none, name: "", count: 0,
                                    showsYouAreMuted: false, saysYou: false)

    var isEmpty: Bool { status == .none && title == .none && !showsYouAreMuted }

    var shortTitle: PipTitleKind {
        switch title {
        case .presenter, .pageSharer: return PipTitleKind.person
        case .asking, .askingMany: return PipTitleKind.waiting
        case .yourPage: return PipTitleKind.none
        case .none, .person, .alone, .waiting: return title
        }
    }
}

struct PipContentModel: Equatable {
    let kind: PipContentKind
    let userId: String
    let name: String
    let label: PipLabelModel
}

enum PipContentPolicy {
    static let titleMinWidth = 120.0
    static let sayYouMinWidth = 150.0

    static func avatarDiameter(windowWidth: Double, windowHeight: Double) -> Double {
        min(96.0, max(28.0, min(windowWidth, windowHeight) * 0.4))
    }

    static func status(phase: CallPresencePhase, interruption: AudioInterruptionKind) -> PipStatus {
        if phase == .recovering { return PipStatus.reconnecting }
        if phase == .onHold { return PipStatus.onHold }
        if phase == .live && interruption == .otherAudio { return PipStatus.audioPaused }
        return PipStatus.none
    }

    static func content(choice: PipTargetChoice, person: String, page: PipPage, hasPicture: Bool, isGroup: Bool, isYouMuted: Bool,
                        asking: PipAsking, status: PipStatus, windowWidth: Double) -> PipContentModel {
        let name = choice.isPage ? page.sharerName : person
        var kind = PipContentKind.avatar
        if choice.isEmpty {
            kind = PipContentKind.empty
        } else if hasPicture {
            kind = PipContentKind.picture
        }
        return PipContentModel(kind: kind, userId: choice.userId, name: name,
                               label: label(choice: choice, name: name, page: page, hasPicture: hasPicture, isGroup: isGroup,
                                            isYouMuted: isYouMuted, asking: asking, status: status, windowWidth: windowWidth))
    }

    private static func label(choice: PipTargetChoice, name: String, page: PipPage, hasPicture: Bool, isGroup: Bool,
                              isYouMuted: Bool, asking: PipAsking, status: PipStatus, windowWidth: Double) -> PipLabelModel {
        if status != .none {
            return PipLabelModel(status: status, title: PipTitleKind.none, name: "", count: 0, showsYouAreMuted: false, saysYou: false)
        }
        let kind = title(choice: choice, page: page, hasPicture: hasPicture, isGroup: isGroup, asking: asking)
        let hasRoomForTitle = windowWidth >= titleMinWidth || !isYouMuted
        return PipLabelModel(status: PipStatus.none, title: hasRoomForTitle ? kind : PipTitleKind.none,
                             name: kind == .asking ? asking.name : name, count: asking.count, showsYouAreMuted: isYouMuted,
                             saysYou: isYouMuted && kind != .alone && windowWidth >= sayYouMinWidth)
    }

    private static func title(choice: PipTargetChoice, page: PipPage, hasPicture: Bool, isGroup: Bool, asking: PipAsking) -> PipTitleKind {
        if asking.count > 1 || (asking.count == 1 && asking.name.isEmpty) { return PipTitleKind.askingMany }
        if asking.count == 1 { return PipTitleKind.asking }
        if choice.isEmpty || choice.isLocal { return PipTitleKind.alone }
        if choice.isShare { return PipTitleKind.presenter }
        if choice.isPage {
            if page.isYours { return PipTitleKind.yourPage }
            return page.sharerName.isEmpty ? PipTitleKind.none : PipTitleKind.pageSharer
        }
        return isGroup || !hasPicture ? PipTitleKind.person : PipTitleKind.none
    }
}

enum PipStageLayoutPolicy {
    static func pictureHeight(_ choice: PipTargetChoice, isGroup: Bool, pictureRatio: Double, width: Double, height: Double) -> Double {
        if !choice.showsWholePicture && !isGroup { return max(1.0, height) }
        let aboveLabel = height - PipShapePolicy.labelHeight
        if !choice.showsWholePicture || pictureRatio <= 0.0 { return max(1.0, aboveLabel) }
        return max(1.0, min(aboveLabel, width / pictureRatio))
    }

    static func labelHeight(_ choice: PipTargetChoice, pictureRatio: Double, width: Double, height: Double) -> Double {
        if !choice.showsWholePicture { return PipShapePolicy.labelHeight }
        return max(PipShapePolicy.labelHeight,
                   height - pictureHeight(choice, isGroup: false, pictureRatio: pictureRatio, width: width, height: height))
    }

    static func isHidden(_ slotId: String, shown: PipTargetChoice, next: PipTargetChoice) -> Bool {
        slotId != shown.slotId && slotId != next.slotId
    }

    static func frames(shown: PipTargetChoice, next: PipTargetChoice, slots: [StageSlot], stageFrames: [StageFrame], isGroup: Bool,
                       shownRatio: Double = 0.0, width: Double, height: Double) -> [StageFrame] {
        if width <= 0 || height <= 0 { return [] }
        var frames: [StageFrame] = []
        for choice in [shown, next] {
            if choice.isEmpty { continue }
            frames.append(StageFrame(slotId: choice.slotId, x: choice == shown ? 0.0 : width, y: 0.0, width: width,
                                     height: pictureHeight(choice, isGroup: isGroup, pictureRatio: choice == shown ? shownRatio : 0.0,
                                                           width: width, height: height)))
        }
        for slot in slots {
            if !isHidden(slot.id, shown: shown, next: next) { continue }
            let home = StageLayoutPolicy.find(slot.id, in: stageFrames) ?? StageFrame(slotId: slot.id, x: 0.0, y: 0.0, width: width, height: height)
            frames.append(StageFrame(slotId: slot.id, x: width + home.x, y: home.y, width: home.width, height: home.height))
        }
        return frames
    }

    static func slots(_ slots: [StageSlot], shown: PipTargetChoice, next: PipTargetChoice) -> [StageSlot] {
        var result = slots
        for choice in [shown, next] {
            if choice.isEmpty || choice.isPage || result.contains(where: { $0.id == choice.slotId }) { continue }
            result.append(StageSlot(id: choice.slotId, role: choice.isShare ? .share : .grid, userId: choice.userId,
                                    fit: choice.isShare ? .fit : .fill))
        }
        return result
    }
}

enum ExternalHandoffKind: String, CaseIterable, Equatable {

    case webLink

    case otherApp
    case meetingShare
    case transcriptShare
    case photoPicker

    case mediaProjectionConsent
    case permissionDialog

    case systemSettings
}

enum ExternalHandoffPolicy {

    static func suppressesAutoEnter(_ kind: ExternalHandoffKind) -> Bool {
        kind != .systemSettings
    }

    static func reason(_ kind: ExternalHandoffKind) -> String {
        switch kind {
        case .webLink: return "chat_link"
        case .otherApp: return "external_app"
        case .meetingShare: return "meeting_share"
        case .transcriptShare: return "transcript_share"
        case .photoPicker: return "photo_picker"
        case .mediaProjectionConsent: return "media_projection"
        case .permissionDialog: return "permission"
        case .systemSettings: return "settings"
        }
    }

    static func kind(url: String) -> ExternalHandoffKind {
        let lower = url.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") { return .webLink }
        return .otherApp
    }

    static func readout(count: Int, lastReason: String) -> String {
        String(count) + " " + (lastReason.isEmpty ? "none" : lastReason)
    }
}
