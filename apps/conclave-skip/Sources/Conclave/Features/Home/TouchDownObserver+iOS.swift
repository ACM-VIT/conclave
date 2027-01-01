#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct TouchDownObserver: UIViewRepresentable {
    let onTouch: () -> Void

    func makeUIView(context: Context) -> TouchDownObserverView {
        TouchDownObserverView()
    }

    func updateUIView(_ view: TouchDownObserverView, context: Context) {
        view.recognizer.onTouch = onTouch
    }
}

final class TouchDownObserverView: UIView {
    let recognizer = TouchDownRecognizer(target: nil, action: nil)

    override func didMoveToWindow() {
        super.didMoveToWindow()
        recognizer.view?.removeGestureRecognizer(recognizer)
        window?.addGestureRecognizer(recognizer)
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        false
    }
}

final class TouchDownRecognizer: UIGestureRecognizer {
    var onTouch: (() -> Void)?

    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        super.touchesBegan(touches, with: event)
        onTouch?()
        state = .failed
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool {
        false
    }
}
#endif
