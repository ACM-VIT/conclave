#if DEBUG && os(iOS) && targetEnvironment(simulator) && !SKIP && canImport(WebRTC)
import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation
import UIKit
import WebRTC

final class SyntheticCameraCapturer: RTCCameraVideoCapturer {
    private var frames: DispatchSourceTimer?
    private var frameIndex = 0
    private let clipURL = NativeRuntimeConfig.fakeCameraClipPath.map { URL(fileURLWithPath: $0) }
    private var clipReader: AVAssetReader?
    private var clipOutput: AVAssetReaderTrackOutput?
    private var background: DispatchSourceTimer?
    private var isInterrupted = false

    private static let iPhone11FrontFormats = [
        CameraFormatCandidate(width: 192, height: 144),
        CameraFormatCandidate(width: 352, height: 288),
        CameraFormatCandidate(width: 480, height: 360),
        CameraFormatCandidate(width: 640, height: 480),
        CameraFormatCandidate(width: 960, height: 540),
        CameraFormatCandidate(width: 1280, height: 720),
        CameraFormatCandidate(width: 1920, height: 1080),
        CameraFormatCandidate(width: 1920, height: 1440),
    ]

    func start(width: Int, height: Int, fps: Double) {
        let format = Self.iPhone11FrontFormats[
            CameraFormatSelectionPolicy.selectIndex(Self.iPhone11FrontFormats, targetWidth: width, targetHeight: height) ?? 0
        ]
        let width = format.width
        let height = format.height
        frames?.cancel()
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: .nanoseconds(Int(1_000_000_000 / fps)))
        timer.setEventHandler { [weak self] in
            guard let self, !self.isInterrupted else { return }
            self.sendFrame(width: width, height: height)
        }
        frames = timer
        timer.resume()
        followBackground()
    }

    private func followBackground() {
        background?.cancel()
        background = nil
        guard NativeRuntimeConfig.fakeCameraStopsInBackground else { return }
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: .milliseconds(100))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated { self?.followBackgroundTick() }
        }
        background = timer
        timer.resume()
    }

    @MainActor
    private func followBackgroundTick() {
        let mayRun = UIApplication.shared.applicationState != .background || PipWindowState.shared.isShowing
        if mayRun != isInterrupted { return }
        isInterrupted = !mayRun
        let reason = NSNumber(value: AVCaptureSession.InterruptionReason.videoDeviceNotAvailableInBackground.rawValue)
        if isInterrupted {
            NotificationCenter.default.post(name: AVCaptureSession.wasInterruptedNotification, object: captureSession,
                                            userInfo: [AVCaptureSessionInterruptionReasonKey: reason])
        } else {
            NotificationCenter.default.post(name: AVCaptureSession.interruptionEndedNotification, object: captureSession)
        }
    }

    override func stopCapture(completionHandler: (() -> Void)? = nil) {
        frames?.cancel()
        frames = nil
        background?.cancel()
        background = nil
        completionHandler?()
    }

    deinit {
        frames?.cancel()
        background?.cancel()
    }

    private func nextClipPixelBuffer() -> CVPixelBuffer? {
        for _ in 0..<2 {
            if clipReader?.status != .reading { openClip() }
            if let sample = clipOutput?.copyNextSampleBuffer(), let pixels = CMSampleBufferGetImageBuffer(sample) {
                return pixels
            }
            clipReader = nil
        }
        return nil
    }

    private func openClip() {
        guard let clipURL else { return }
        let asset = AVURLAsset(url: clipURL)
        guard let track = asset.tracks(withMediaType: .video).first,
              let reader = try? AVAssetReader(asset: asset) else { return }
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        ])
        reader.add(output)
        reader.startReading()
        clipReader = reader
        clipOutput = output
    }

    private func sendFrame(width: Int, height: Int) {
        if clipURL != nil {
            guard let pixels = nextClipPixelBuffer() else { return }
            delegate?.capturer(self, didCapture: RTCVideoFrame(
                buffer: RTCCVPixelBuffer(pixelBuffer: pixels),
                rotation: ._0,
                timeStampNs: Int64(bitPattern: DispatchTime.now().uptimeNanoseconds)
            ))
            return
        }
        var pixels: CVPixelBuffer?
        let status = CVPixelBufferCreate(
            kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA, nil, &pixels
        )
        guard status == kCVReturnSuccess, let pixels else { return }

        CVPixelBufferLockBaseAddress(pixels, [])
        let context = CGContext(
            data: CVPixelBufferGetBaseAddress(pixels),
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: CVPixelBufferGetBytesPerRow(pixels),
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        )
        if let context {
            context.setFillColor(red: 0.12, green: 0.22, blue: 0.72, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            context.setFillColor(red: 1, green: 0.36, blue: 0.28, alpha: 1)
            let stripe = max(1, width / 8)
            let stripeX = frameIndex * 8 % (width - stripe + 1)
            context.fill(CGRect(x: stripeX, y: 0, width: stripe, height: height))
            frameIndex += 1
        }
        CVPixelBufferUnlockBaseAddress(pixels, [])
        guard context != nil else { return }

        let frame = RTCVideoFrame(
            buffer: RTCCVPixelBuffer(pixelBuffer: pixels),
            rotation: ._0,
            timeStampNs: Int64(bitPattern: DispatchTime.now().uptimeNanoseconds)
        )
        delegate?.capturer(self, didCapture: frame)
    }
}
#endif
