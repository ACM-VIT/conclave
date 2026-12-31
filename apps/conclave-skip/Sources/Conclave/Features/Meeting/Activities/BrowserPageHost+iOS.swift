#if os(iOS) && !SKIP
import SwiftUI
import UIKit
import WebKit

struct BrowserPageSurfaceView: UIViewRepresentable {
    let page: BrowserPagePresenter
    let model: BrowserPageModel
    let isTyping: Bool
    let label: String

    func makeUIView(context: Context) -> UIView {
        UIView()
    }

    func updateUIView(_ container: UIView, context: Context) {
        let host = page.surface as? BrowserPageHost ?? BrowserPageHost(page: page)
        page.surface = host
        host.home = container
        if !host.isFloating && host.superview !== container {
            host.fill(container)
        }
        host.show(model, isTyping: isTyping, label: label)
    }
}

final class BrowserPageHost: UIView, BrowserPageSurface {
    private let page: BrowserPagePresenter
    private let field: BrowserKeyboardField
    private var web: WKWebView?
    private var assets: BrowserPageAssets?
    private var key = ""
    private lazy var editMenu = UIEditMenuInteraction(delegate: nil)
    private let heldFeedback = UIImpactFeedbackGenerator(style: .medium)
    weak var home: UIView?
    private(set) var isFloating = false

    init(page: BrowserPagePresenter) {
        self.page = page
        field = BrowserKeyboardField(page: page)
        super.init(frame: .zero)
        clipsToBounds = true
        backgroundColor = UIColor(HostingTheme.token(DesignTokens.iosInCallStage))
        isAccessibilityElement = true
        accessibilityIdentifier = "browser.page"
        accessibilityCustomActions = [
            UIAccessibilityCustomAction(name: ConclaveStrings.text("Zoom In")) { [weak page] _ in
                page?.zoom(true)
                return true
            },
            UIAccessibilityCustomAction(name: ConclaveStrings.text("Zoom Out")) { [weak page] _ in
                page?.zoom(false)
                return true
            }
        ]
        addSubview(field)
        addInteraction(editMenu)
        page.onHeld = { [weak self] in self?.heldFeedback.impactOccurred() }
        page.onMenu = { [weak self] x, y in self?.openMenu(at: CGPoint(x: x, y: y)) }
        page.onCopied = { UIPasteboard.general.string = $0 }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError()
    }

    func show(_ model: BrowserPageModel, isTyping: Bool, label: String) {
        accessibilityLabel = label
        if model.pageKey != key {
            key = model.pageKey
            removeWeb()
            if !key.isEmpty { web = makeWeb(model) }
        }
        assets?.sfuURL = model.assetsURL
        if isTyping != field.isFirstResponder {
            DispatchQueue.main.async { [self] in
                _ = page.isTyping ? field.becomeFirstResponder() : field.resignFirstResponder()
            }
        }
    }

    func fill(_ container: UIView) {
        frame = container.bounds
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.addSubview(self)
    }

    func float(in container: UIView) {
        isFloating = true
        if superview !== container { fill(container) }
    }

    func returnHome() {
        if !isFloating { return }
        isFloating = false
        if let home { fill(home) } else { removeFromSuperview() }
    }

    func close() {
        removeWeb()
        field.resignFirstResponder()
        removeFromSuperview()
    }

    override var canBecomeFirstResponder: Bool { true }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        BrowserEditActions.allows(action, isTyping: page.isTyping)
    }

    override func cut(_ sender: Any?) {
        page.cut()
    }

    override func copy(_ sender: Any?) {
        page.copy()
    }

    override func paste(_ sender: Any?) {
        page.paste(UIPasteboard.general.string ?? "")
    }

    override func selectAll(_ sender: Any?) {
        page.send([BrowserPageOrder.selectAll()])
    }

    override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
        guard direction == .up || direction == .down else { return false }
        page.scroll(direction == .up)
        return true
    }

    private func openMenu(at point: CGPoint) {
        if !field.isFirstResponder { becomeFirstResponder() }
        editMenu.presentEditMenu(with: UIEditMenuConfiguration(identifier: nil, sourcePoint: point))
    }

    private func makeWeb(_ model: BrowserPageModel) -> WKWebView? {
        let address = BrowserPageAddress.page(origin: BrowserPageAddress.iosOrigin, renderer: model.renderer)
        guard let url = URL(string: address) else { return nil }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.preferences.isTextInteractionEnabled = false
        configuration.dataDetectorTypes = []
        let assets = BrowserPageAssets(frames: page.frames, pageKey: model.pageKey, sfuURL: model.assetsURL)
        self.assets = assets
        configuration.setURLSchemeHandler(assets, forURLScheme: BrowserPageAddress.iosScheme)
        for name in [BrowserPageAddress.pagePort, BrowserPageAddress.inputPort] {
            configuration.userContentController.add(self, contentWorld: .page, name: name)
        }
        let web = WKWebView(frame: bounds, configuration: configuration)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = backgroundColor
        web.scrollView.backgroundColor = backgroundColor
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        web.navigationDelegate = self
        insertSubview(web, belowSubview: field)
        web.load(URLRequest(url: url))
        return web
    }

    private func removeWeb() {
        guard let web else { return }
        web.navigationDelegate = nil
        web.configuration.userContentController.removeAllScriptMessageHandlers()
        web.stopLoading()
        web.removeFromSuperview()
        self.web = nil
        assets = nil
    }
}

extension BrowserPageHost: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === web, message.frameInfo.isMainFrame, let text = message.body as? String else { return }
        if message.name == BrowserPageAddress.inputPort {
            page.heardInput(text, key: key)
        } else if BrowserPageNews.read(text)?.type == "ready" {
            page.pageStarted(key: key) { [weak web] order in
                web?.callAsyncJavaScript("window.conclaveBrowserOrder(JSON.parse(order))", arguments: ["order": order], in: nil,
                                         in: .page, completionHandler: nil)
            }
        } else {
            page.heard(text, key: key)
        }
    }
}

extension BrowserPageHost: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame == true, let url = action.request.url,
              url.scheme == BrowserPageAddress.iosScheme, url.path == BrowserPageAddress.pagePath else { return .cancel }
        return .allow
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation?, withError error: Error) {
        page.pageEnded(key: key)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation?, withError error: Error) {
        page.pageEnded(key: key)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        page.pageEnded(key: key)
    }
}

enum BrowserEditActions {
    static func allows(_ action: Selector, isTyping: Bool) -> Bool {
        switch action {
        case #selector(UIResponderStandardEditActions.cut(_:)):
            return isTyping
        case #selector(UIResponderStandardEditActions.copy(_:)), #selector(UIResponderStandardEditActions.selectAll(_:)):
            return true
        case #selector(UIResponderStandardEditActions.paste(_:)):
            return UIPasteboard.general.hasStrings
        default:
            return false
        }
    }
}

enum BrowserArrowKeys {
    private static let modifiers: [UIKeyModifierFlags] = [
        [], .shift, .alternate, [.alternate, .shift], .command, [.command, .shift]
    ]
    private static let keys: [String: BrowserPageKey] = [
        UIKeyCommand.inputLeftArrow: .arrowLeft,
        UIKeyCommand.inputUpArrow: .arrowUp,
        UIKeyCommand.inputRightArrow: .arrowRight,
        UIKeyCommand.inputDownArrow: .arrowDown
    ]

    static func order(for input: String?, holding held: UIKeyModifierFlags) -> BrowserPageOrder? {
        guard let input, let key = keys[input] else { return nil }
        let reach: BrowserKeyReach = held.contains(.command) ? .line : held.contains(.alternate) ? .word : .character
        return BrowserPageOrder.key(key, reach: reach, isExtending: held.contains(.shift))
    }

    @MainActor static func commands(action: Selector) -> [UIKeyCommand] {
        keys.keys.flatMap { input in
            modifiers.map { held in
                let command = UIKeyCommand(input: input, modifierFlags: held, action: action)
                command.wantsPriorityOverSystemBehavior = true
                return command
            }
        }
    }
}

final class BrowserKeyboardField: UITextView, UITextViewDelegate {
    private static let longestKept = 400
    private let page: BrowserPagePresenter
    private var sent = BrowserTyping.guardText

    init(page: BrowserPagePresenter) {
        self.page = page
        super.init(frame: CGRect(x: 0, y: 0, width: 1, height: 1), textContainer: nil)
        delegate = self
        text = sent
        alpha = 0.01
        isAccessibilityElement = false
        isUserInteractionEnabled = false
        autocapitalizationType = .none
        autocorrectionType = .no
        spellCheckingType = .no
        smartQuotesType = .no
        smartDashesType = .no
        smartInsertDeleteType = .no
        keyboardAppearance = .dark
        inputAssistantItem.leadingBarButtonGroups = []
        inputAssistantItem.trailingBarButtonGroups = []
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError()
    }

    override var keyCommands: [UIKeyCommand]? {
        markedTextRange == nil ? BrowserArrowKeys.commands(action: #selector(pressArrow(_:))) : nil
    }

    @objc private func pressArrow(_ command: UIKeyCommand) {
        guard let order = BrowserArrowKeys.order(for: command.input, holding: command.modifierFlags) else { return }
        page.send([order])
        startAgain()
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        action == #selector(pressArrow(_:)) || BrowserEditActions.allows(action, isTyping: page.isTyping)
    }

    override func cut(_ sender: Any?) {
        page.cut()
    }

    override func copy(_ sender: Any?) {
        page.copy()
    }

    override func paste(_ sender: Any?) {
        page.paste(UIPasteboard.general.string ?? "")
    }

    override func selectAll(_ sender: Any?) {
        page.send([BrowserPageOrder.selectAll()])
    }

    func textViewDidBeginEditing(_ textView: UITextView) {
        startAgain()
    }

    func textViewDidChange(_ textView: UITextView) {
        if markedTextRange != nil { return }
        let typed = text ?? ""
        page.send(BrowserTyping.orders(BrowserTyping.change(from: sent, to: typed)))
        sent = typed
        if !typed.hasPrefix(BrowserTyping.guardText) || typed.contains("\n") || typed.count > Self.longestKept { startAgain() }
    }

    func textViewDidEndEditing(_ textView: UITextView) {
        page.setTyping(false)
    }

    private func startAgain() {
        sent = BrowserTyping.guardText
        text = sent
    }
}

final class BrowserPageAssets: NSObject, WKURLSchemeHandler {
    private static let largestAsset = 24 * 1024 * 1024
    private static let store = URLSession(configuration: {
        let configuration = URLSessionConfiguration.default
        let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("shared-browser")
        configuration.urlCache = URLCache(memoryCapacity: 0, diskCapacity: 384 * 1024 * 1024, directory: folder)
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        return configuration
    }(), delegate: BrowserAssetRedirects(), delegateQueue: nil)

    private let frames: BrowserFrameQueue
    private let pageKey: String
    var sfuURL: String
    private var waiting: [ObjectIdentifier: WKURLSchemeTask] = [:]
    private var frameTickets: [ObjectIdentifier: Int] = [:]

    init(frames: BrowserFrameQueue, pageKey: String, sfuURL: String) {
        self.frames = frames
        self.pageKey = pageKey
        self.sfuURL = sfuURL
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let id = ObjectIdentifier(task)
        waiting[id] = task
        switch BrowserPageAddress.request(path: url.path) {
        case .page:
            let file = Bundle.module.url(forResource: BrowserPageAddress.resource, withExtension: "html")
            answer(id, file.flatMap { try? Data(contentsOf: $0) }, type: "text/html; charset=utf-8")
        case .nextFrame:
            let ticket = frames.next(for: pageKey) { [weak self] frame in
                self?.answer(id, frame.map(\.body) ?? Data(), type: "application/octet-stream") ?? false
            }
            if waiting[id] != nil { frameTickets[id] = ticket }
        case .asset(let path):
            guard let address = BrowserPageAddress.assetURL(sfuURL: sfuURL, path: path), let source = URL(string: address) else {
                answer(id, nil, type: "")
                return
            }
            Self.store.dataTask(with: source) { [weak self] data, response, _ in
                let isGood = (response as? HTTPURLResponse)?.statusCode == 200 && (data?.count ?? 0) <= Self.largestAsset
                DispatchQueue.main.async {
                    self?.answer(id, isGood ? data : nil, type: BrowserPageAddress.mimeType(path: path))
                }
            }.resume()
        case .refused:
            answer(id, nil, type: "")
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        waiting[id] = nil
        if let ticket = frameTickets.removeValue(forKey: id) { frames.cancel(ticket) }
    }

    @discardableResult
    private func answer(_ id: ObjectIdentifier, _ body: Data?, type: String) -> Bool {
        frameTickets[id] = nil
        guard let task = waiting.removeValue(forKey: id), let url = task.request.url,
              let response = HTTPURLResponse(url: url, statusCode: body == nil ? 404 : 200, httpVersion: "HTTP/1.1",
                                             headerFields: ["Content-Type": type, "Cache-Control": "no-store"]) else { return false }
        task.didReceive(response)
        task.didReceive(body ?? Data())
        task.didFinish()
        return true
    }
}

private final class BrowserAssetRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}
#endif
