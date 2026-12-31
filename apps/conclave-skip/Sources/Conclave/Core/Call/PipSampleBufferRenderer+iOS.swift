#if os(iOS) && !SKIP
import Accelerate
import AVFoundation
import CoreMedia
import CoreVideo
import Foundation
import UIKit
#if canImport(WebRTC)
import WebRTC
#endif

final class SampleBufferVideoCallView: UIView {
    let displayLayer = AVSampleBufferDisplayLayer()
    private let canvas = UIView()
    private let canvasWidth = 480.0
    private var rotationDegrees = 0
    private var isMirrored = false
    private var fitsWholeFrame = false
    private var pictureRatio = 0.0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityIgnoresInvertColors = true
        clipsToBounds = true
        displayLayer.videoGravity = .resizeAspectFill
        canvas.layer.addSublayer(displayLayer)
        addSubview(canvas)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError()
    }

    func setFitsWholeFrame(_ fits: Bool) {
        if fits == fitsWholeFrame { return }
        fitsWholeFrame = fits
        displayLayer.videoGravity = fits ? .resizeAspect : .resizeAspectFill
        setNeedsLayout()
    }

    func setPictureRatio(_ ratio: Double) {
        if ratio == pictureRatio { return }
        pictureRatio = ratio
        setNeedsLayout()
    }

    func apply(rotationDegrees degrees: Int) {
        if degrees == rotationDegrees { return }
        rotationDegrees = degrees
        placeDisplayLayer()
    }

    func setMirrored(_ mirrored: Bool) {
        if mirrored == isMirrored { return }
        isMirrored = mirrored
        layer.setAffineTransform(mirrored ? CGAffineTransform(scaleX: -1, y: 1) : .identity)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0 else { return }
        let ratio = pictureRatio > 0 ? pictureRatio : bounds.width / bounds.height
        let size = CGSize(width: canvasWidth, height: canvasWidth / ratio)
        if canvas.bounds.size != size {
            UIView.performWithoutAnimation { canvas.bounds = CGRect(origin: .zero, size: size) }
            placeDisplayLayer()
        }
        let across = bounds.width / size.width
        let down = bounds.height / size.height
        let scale = fitsWholeFrame ? min(across, down) : max(across, down)
        canvas.center = CGPoint(x: bounds.midX, y: bounds.midY)
        canvas.transform = CGAffineTransform(scaleX: scale, y: scale)
    }

    private func placeDisplayLayer() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let quarterTurned = rotationDegrees == 90 || rotationDegrees == 270
        let size = canvas.bounds.size
        displayLayer.bounds = CGRect(origin: .zero, size: quarterTurned ? CGSize(width: size.height, height: size.width) : size)
        displayLayer.position = CGPoint(x: canvas.bounds.midX, y: canvas.bounds.midY)
        displayLayer.setAffineTransform(CGAffineTransform(rotationAngle: CGFloat(rotationDegrees) * .pi / 180.0))
        CATransaction.commit()
    }

    func clear() {
        displayLayer.sampleBufferRenderer.flush(removingDisplayedImage: true, completionHandler: nil)
    }
}

#if canImport(WebRTC)

final class PipSampleBufferRenderer: NSObject, RTCVideoRenderer {
    private let videoRenderer: AVSampleBufferVideoRenderer
    private weak var view: SampleBufferVideoCallView?
    private let lock = NSLock()
    private var pool: CVPixelBufferPool?
    private var poolWidth = 0
    private var poolHeight = 0
    private var format: CMVideoFormatDescription?
    private var rotationDegrees = 0
    private var renderedCount = 0
    private var droppedCount = 0
    private var reportedSize = CGSize.zero
    private var round = 0

    var onPicture: (@MainActor (CGSize) -> Void)? = nil

    @MainActor
    init(view: SampleBufferVideoCallView) {
        self.view = view
        videoRenderer = view.displayLayer.sampleBufferRenderer
        super.init()
    }

    var counts: (rendered: Int, dropped: Int) {
        lock.lock()
        defer { lock.unlock() }
        return (renderedCount, droppedCount)
    }

    func setSize(_ size: CGSize) {

    }

    func startOver() {
        lock.lock()
        reportedSize = .zero
        round += 1
        lock.unlock()
    }

    @MainActor
    private func report(_ size: CGSize, drawnIn: Int) {
        lock.lock()
        let isCurrent = drawnIn == round
        lock.unlock()
        if isCurrent { onPicture?(size) }
    }

    func renderFrame(_ frame: RTCVideoFrame?) {
        guard let frame else { return }
        lock.lock()
        defer { lock.unlock() }
        guard let pixelBuffer = pixelBuffer(from: frame.buffer), let sample = sampleBuffer(for: pixelBuffer) else {
            droppedCount += 1
            return
        }

        if videoRenderer.status == .failed {
            videoRenderer.flush()
        }
        videoRenderer.enqueue(sample)
        renderedCount += 1
        let degrees = Self.degrees(frame.rotation)
        if degrees != rotationDegrees {
            rotationDegrees = degrees
            let target = view
            DispatchQueue.main.async { [weak target] in
                MainActor.assumeIsolated { target?.apply(rotationDegrees: degrees) }
            }
        }
        let quarterTurned = degrees == 90 || degrees == 270
        let size = CGSize(width: Int(quarterTurned ? frame.height : frame.width), height: Int(quarterTurned ? frame.width : frame.height))
        if size != reportedSize {
            reportedSize = size
            let drawnIn = round
            DispatchQueue.main.async { [weak self] in
                MainActor.assumeIsolated { self?.report(size, drawnIn: drawnIn) }
            }
        }
    }

    private func pixelBuffer(from buffer: RTCVideoFrameBuffer) -> CVPixelBuffer? {
        if let native = buffer as? RTCCVPixelBuffer, !native.requiresCropping() {
            return native.pixelBuffer
        }
        return nv12(from: buffer.toI420())
    }

    private func nv12(from source: RTCYUVPlanarBuffer) -> CVPixelBuffer? {
        let width = Int(source.width)
        let height = Int(source.height)
        guard width > 0, height > 0, let pool = pixelBufferPool(width: width, height: height) else { return nil }
        var created: CVPixelBuffer?
        guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &created) == kCVReturnSuccess,
              let target = created else { return nil }
        CVPixelBufferLockBaseAddress(target, [])
        defer { CVPixelBufferUnlockBaseAddress(target, []) }
        guard let lumaBase = CVPixelBufferGetBaseAddressOfPlane(target, 0),
              let chromaBase = CVPixelBufferGetBaseAddressOfPlane(target, 1) else { return nil }
        let lumaStride = CVPixelBufferGetBytesPerRowOfPlane(target, 0)
        let chromaStride = CVPixelBufferGetBytesPerRowOfPlane(target, 1)
        let luma = lumaBase.assumingMemoryBound(to: UInt8.self)
        let sourceLumaStride = Int(source.strideY)
        for row in 0..<height {
            memcpy(luma + row * lumaStride, source.dataY + row * sourceLumaStride, width)
        }
        let chroma = [(source.dataU, source.strideU), (source.dataV, source.strideV)].map { data, stride in
            vImage_Buffer(data: UnsafeMutableRawPointer(mutating: data), height: vImagePixelCount(source.chromaHeight),
                          width: vImagePixelCount(source.chromaWidth), rowBytes: Int(stride))
        }
        let status = chroma.withUnsafeBufferPointer { planes in
            var from: [UnsafePointer<vImage_Buffer>?] = planes.indices.map { index in planes.baseAddress.map { $0 + index } }
            var to: [UnsafeMutableRawPointer?] = [chromaBase, chromaBase + 1]
            return vImageConvert_PlanarToChunky8(&from, &to, 2, 2, vImagePixelCount(source.chromaWidth), vImagePixelCount(source.chromaHeight),
                                                 chromaStride, vImage_Flags(kvImageDoNotTile))
        }
        guard status == kvImageNoError else { return nil }
        return target
    }

    private func pixelBufferPool(width: Int, height: Int) -> CVPixelBufferPool? {
        if let pool, poolWidth == width, poolHeight == height { return pool }
        let attributes: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            kCVPixelBufferWidthKey as String: width,
            kCVPixelBufferHeightKey as String: height,
            kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()
        ]
        var created: CVPixelBufferPool?
        guard CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, attributes as CFDictionary, &created) == kCVReturnSuccess else {
            return nil
        }
        pool = created
        poolWidth = width
        poolHeight = height
        format = nil
        return created
    }

    private func sampleBuffer(for pixelBuffer: CVPixelBuffer) -> CMSampleBuffer? {
        if let current = format, CMVideoFormatDescriptionMatchesImageBuffer(current, imageBuffer: pixelBuffer) {

        } else {
            var description: CMVideoFormatDescription?
            guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: pixelBuffer,
                                                               formatDescriptionOut: &description) == noErr else { return nil }
            format = description
        }
        guard let description = format else { return nil }
        var timing = CMSampleTimingInfo(duration: .invalid,
                                        presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
                                        decodeTimeStamp: .invalid)
        var created: CMSampleBuffer?
        guard CMSampleBufferCreateReadyWithImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: pixelBuffer,
                                                       formatDescription: description, sampleTiming: &timing,
                                                       sampleBufferOut: &created) == noErr,
              let sample = created else { return nil }
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true),
           CFArrayGetCount(attachments) > 0 {
            let dictionary = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(dictionary,
                                 Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                                 Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
        }
        return sample
    }

    private static func degrees(_ rotation: RTCVideoRotation) -> Int {
        switch rotation {
        case ._90: return 90
        case ._180: return 180
        case ._270: return 270
        default: return 0
        }
    }
}
#endif
#endif
