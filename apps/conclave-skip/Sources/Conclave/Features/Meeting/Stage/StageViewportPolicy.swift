import Foundation

struct StageChromeInsets: Equatable {
    let top: Double
    let bottom: Double
    let leading: Double
    let trailing: Double

    static let zero = StageChromeInsets(top: 0, bottom: 0, leading: 0, trailing: 0)
}

enum StageViewportPolicy {
    static let tileControlGap = 8.0

    static let nameTagBand = 40.0
    static let toastReach = 64.0
    static let toastMinimumHeight = 44.0
    static let compactBottomReserve = 12.0

    static func iOS(contentWidth: Double, contentHeight: Double, safeArea: StageChromeInsets,
                    regularWidth: Bool, compactHeight: Bool, topReserve: Double, barReserve: Double,
                    trailingReserve: Double, controlsStay: Bool = true) -> StageViewport {
        let sides = iOSSideInsets(safeArea: safeArea, compactHeight: compactHeight)
        let heightClass = compactHeight ? StageSizeClass.compact : StageSizeClass.regular
        let controls = StageChromeInsets(top: topReserve, bottom: compactHeight ? compactBottomReserve : barReserve, leading: 0,
                                         trailing: compactHeight ? trailingReserve : 0.0)
        return StageViewport(
            width: contentWidth + sides.leading + sides.trailing,
            height: contentHeight + safeArea.top + safeArea.bottom,
            insetTop: safeArea.top + controls.top,
            insetBottom: safeArea.bottom + controls.bottom,
            insetLeading: sides.leading,
            insetTrailing: sides.trailing + controls.trailing,
            widthClass: regularWidth ? StageSizeClass.regular : StageSizeClass.compact,
            heightClass: heightClass,
            placement: compactHeight ? StageChromePlacement.trailingStack : StageChromePlacement.bottomBar,
            passingControls: passingControls(controls, heightClass: heightClass, controlsStay: controlsStay)
        )
    }

    static func passingControls(_ controls: StageChromeInsets, heightClass: String, controlsStay: Bool) -> StageChromeInsets {
        StageSizeClass.isCompact(heightClass) && !controlsStay ? controls : StageChromeInsets.zero
    }

    static func iOSStageReachesSides(compactHeight: Bool) -> Bool {
        compactHeight
    }

    static func iOSSideInsets(safeArea: StageChromeInsets, compactHeight: Bool) -> StageChromeInsets {
        if !iOSStageReachesSides(compactHeight: compactHeight) { return StageChromeInsets.zero }
        return StageChromeInsets(top: 0, bottom: 0, leading: safeArea.leading, trailing: safeArea.trailing)
    }

    static func tileInsets(kind: StageKind, role: StageSlotRole, viewport: StageViewport) -> StageChromeInsets {
        let fullBleed = kind == .solo || kind == .oneOnOne || kind == .spotlight || kind == .attendeeLive
        guard fullBleed, role == .spotlightMain || role == .programFeed else { return .zero }
        return StageChromeInsets(top: viewport.insetTop, bottom: viewport.insetBottom + tileControlGap,
                                 leading: viewport.insetLeading, trailing: viewport.insetTrailing)
    }

    static func carriesNameTag(_ role: StageSlotRole) -> Bool {
        role.hostsRenderer && !role.isSelfView && role != .share
    }

    static func untaggedSoloSlotId(_ inputs: StageInputs, kind: StageKind) -> String {
        if kind != StageKind.solo { return "" }
        guard let local = inputs.participant(inputs.localUserId) else { return "" }
        return local.isCameraOff ? StageSlot.participantId(inputs.localUserId) : ""
    }

    static func toastLaneReach(toastHeight: Double) -> Double {
        toastReach + max(0.0, toastHeight - toastMinimumHeight)
    }

    static func toastBottom(viewport: StageViewport, toastHeight: Double = 0.0, kind: StageKind, frames: [StageFrame],
                            slots: [StageSlot], untaggedSlotId: String = "") -> Double {
        var bottom = viewport.insetBottom
        let laneFloor = viewport.height - viewport.insetBottom
        let reach = toastLaneReach(toastHeight: toastHeight)
        let peopleEdge = SharedStagePolicy.peopleEdge(frames: frames, slots: slots)
        for slot in slots {
            if !carriesNameTag(slot.role) || slot.id == untaggedSlotId { continue }
            if slot.role == .rail && peopleEdge != nil { continue }
            guard let frame = StageLayoutPolicy.find(slot.id, in: frames) else { continue }
            let visibleBottom = frame.maxY - tileInsets(kind: kind, role: slot.role, viewport: viewport).bottom
            if visibleBottom <= laneFloor - reach { continue }
            bottom = max(bottom, viewport.height - visibleBottom + nameTagBand)
        }
        return bottom
    }
}
