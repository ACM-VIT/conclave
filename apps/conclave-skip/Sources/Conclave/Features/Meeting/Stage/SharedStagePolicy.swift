import Foundation

enum StagePeoplePlace: String, CaseIterable, Equatable {
    case beside, below
}

struct SharedStagePlan: Equatable {
    let place: StagePeoplePlace
    let shared: StageFrame
    let people: StageFrame
    let tileWidth: Double
    let tileHeight: Double
    let gap: Double
    let capacity: Int
}

enum SharedStagePolicy {
    static let pictureAspect = 16.0 / 9.0

    static let belowTileHeight = 90.0
    static let belowTileMaximumHeight = 120.0
    static let belowTileMinimumWidth = 120.0

    static let besideTileMinimumWidth = 160.0
    static let besideTileMaximumWidth = 200.0
    static let besideTileCompactHeightWidth = 128.0

    static func isShared(_ kind: StageKind) -> Bool {
        kind == StageKind.presentation || kind.isActivity
    }

    static func bannersLieInTheTopBar(_ viewport: StageViewport) -> Bool {
        viewport.placement == StageChromePlacement.bottomBar && StageLayoutPolicy.isCompactHeight(viewport)
    }

    static func room(_ viewport: StageViewport, kind: StageKind) -> StageFrame {
        let passing = viewport.passingControls
        let keepsTopBar = kind.isActivity && bannersLieInTheTopBar(viewport)
        let top = max(0.0, viewport.insetTop - (keepsTopBar ? 0.0 : passing.top))
        let bottom = max(0.0, viewport.insetBottom - passing.bottom)
        let leading = max(0.0, viewport.insetLeading - passing.leading)
        let trailing = max(0.0, viewport.insetTrailing - passing.trailing)
        return StageFrame(slotId: "", x: leading, y: top, width: max(0.0, viewport.width - leading - trailing),
                          height: max(0.0, viewport.height - top - bottom))
    }

    static func sharedAlone(viewport: StageViewport, kind: StageKind) -> StageFrame {
        let room = SharedStagePolicy.room(viewport, kind: kind)
        return kind.isActivity ? inset(room, by: StageLayoutPolicy.padding(viewport)) : room
    }

    static func plan(viewport: StageViewport, kind: StageKind) -> SharedStagePlan {
        let beside = arranged(StagePeoplePlace.beside, viewport: viewport, kind: kind)
        let below = arranged(StagePeoplePlace.below, viewport: viewport, kind: kind)
        return pictureWidth(beside.shared) >= pictureWidth(below.shared) ? beside : below
    }

    static func pictureWidth(_ frame: StageFrame) -> Double {
        min(frame.width, frame.height * pictureAspect)
    }

    static func frames(_ plan: SharedStagePlan, slots: [StageSlot]) -> [StageFrame] {
        var result: [StageFrame] = []
        let count = Double(slots.count)
        let taken = count * plan.tileWidth + max(0.0, count - 1.0) * plan.gap
        let left = plan.people.x + max(0.0, (plan.people.width - taken) / 2.0)
        var index = 0.0
        for slot in slots {
            let isBeside = plan.place == StagePeoplePlace.beside
            result.append(StageFrame(slotId: slot.id,
                                     x: isBeside ? plan.people.x : left + index * (plan.tileWidth + plan.gap),
                                     y: isBeside ? plan.people.y + index * (plan.tileHeight + plan.gap) : plan.people.y,
                                     width: plan.tileWidth, height: plan.tileHeight))
            index += 1.0
        }
        return result
    }

    static func peopleEdge(frames: [StageFrame], slots: [StageSlot]) -> Double? {
        var sharedEnd: Double? = nil
        var peopleStart: Double? = nil
        for slot in slots {
            guard let frame = StageLayoutPolicy.find(slot.id, in: frames) else { continue }
            if slot.role == StageSlotRole.share || slot.role == StageSlotRole.activity { sharedEnd = frame.maxX }
            if slot.role == StageSlotRole.rail { peopleStart = frame.x }
        }
        guard let end = sharedEnd, let start = peopleStart, start >= end else { return nil }
        return start
    }

    static func arranged(_ place: StagePeoplePlace, viewport: StageViewport, kind: StageKind) -> SharedStagePlan {
        let room = SharedStagePolicy.room(viewport, kind: kind)
        let alone = sharedAlone(viewport: viewport, kind: kind)
        let area = inset(room, by: StageLayoutPolicy.padding(viewport))
        let gap = StageLayoutPolicy.gap(viewport)
        switch place {
        case .beside:
            let width = besideTileWidth(viewport: viewport, room: alone, taken: room.maxX - area.maxX + gap, kind: kind)
            let height = min(width / SpotlightRailPolicy.columnAspect, max(0.0, (area.height - gap) / 2.0))
            let x = area.maxX - width
            return SharedStagePlan(
                place: place,
                shared: StageFrame(slotId: "", x: alone.x, y: alone.y, width: max(0.0, x - gap - alone.x), height: alone.height),
                people: StageFrame(slotId: "", x: x, y: area.y, width: width, height: area.height),
                tileWidth: width, tileHeight: height, gap: gap,
                capacity: max(2, fitting(area.height, tile: height, gap: gap))
            )
        case .below:
            let isPhone = StageLayoutPolicy.isCompactPortrait(viewport)
            let height = isPhone ? SpotlightRailPolicy.stripTileHeight
                : belowTileHeight(room: alone, taken: room.maxY - area.maxY + gap, kind: kind)
            let minimum = isPhone ? SpotlightRailPolicy.stripTileWidth : belowTileMinimumWidth
            let capacity = fitting(area.width, tile: minimum, gap: gap)
            let filled = (area.width - Double(capacity - 1) * gap) / Double(capacity)
            let y = area.maxY - height
            return SharedStagePlan(
                place: place,
                shared: StageFrame(slotId: "", x: alone.x, y: alone.y, width: alone.width, height: max(0.0, y - gap - alone.y)),
                people: StageFrame(slotId: "", x: area.x, y: y, width: area.width, height: height),
                tileWidth: max(minimum, isPhone ? filled : min(filled, height * pictureAspect)), tileHeight: height, gap: gap,
                capacity: capacity
            )
        }
    }

    private static func besideTileWidth(viewport: StageViewport, room: StageFrame, taken: Double, kind: StageKind) -> Double {
        if StageLayoutPolicy.isCompactHeight(viewport) { return besideTileCompactHeightWidth }
        if kind.isActivity { return besideTileMinimumWidth }
        let spare = room.width - taken - room.height * pictureAspect
        return min(besideTileMaximumWidth, max(besideTileMinimumWidth, spare))
    }

    private static func belowTileHeight(room: StageFrame, taken: Double, kind: StageKind) -> Double {
        if kind.isActivity { return belowTileHeight }
        let spare = room.height - taken - room.width / pictureAspect
        return min(belowTileMaximumHeight, max(belowTileHeight, spare))
    }

    private static func fitting(_ length: Double, tile: Double, gap: Double) -> Int {
        max(1, min(Int((length + gap) / (tile + gap)), MeetingViewConstants.stageRailMaxTiles))
    }

    private static func inset(_ frame: StageFrame, by pad: Double) -> StageFrame {
        StageFrame(slotId: "", x: frame.x + pad, y: frame.y + pad, width: max(0.0, frame.width - 2.0 * pad),
                   height: max(0.0, frame.height - 2.0 * pad))
    }
}
