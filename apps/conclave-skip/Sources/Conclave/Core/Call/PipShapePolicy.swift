import Foundation

enum PipShapePolicy {
    static let personShapes: [PipAspect] = [
        PipAspect(width: 9, height: 16), PipAspect(width: 3, height: 4), PipAspect.square, PipAspect(width: 4, height: 3),
        PipAspect(width: 16, height: 9)
    ]

    static let sharedPictureTolerance = 0.03
    static let labelHeight = 24.0
    static let wideWindowWidth = 200.0
    static let tallWindowWidth = 120.0

    static func shape(showsWholePicture: Bool, isGroup: Bool, pictureWidth: Int, pictureHeight: Int, current: PipAspect?) -> PipAspect {
        let hasPicture = pictureWidth > 0 && pictureHeight > 0
        if showsWholePicture {
            if !hasPicture { return current ?? roomForLabel(under: PipAspect.standard.ratio) }
            let exact = roomForLabel(under: Double(pictureWidth) / Double(pictureHeight))
            if let current = current, abs(current.ratio / exact.ratio - 1.0) <= sharedPictureTolerance { return current }
            return exact
        }
        if isGroup { return PipAspect.square }
        if !hasPicture { return current ?? PipAspect.square }
        return nearestPersonShape(ratio: Double(pictureWidth) / Double(pictureHeight))
    }

    static func roomForLabel(under ratio: Double) -> PipAspect {
        let width = ratio >= 1.0 ? wideWindowWidth : tallWindowWidth
        return PipParamsPolicy.aspect(width: Int((width * 10.0).rounded()), height: Int(((width / ratio + labelHeight) * 10.0).rounded()))
    }

    static func nearestPersonShape(ratio: Double) -> PipAspect {
        var best = PipAspect.square
        var bestDistance = 1_000.0
        for shape in personShapes {
            let distance = max(shape.ratio / ratio, ratio / shape.ratio)
            if distance < bestDistance {
                best = shape
                bestDistance = distance
            }
        }
        return best
    }

    static func sourceRect(_ frame: PipTargetFrame?, shape: PipAspect) -> PipSourceRect? {
        guard let frame = frame, frame.hasBounds else { return nil }
        let width = frame.right - frame.left
        let height = frame.bottom - frame.top
        var seenWidth = width
        var seenHeight = height
        if width / height > shape.ratio {
            seenWidth = height * shape.ratio
        } else {
            seenHeight = width / shape.ratio
        }
        let left = frame.left + (width - seenWidth) / 2.0
        let top = frame.top + (height - seenHeight) / 2.0
        let rect = PipSourceRect(left: Int(left.rounded()), top: Int(top.rounded()), right: Int((left + seenWidth).rounded()),
                                 bottom: Int((top + seenHeight).rounded()))
        if rect.right <= rect.left || rect.bottom <= rect.top { return nil }
        return rect
    }
}
