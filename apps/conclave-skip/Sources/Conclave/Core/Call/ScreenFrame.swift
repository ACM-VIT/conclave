import Foundation
#if os(iOS) && !SKIP
import QuartzCore
#endif

@MainActor
enum ScreenFrame {
    static let limitMilliseconds = 250

    static func drawn() async {
        #if SKIP
        await ScreenFrameClock.drawn(limitMilliseconds)
        #elseif os(iOS)
        await FrameWait().run()
        #endif
    }
}

#if os(iOS) && !SKIP
@MainActor
private final class FrameWait {
    private var frames = 0
    private var link: CADisplayLink?
    private var waiting: CheckedContinuation<Void, Never>?

    func run() async {
        let limit = Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(ScreenFrame.limitMilliseconds * 1_000_000))
            finish()
        }
        await withCheckedContinuation { continuation in
            waiting = continuation
            let link = CADisplayLink(target: self, selector: #selector(frame))
            link.add(to: .main, forMode: .common)
            self.link = link
        }
        limit.cancel()
    }

    @objc private func frame() {
        frames += 1
        if frames == 2 { finish() }
    }

    private func finish() {
        link?.invalidate()
        link = nil
        waiting?.resume()
        waiting = nil
    }
}
#endif
