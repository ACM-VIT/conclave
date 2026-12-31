import Foundation
import Observation

enum BrowserPageNotice: String, CaseIterable, Equatable {
    case none, opening, reconnecting, unreachable, undrawable
}

enum BrowserPageAction: String, CaseIterable, Equatable {
    case back, forward, reload
}

enum BrowserPageNote: String, CaseIterable, Equatable {
    case none, copied, nothingSelected
}

@MainActor
protocol BrowserPageSurface: AnyObject {
    func close()
}

enum BrowserPageCommand: Equatable {
    case watch(Int)
    case unwatch
    case input(String)
    case resize(width: Int, height: Int)
    case navigate(String, browser: Int)
    case control(BrowserPageAction)
    case setAccess(SharedBrowserAccess)
    case copy(isCut: Bool, browser: Int)
    case close
}

struct BrowserPageInputs: Equatable {
    let callSession: Int
    let isActive: Bool
    let isConnected: Bool
    let isHost: Bool
    let isObserver: Bool
    let address: String
    let sharerName: String
    let isYouSharing: Bool
    let page: SharedBrowserPageState
    let pointers: [BrowserPointer]
    let assetsURL: String

    static let none = BrowserPageInputs(callSession: 0, isActive: false, isConnected: false, isHost: false, isObserver: false,
                                        address: "", sharerName: "", isYouSharing: false, page: SharedBrowserPageState.empty,
                                        pointers: [], assetsURL: "")
}

struct BrowserPageModel: Equatable {
    let isActive: Bool
    let address: String
    let site: String
    let title: String
    let sharerName: String
    let isYouSharing: Bool
    let isHost: Bool
    let canUse: Bool
    let canGoBack: Bool
    let canGoForward: Bool
    let isLoading: Bool
    let access: SharedBrowserAccess
    let notice: BrowserPageNotice
    let hasPicture: Bool
    let canTryAgain: Bool
    let renderer: String
    let attempt: Int
    let assetsURL: String
    let problem: BrowserValidation
    let didNotOpen: Bool
    let isClosing: Bool

    static let none = BrowserPageModel(isActive: false, address: "", site: "", title: "", sharerName: "", isYouSharing: false,
                                       isHost: false, canUse: false, canGoBack: false, canGoForward: false, isLoading: false,
                                       access: SharedBrowserAccess.everyone, notice: BrowserPageNotice.none, hasPicture: false,
                                       canTryAgain: false, renderer: "", attempt: 0, assetsURL: "",
                                       problem: BrowserValidation.none, didNotOpen: false, isClosing: false)

    var pageKey: String {
        return renderer.isEmpty ? "" : renderer + "#" + String(attempt)
    }
}

@MainActor
@Observable
final class BrowserPagePresenter {
    private(set) var model: BrowserPageModel = BrowserPageModel.none
    private(set) var isTyping = false
    private(set) var note: BrowserPageNote = BrowserPageNote.none
    private(set) var pageSize = RendererFrameSize.zero

    @ObservationIgnored let frames = BrowserFrameQueue()
    @ObservationIgnored var onCommand: ((BrowserPageCommand) -> Void)? = nil
    @ObservationIgnored var onTapped: (() -> Void)? = nil
    @ObservationIgnored var onHeld: (() -> Void)? = nil
    @ObservationIgnored var onMenu: ((Double, Double) -> Void)? = nil
    @ObservationIgnored var onCopied: ((String) -> Void)? = nil
    @ObservationIgnored var onChanged: (() -> Void)? = nil
    @ObservationIgnored var surface: BrowserPageSurface? = nil
    @ObservationIgnored var sleep: (Int) async -> Void = { millis in
        try? await Task.sleep(nanoseconds: UInt64(millis) * UInt64(1_000_000))
    }

    @ObservationIgnored private var inputs = BrowserPageInputs.none
    @ObservationIgnored private var attempt = 0
    @ObservationIgnored private var hasPicture = false
    @ObservationIgnored private var isUndrawable = false
    @ObservationIgnored private var isOnScreen = false
    @ObservationIgnored private var isFloating = false
    @ObservationIgnored private var toldTakesInput = false
    @ObservationIgnored private var toldIsSharer = false
    @ObservationIgnored private var hasLastedReconnecting = false
    @ObservationIgnored private var isWatching = false
    @ObservationIgnored private var watch = 0
    @ObservationIgnored private var browser = 0
    @ObservationIgnored private var opening = ""
    @ObservationIgnored private var problem = BrowserValidation.none
    @ObservationIgnored private var didNotOpen = false
    @ObservationIgnored private var isClosing = false
    @ObservationIgnored private var cursors = "[]"
    @ObservationIgnored private var stageWidth = 0.0
    @ObservationIgnored private var stageHeight = 0.0
    @ObservationIgnored private var tellPage: ((String) -> Void)? = nil
    @ObservationIgnored private var hideTask: Task<Void, Never>? = nil
    @ObservationIgnored private var retryTask: Task<Void, Never>? = nil
    @ObservationIgnored private var pictureTask: Task<Void, Never>? = nil
    @ObservationIgnored private var reconnectingTask: Task<Void, Never>? = nil
    @ObservationIgnored private var noteTask: Task<Void, Never>? = nil

    init() {}

    func apply(_ next: BrowserPageInputs) {
        if next == inputs { return }
        let previous = inputs
        inputs = next
        if next.callSession != previous.callSession || next.isActive != previous.isActive {
            startOver()
        } else if next.page.renderer != previous.page.renderer {
            forgetPicture()
        } else if next.isConnected != previous.isConnected || next.assetsURL != previous.assetsURL {
            stopWatching()
        }
        if next.address != previous.address { opening = "" }
        if next.page.status != previous.page.status || next.isConnected != previous.isConnected { didNotOpen = false }
        settle()
        if next.pointers != previous.pointers { tell(BrowserPageOrder.cursorOwners(next.pointers)) }
    }

    func reset() {
        inputs = BrowserPageInputs.none
        isFloating = false
        startOver()
        settle()
    }

    func setOnScreen(_ isShown: Bool) {
        hideTask?.cancel()
        hideTask = nil
        if isShown {
            if isOnScreen { return }
            isOnScreen = true
            settle()
            return
        }
        setTyping(false)
        if !isOnScreen { return }
        hideTask = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.sleep(SharedBrowserTimeouts.keepWatchingMillis)
            if Task.isCancelled { return }
            self.isOnScreen = false
            self.settle()
        }
    }

    func setFloating(_ floats: Bool) {
        if isFloating == floats { return }
        isFloating = floats
        settle()
    }

    func setStage(width: Double, height: Double) {
        if width <= 0.0 || height <= 0.0 || (width == stageWidth && height == stageHeight) { return }
        stageWidth = width
        stageHeight = height
        tell(BrowserPageOrder.stage(width: width, height: height))
    }

    func pageStarted(key: String, post: @escaping (String) -> Void) {
        if key != model.pageKey { return }
        tellPage = post
        tellUse()
        if stageWidth > 0.0 { tell(BrowserPageOrder.stage(width: stageWidth, height: stageHeight)) }
        if isTyping { tell(BrowserPageOrder.typing(true)) }
        tell(BrowserPageOrder.cursorOwners(inputs.pointers))
        tellCursors()
    }

    func heard(_ text: String, key: String) {
        guard key == model.pageKey, let news = BrowserPageNews.read(text) else { return }
        switch news.type {
        case "drawn":
            if let id = news.id { frames.drawn(id: id, isDrawn: news.isDrawn == true) }
        case "shown":
            hasPicture = true
            if let width = news.width, let height = news.height { learned(size: RendererFrameSize(width: Int(width), height: Int(height))) }
            settle()
        case "lost":
            stopWatching()
            settle()
        case "failed":
            showUndrawable()
        case "resize":
            if inputs.isYouSharing, let width = news.width, let height = news.height {
                onCommand?(BrowserPageCommand.resize(width: Int(width), height: Int(height)))
            }
        case "tapped":
            onTapped?()
        case "held":
            onHeld?()
        case "menu":
            if let x = news.x, let y = news.y { onMenu?(x, y) }
        default:
            break
        }
    }

    func heardInput(_ text: String, key: String) {
        if key == model.pageKey && takesInput { onCommand?(BrowserPageCommand.input(text)) }
    }

    func pageEnded(key: String) {
        if key != model.pageKey { return }
        if hasPicture {
            attempt += 1
            forgetPicture()
            settle()
        } else {
            showUndrawable()
        }
    }

    func watchFailed(_ failed: Int) {
        if failed != watch || !isWatching { return }
        retryTask?.cancel()
        retryTask = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.sleep(SharedBrowserTimeouts.watchAgainMillis)
            if Task.isCancelled || failed != self.watch || !self.isWatching { return }
            self.isWatching = false
            self.settle()
        }
    }

    func tryAgain() {
        switch model.notice {
        case .unreachable:
            control(BrowserPageAction.reload)
        case .undrawable:
            isUndrawable = false
            attempt += 1
            forgetPicture()
            settle()
        case .none, .opening, .reconnecting:
            break
        }
    }

    func control(_ action: BrowserPageAction) {
        if model.canUse { onCommand?(BrowserPageCommand.control(action)) }
    }

    func open(_ text: String) -> Bool {
        if !model.canUse { return false }
        problem = BrowserURLValidationPolicy.validate(text)
        didNotOpen = false
        if problem == BrowserValidation.none {
            opening = BrowserURLValidationPolicy.address(text)
            onCommand?(BrowserPageCommand.navigate(opening, browser: browser))
        }
        settle()
        return problem == BrowserValidation.none
    }

    func clearProblem() {
        if problem == BrowserValidation.none && !didNotOpen { return }
        problem = BrowserValidation.none
        didNotOpen = false
        settle()
    }

    func openAnswered(_ isOpening: Bool, browser asked: Int) {
        if asked != self.browser { return }
        opening = ""
        didNotOpen = !isOpening
        settle()
    }

    func setAccess(_ access: SharedBrowserAccess) {
        if model.isHost && access != model.access { onCommand?(BrowserPageCommand.setAccess(access)) }
    }

    func close() {
        if !model.isHost || isClosing { return }
        isClosing = true
        settle()
        onCommand?(BrowserPageCommand.close)
    }

    func closeFailed() {
        isClosing = false
        settle()
    }

    func setTyping(_ isOn: Bool) {
        let types = isOn && takesInput
        if types == isTyping { return }
        isTyping = types
        tell(BrowserPageOrder.typing(types))
    }

    func send(_ orders: [BrowserPageOrder]) {
        if !takesInput { return }
        for order in orders { tell(order) }
    }

    func paste(_ text: String) {
        if !text.isEmpty { send([BrowserPageOrder.text(String(text.prefix(BrowserPagePresenter.maxPaste)))]) }
    }

    func copy() {
        if takesInput { onCommand?(BrowserPageCommand.copy(isCut: false, browser: browser)) }
    }

    func cut() {
        if takesInput { onCommand?(BrowserPageCommand.copy(isCut: true, browser: browser)) }
    }

    func showCursors(_ list: String) {
        if !isWatching { return }
        cursors = list
        tellCursors()
    }

    func copyAnswered(_ text: String, isCut: Bool, browser asked: Int) {
        if asked != self.browser { return }
        if !text.isEmpty {
            onCopied?(text)
            if isCut { send([BrowserPageOrder.cut(text)]) }
        }
        note = text.isEmpty ? BrowserPageNote.nothingSelected : BrowserPageNote.copied
        noteTask?.cancel()
        noteTask = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.sleep(BrowserPagePresenter.noteMillis)
            if !Task.isCancelled { self.note = BrowserPageNote.none }
        }
    }

    func zoom(_ zoomsIn: Bool) {
        tell(BrowserPageOrder.zoom(isIn: zoomsIn))
    }

    func scroll(_ goesDown: Bool) {
        tell(BrowserPageOrder.scroll(isDown: goesDown))
    }

    static let maxPaste = 100_000
    static let noteMillis = 2000

    private func tell(_ order: BrowserPageOrder) {
        if let tellPage { tellPage(order.json) }
    }

    private func tellCursors() {
        if let tellPage { tellPage("{\"type\":\"cursors\",\"cursors\":" + cursors + "}") }
    }

    private func startOver() {
        browser += 1
        attempt = 0
        opening = ""
        problem = BrowserValidation.none
        didNotOpen = false
        isClosing = false
        isUndrawable = false
        isTyping = false
        note = BrowserPageNote.none
        surface?.close()
        surface = nil
        forgetPicture()
    }

    private func learned(size next: RendererFrameSize) {
        if pageSize == next { return }
        pageSize = next
        onChanged?()
    }

    private func forgetPicture() {
        hasPicture = false
        tellPage = nil
        stopWatching()
        frames.clear()
    }

    private func showUndrawable() {
        isUndrawable = true
        forgetPicture()
        settle()
    }

    private func settle() {
        settleReconnecting()
        let next = makeModel()
        if next != model {
            model = next
            frames.open(for: next.pageKey)
            onChanged?()
        }
        if takesInput != toldTakesInput || model.isYouSharing != toldIsSharer { tellUse() }
        if !takesInput { setTyping(false) }
        let wantsFrames = inputs.isActive && inputs.isConnected && (isOnScreen || isFloating) && !isUndrawable && !model.pageKey.isEmpty
        if wantsFrames {
            startWatching()
        } else {
            stopWatching()
        }
        settlePictureTimer()
    }

    private var takesInput: Bool {
        return model.canUse && inputs.isConnected
    }

    private func tellUse() {
        toldTakesInput = takesInput
        toldIsSharer = model.isYouSharing
        tell(BrowserPageOrder.use(canUse: toldTakesInput, isSharer: toldIsSharer))
    }

    private func startWatching() {
        if isWatching { return }
        isWatching = true
        watch += 1
        frames.clear()
        onCommand?(BrowserPageCommand.watch(watch))
    }

    private func stopWatching() {
        retryTask?.cancel()
        retryTask = nil
        pictureTask?.cancel()
        pictureTask = nil
        if !isWatching { return }
        isWatching = false
        frames.clear()
        cursors = "[]"
        tellCursors()
        onCommand?(BrowserPageCommand.unwatch)
    }

    private func settlePictureTimer() {
        let waits = isWatching && isOnScreen && !hasPicture && inputs.page.status == SharedBrowserStatus.live
        if !waits {
            pictureTask?.cancel()
            pictureTask = nil
            return
        }
        if pictureTask != nil { return }
        pictureTask = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.sleep(SharedBrowserTimeouts.firstFrameMillis)
            if Task.isCancelled { return }
            self.pictureTask = nil
            self.showUndrawable()
        }
    }

    private func settleReconnecting() {
        let isReconnecting = inputs.isActive && (!inputs.isConnected || inputs.page.status == SharedBrowserStatus.reconnecting)
        if !isReconnecting {
            reconnectingTask?.cancel()
            reconnectingTask = nil
            hasLastedReconnecting = false
            return
        }
        if hasLastedReconnecting || reconnectingTask != nil { return }
        reconnectingTask = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.sleep(SharedBrowserTimeouts.sayReconnectingMillis)
            if Task.isCancelled { return }
            self.reconnectingTask = nil
            self.hasLastedReconnecting = true
            self.settle()
        }
    }

    private func notice() -> BrowserPageNotice {
        if inputs.page.status == SharedBrowserStatus.failed { return BrowserPageNotice.unreachable }
        if isUndrawable { return BrowserPageNotice.undrawable }
        if hasLastedReconnecting { return BrowserPageNotice.reconnecting }
        return hasPicture ? BrowserPageNotice.none : BrowserPageNotice.opening
    }

    private func makeModel() -> BrowserPageModel {
        if !inputs.isActive { return BrowserPageModel.none }
        let page = inputs.page
        let shown = opening.isEmpty ? inputs.address : opening
        let site = BrowserHostLabelPolicy.hostLabel(shown)
        let mayUse = SharedBrowserAccessPolicy.mayUse(access: page.access, isYouSharing: inputs.isYouSharing,
                                                      isObserver: inputs.isObserver)
        let next = notice()
        return BrowserPageModel(
            isActive: true, address: shown, site: site.isEmpty ? shown : site, title: opening.isEmpty ? page.title : "",
            sharerName: inputs.sharerName, isYouSharing: inputs.isYouSharing, isHost: inputs.isHost && !inputs.isObserver,
            canUse: mayUse, canGoBack: mayUse && page.canGoBack, canGoForward: mayUse && page.canGoForward,
            isLoading: (page.loading || !opening.isEmpty) && page.status != SharedBrowserStatus.failed,
            access: page.access, notice: next, hasPicture: hasPicture,
            canTryAgain: next == BrowserPageNotice.undrawable || (next == BrowserPageNotice.unreachable && mayUse),
            renderer: isUndrawable ? "" : (page.renderer ?? ""), attempt: attempt, assetsURL: inputs.assetsURL,
            problem: problem, didNotOpen: didNotOpen, isClosing: isClosing)
    }
}
