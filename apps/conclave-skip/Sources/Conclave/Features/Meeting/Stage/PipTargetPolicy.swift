import Foundation
import Observation

struct PipTargetChoice: Equatable {
    let slotId: String
    let userId: String
    let isShare: Bool
    var isLocal: Bool = false

    static let none = PipTargetChoice(slotId: "", userId: "", isShare: false)

    var isEmpty: Bool { slotId.isEmpty }

    var isPage: Bool { slotId == StageSlot.activityId }

    var showsWholePicture: Bool { isShare || isPage }
}

struct PipPage: Equatable {
    let isDrawn: Bool
    let isYours: Bool
    let sharerName: String

    static let none = PipPage(isDrawn: false, isYours: false, sharerName: "")

    static func make(_ model: BrowserPageModel) -> PipPage {
        let isDrawn = model.isActive && model.hasPicture && model.notice != .undrawable && model.notice != .unreachable
        return PipPage(isDrawn: isDrawn, isYours: model.isYouSharing, sharerName: model.sharerName)
    }
}

struct RendererFrameSize: Equatable {
    let width: Int
    let height: Int

    static let zero = RendererFrameSize(width: 0, height: 0)

    var ratio: Double { width > 0 && height > 0 ? Double(width) / Double(height) : 0.0 }
}

enum PipTargetPolicy {

    static func choose(inputs: StageInputs, layout: StageLayoutSnapshot, speakerUserId: String = "",
                       page: PipPage = PipPage.none) -> PipTargetChoice {
        if page.isDrawn && hasPage(layout) {
            return PipTargetChoice(slotId: StageSlot.activityId, userId: "", isShare: false)
        }
        let local = inputs.localUserId
        let share = inputs.screenShareUserId
        if !share.isEmpty && share != local && !inputs.isLocalScreenSharing {
            if let presenter = inputs.participant(share), !presenter.isLocal {
                return PipTargetChoice(slotId: StageSlot.shareId(share), userId: share, isShare: true)
            }
        }
        return choosePerson(inputs: inputs, layout: layout, speakerUserId: speakerUserId)
    }

    static func choosePerson(inputs: StageInputs, layout: StageLayoutSnapshot, speakerUserId: String,
                             keeping shown: PipTargetChoice = PipTargetChoice.none) -> PipTargetChoice {
        let local = inputs.localUserId
        if inputs.isWebinarAttendee && !inputs.webinarSpeakerUserId.isEmpty && inputs.webinarSpeakerUserId != local {
            return person(inputs.webinarSpeakerUserId)
        }
        let pinned = layout.pinnedUserId.isEmpty ? inputs.pinnedUserId : layout.pinnedUserId
        if !pinned.isEmpty && pinned != local, let row = inputs.participant(pinned), !row.isLocal {
            return person(pinned)
        }
        if !speakerUserId.isEmpty && speakerUserId != local, let row = inputs.participant(speakerUserId), !row.isLocal {
            return person(row.userId)
        }
        if !shown.showsWholePicture && !shown.isLocal && hasPicture(shown, inputs: inputs) { return shown }
        let featured = layout.featuredUserId
        if !featured.isEmpty && featured != local, let row = inputs.participant(featured), !row.isLocal, hasVideo(row) {
            return person(featured)
        }
        let remotes = remotesInJoinOrder(inputs, localUserId: local)
        for row in remotes {
            if hasVideo(row) { return person(row.userId) }
        }
        if let first = remotes.first {
            return person(first.userId)
        }
        if local.isEmpty || inputs.isWebinarAttendee || inputs.participant(local) == nil { return PipTargetChoice.none }
        return PipTargetChoice(slotId: StageSlot.participantId(local), userId: local, isShare: false, isLocal: true)
    }

    static func hasPage(_ layout: StageLayoutSnapshot) -> Bool {
        layout.kind.isActivity && layout.activityKind == ActivityKind.browser.rawValue
    }

    static func hasPicture(_ choice: PipTargetChoice, inputs: StageInputs) -> Bool {
        choice.isPage || !videoKey(choice, inputs: inputs).isEmpty
    }

    static func videoKey(_ choice: PipTargetChoice, inputs: StageInputs) -> String {
        if choice.isEmpty || choice.isPage { return "" }
        guard let row = inputs.participant(choice.userId) else { return "" }
        if choice.isShare { return row.shareVideoKey }
        if row.isCameraOff || (choice.isLocal && inputs.isCameraPaused) { return "" }
        return row.videoKey
    }

    static func isPresent(_ choice: PipTargetChoice, inputs: StageInputs, page: PipPage) -> Bool {
        if choice.isEmpty { return false }
        if choice.isPage { return page.isDrawn }
        if choice.isShare { return inputs.screenShareUserId == choice.userId }
        guard let row = inputs.participant(choice.userId) else { return false }
        return !row.isLeaving
    }

    static func hasVideo(_ row: StageParticipantInput) -> Bool {
        !row.isCameraOff && !row.videoKey.isEmpty
    }

    static func frame(choice: PipTargetChoice, frames: [StageFrame], canvasWidth: Double, originX: Double, originY: Double,
                      scale: Double, isRightToLeft: Bool, frameSize: RendererFrameSize, isGroup: Bool = false) -> PipTargetFrame? {
        if choice.isEmpty { return nil }
        guard let slot = StageLayoutPolicy.find(choice.slotId, in: frames) else {
            return PipTargetFrame(slotId: choice.slotId, left: 0, top: 0, right: 0, bottom: 0,
                                  videoWidth: frameSize.width, videoHeight: frameSize.height, isGroup: isGroup)
        }
        let leading = isRightToLeft ? canvasWidth - slot.maxX : slot.x
        let left = originX + leading * scale
        let top = originY + slot.y * scale
        return PipTargetFrame(slotId: choice.slotId, left: left, top: top, right: left + slot.width * scale,
                              bottom: top + slot.height * scale, videoWidth: frameSize.width, videoHeight: frameSize.height,
                              isGroup: isGroup)
    }

    private static func person(_ userId: String) -> PipTargetChoice {
        PipTargetChoice(slotId: StageSlot.participantId(userId), userId: userId, isShare: false)
    }

    private static func remotesInJoinOrder(_ inputs: StageInputs, localUserId: String) -> [StageParticipantInput] {
        var remotes: [StageParticipantInput] = []
        for row in inputs.presentParticipants {
            if !row.isLocal && row.userId != localUserId { remotes.append(row) }
        }
        return remotes.sorted { $0.joinSerial < $1.joinSerial }
    }
}

@MainActor
@Observable
final class RendererFrameSizeStore {
    private(set) var revision = 0
    @ObservationIgnored private var sizes: [String: RendererFrameSize] = [:]
    @ObservationIgnored private var lastSizes: [String: RendererFrameSize] = [:]
    @ObservationIgnored private(set) var reportCount = 0

    static let stageKeyPrefix = "stage:"

    @discardableResult
    func report(slotId: String, width: Int, height: Int) -> Bool {
        if slotId.isEmpty || width <= 0 || height <= 0 { return false }
        let next = RendererFrameSize(width: width, height: height)
        if sizes[slotId] == next { return false }
        sizes[slotId] = next
        lastSizes[slotId] = next
        reportCount += 1
        revision += 1
        return true
    }

    func size(slotId: String) -> RendererFrameSize {
        sizes[slotId] ?? RendererFrameSize.zero
    }

    func lastSize(slotId: String) -> RendererFrameSize {
        lastSizes[slotId] ?? RendererFrameSize.zero
    }

    func remove(slotId: String) {
        if sizes[slotId] == nil { return }
        sizes.removeValue(forKey: slotId)
        revision += 1
    }

    func forgetShares(except slotIds: [String]) {
        for slotId in Array(sizes.keys) {
            if slotId.hasPrefix("share:") && !slotIds.contains(slotId) { remove(slotId: slotId) }
        }
    }

    func removeAll() {
        lastSizes = [:]
        if sizes.isEmpty { return }
        sizes = [:]
        revision += 1
    }

    static func slotId(rendererKey: String) -> String {
        if !rendererKey.hasPrefix(stageKeyPrefix) { return "" }
        return String(rendererKey.dropFirst(stageKeyPrefix.count))
    }
}
