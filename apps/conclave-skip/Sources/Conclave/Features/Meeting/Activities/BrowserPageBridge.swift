import Foundation

struct BrowserFrame {
    let id: Int
    let message: Data

    var body: Data {
        var bytes = Data([UInt8((id >> 24) & 255), UInt8((id >> 16) & 255), UInt8((id >> 8) & 255), UInt8(id & 255)])
        bytes.append(message)
        return bytes
    }
}

struct BrowserFrameReader {
    let ticket: Int
    let take: (BrowserFrame?) -> Bool
}

final class BrowserFrameQueue {
    private let lock = NSLock()
    private var pageKey = ""
    private var waiting: [BrowserFrame] = []
    private var answers: [Int: (Bool) -> Void] = [:]
    private var reader: BrowserFrameReader? = nil
    private var isDelivering = false
    private var stream = 0
    private var lastId = 0
    private var lastTicket = 0

    func offer(_ message: Data, answer: @escaping (Bool) -> Void) {
        lock.lock()
        lastId += 1
        waiting.append(BrowserFrame(id: lastId, message: message))
        answers[lastId] = answer
        lock.unlock()
        deliver()
    }

    @discardableResult
    func next(for key: String, take: @escaping (BrowserFrame?) -> Bool) -> Int {
        lock.lock()
        if key != pageKey {
            lock.unlock()
            _ = take(nil)
            return 0
        }
        lastTicket += 1
        let ticket = lastTicket
        let replaced = reader
        reader = BrowserFrameReader(ticket: ticket, take: take)
        lock.unlock()
        if let replaced { _ = replaced.take(nil) }
        deliver()
        return ticket
    }

    func cancel(_ ticket: Int) {
        lock.lock()
        if reader?.ticket == ticket { reader = nil }
        lock.unlock()
    }

    func drawn(id: Int, isDrawn: Bool) {
        lock.lock()
        let answer = answers[id]
        answers[id] = nil
        lock.unlock()
        answer?(isDrawn)
    }

    func open(for key: String) {
        lock.lock()
        let isSame = key == pageKey
        pageKey = key
        lock.unlock()
        if !isSame { clear() }
    }

    func clear() {
        lock.lock()
        let left = reader
        reader = nil
        waiting = []
        answers = [:]
        stream += 1
        lock.unlock()
        if let left { _ = left.take(nil) }
    }

    private func deliver() {
        lock.lock()
        guard !isDelivering, !waiting.isEmpty, let ready = reader else {
            lock.unlock()
            return
        }
        isDelivering = true
        reader = nil
        let frame = waiting.removeFirst()
        let from = stream
        lock.unlock()
        let isTaken = ready.take(frame)
        lock.lock()
        isDelivering = false
        if !isTaken && from == stream { waiting.insert(frame, at: 0) }
        lock.unlock()
        deliver()
    }
}

struct BrowserPointer: Codable, Equatable {
    let key: Int
    let name: String
    let color: String

    static func make(key: Int, name: String, userId: String) -> BrowserPointer {
        let fill = ConclaveAvatarIdentity.make(name: name, id: userId).fill
        let shades = [fill >> 16, fill >> 8, fill].map { String($0 & 255) }
        return BrowserPointer(key: key, name: name, color: "rgb(" + shades.joined(separator: ", ") + ")")
    }
}

struct BrowserPageOrder: Codable, Equatable {
    let type: String
    let canUse: Bool?
    let isSharer: Bool?
    let width: Double?
    let height: Double?
    let isTyping: Bool?
    let text: String?
    let key: String?
    let reach: String?
    let isExtending: Bool?
    let isIn: Bool?
    let isDown: Bool?
    let owners: [BrowserPointer]?

    init(type: String, canUse: Bool? = nil, isSharer: Bool? = nil, width: Double? = nil, height: Double? = nil,
         isTyping: Bool? = nil, text: String? = nil, key: String? = nil, reach: String? = nil, isExtending: Bool? = nil,
         isIn: Bool? = nil, isDown: Bool? = nil, owners: [BrowserPointer]? = nil) {
        self.type = type
        self.canUse = canUse
        self.isSharer = isSharer
        self.width = width
        self.height = height
        self.isTyping = isTyping
        self.text = text
        self.key = key
        self.reach = reach
        self.isExtending = isExtending
        self.isIn = isIn
        self.isDown = isDown
        self.owners = owners
    }

    var json: String {
        guard let data = try? JSONEncoder().encode(self) else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }

    static func use(canUse: Bool, isSharer: Bool) -> BrowserPageOrder {
        return BrowserPageOrder(type: "use", canUse: canUse, isSharer: isSharer)
    }

    static func stage(width: Double, height: Double) -> BrowserPageOrder {
        return BrowserPageOrder(type: "stage", width: width, height: height)
    }

    static func typing(_ isOn: Bool) -> BrowserPageOrder {
        return BrowserPageOrder(type: "typing", isTyping: isOn)
    }

    static func text(_ typed: String) -> BrowserPageOrder {
        return BrowserPageOrder(type: "text", text: typed)
    }

    static func key(_ name: BrowserPageKey, reach: BrowserKeyReach = BrowserKeyReach.character, isExtending: Bool = false) -> BrowserPageOrder {
        let far: String? = reach == BrowserKeyReach.character ? nil : reach.rawValue
        let extending: Bool? = isExtending ? true : nil
        return BrowserPageOrder(type: "key", key: name.rawValue, reach: far, isExtending: extending)
    }

    static func selectAll() -> BrowserPageOrder {
        return BrowserPageOrder(type: "selectAll")
    }

    static func cut(_ copied: String) -> BrowserPageOrder {
        return BrowserPageOrder(type: "cut", text: copied)
    }

    static func cursorOwners(_ pointers: [BrowserPointer]) -> BrowserPageOrder {
        return BrowserPageOrder(type: "cursorOwners", owners: pointers)
    }

    static func zoom(isIn zoomsIn: Bool) -> BrowserPageOrder {
        return BrowserPageOrder(type: "zoom", isIn: zoomsIn)
    }

    static func scroll(isDown goesDown: Bool) -> BrowserPageOrder {
        return BrowserPageOrder(type: "scroll", isDown: goesDown)
    }
}

enum BrowserPageKey: String, CaseIterable, Equatable {
    case backspace = "Backspace"
    case tab = "Tab"
    case enter = "Enter"
    case escape = "Escape"
    case arrowLeft = "ArrowLeft"
    case arrowUp = "ArrowUp"
    case arrowRight = "ArrowRight"
    case arrowDown = "ArrowDown"
}

enum BrowserKeyReach: String, Equatable {
    case character = "character"
    case word = "word"
    case line = "line"
}

struct BrowserPageNews: Codable, Equatable {
    let type: String
    let id: Int?
    let isDrawn: Bool?
    let width: Double?
    let height: Double?
    let x: Double?
    let y: Double?

    static func read(_ text: String) -> BrowserPageNews? {
        guard let data = text.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(BrowserPageNews.self, from: data)
    }
}

enum BrowserPageRequest: Equatable {
    case page
    case nextFrame
    case asset(String)
    case refused
}

enum BrowserPageAddress {
    static let iosScheme = "conclave-browser"
    static let iosHost = "page"
    static let androidOrigin = "https://appassets.androidplatform.net"
    static let resource = "native-shared-browser"
    static let pagePort = "conclaveBrowserPage"
    static let inputPort = "conclaveBrowserInput"
    static let pagePath = "/" + resource + ".html"
    static let framePath = "/frames/next"
    static let rendererFolder = "/browser/renderer/"
    static let fontFolder = "/browser/fonts/"

    static var iosOrigin: String { return iosScheme + "://" + iosHost }

    static func page(origin: String, renderer: String) -> String {
        return origin + pagePath + "?renderer=" + renderer
    }

    static func request(path requested: String) -> BrowserPageRequest {
        if requested == pagePath { return BrowserPageRequest.page }
        if requested == framePath { return BrowserPageRequest.nextFrame }
        if requested.hasPrefix(rendererFolder) {
            let name = String(requested.dropFirst(rendererFolder.count))
            let isRenderer = name.count == 69 && name.hasSuffix(".wasm") && contains(String(name.dropLast(5)), only: "0123456789abcdef")
            return isRenderer ? BrowserPageRequest.asset(requested) : BrowserPageRequest.refused
        }
        if requested.hasPrefix(fontFolder) {
            let name = String(requested.dropFirst(fontFolder.count))
            let isFont = !name.isEmpty && name.count <= 128 && !name.hasPrefix(".")
                && contains(name.lowercased(), only: "abcdefghijklmnopqrstuvwxyz0123456789-_.")
            return isFont ? BrowserPageRequest.asset(requested) : BrowserPageRequest.refused
        }
        return BrowserPageRequest.refused
    }

    static func assetURL(sfuURL: String, path asset: String) -> String? {
        guard let components = URLComponents(string: sfuURL), let scheme = components.scheme?.lowercased(),
              scheme == "https" || scheme == "http", let host = components.host, !host.isEmpty else { return nil }
        let port = components.port.map { ":" + String($0) } ?? ""
        return scheme + "://" + host + port + asset
    }

    static func mimeType(path requested: String) -> String {
        return requested.hasSuffix(".wasm") ? "application/wasm" : "application/octet-stream"
    }

    private static func contains(_ name: String, only allowed: String) -> Bool {
        for character in name where !allowed.contains(character) {
            return false
        }
        return true
    }
}

struct BrowserTyped: Equatable {
    let erased: Int
    let text: String
}

enum BrowserTyping {
    static let guardText = "\u{200B}"

    static func change(from before: String, to after: String) -> BrowserTyped {
        let old = characters(before)
        let new = characters(after)
        var shared = 0
        while shared < old.count && shared < new.count && old[shared] == new[shared] {
            shared += 1
        }
        return BrowserTyped(erased: old.count - shared, text: Array(new[shared..<new.count]).joined(separator: ""))
    }

    static func orders(_ change: BrowserTyped) -> [BrowserPageOrder] {
        var orders: [BrowserPageOrder] = []
        for _ in 0..<change.erased {
            orders.append(BrowserPageOrder.key(BrowserPageKey.backspace))
        }
        var line = ""
        for character in change.text {
            if character == "\n" || character == "\t" {
                if !line.isEmpty { orders.append(BrowserPageOrder.text(line)) }
                line = ""
                orders.append(BrowserPageOrder.key(character == "\n" ? BrowserPageKey.enter : BrowserPageKey.tab))
            } else if String(character) != guardText {
                line += String(character)
            }
        }
        if !line.isEmpty { orders.append(BrowserPageOrder.text(line)) }
        return orders
    }

    private static func characters(_ text: String) -> [String] {
        var result: [String] = []
        #if SKIP
        let edges = java.text.BreakIterator.getCharacterInstance()
        edges.setText(text)
        var start = edges.first()
        var end = edges.next()
        while end != java.text.BreakIterator.DONE {
            result.append(text.substring(start, end))
            start = end
            end = edges.next()
        }
        #else
        for character in text {
            result.append(String(character))
        }
        #endif
        return result
    }
}
