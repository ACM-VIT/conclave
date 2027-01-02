#if !SKIP
import Foundation
import Testing
#if os(iOS)
import UIKit
#endif
@testable import Conclave

@MainActor
private final class Clock {
    private var waiting: [(millis: Int, go: CheckedContinuation<Void, Never>)] = []

    func sleep(_ millis: Int) async {
        await withCheckedContinuation { waiting.append((millis: millis, go: $0)) }
    }

    func pass(_ millis: Int) async -> Bool {
        guard await settle({ self.waiting.contains { $0.millis == millis } }) else { return false }
        let due = waiting.filter { $0.millis == millis }
        waiting.removeAll { $0.millis == millis }
        for wait in due { wait.go.resume() }
        for _ in 0..<50 { await Task.yield() }
        return true
    }

    func waits(_ millis: Int) -> Int {
        waiting.filter { $0.millis == millis }.count
    }

    func finish() {
        for wait in waiting { wait.go.resume() }
        waiting = []
    }
}

private final class TestSurface: BrowserPageSurface {
    var isClosed = false
    func close() { isClosed = true }
}

@MainActor
private final class Rig {
    let page = BrowserPagePresenter()
    let clock = Clock()
    var commands: [BrowserPageCommand] = []
    var orders: [String] = []

    init(shown: Bool = true) {
        let clock = self.clock
        page.sleep = { millis in await clock.sleep(millis) }
        page.onCommand = { [weak self] command in self?.commands.append(command) }
        if shown { page.setOnScreen(true) }
    }

    func startPage() {
        page.pageStarted(key: page.model.pageKey) { [weak self] order in self?.orders.append(order) }
    }

    func draw() {
        page.heard(#"{"type":"shown"}"#, key: page.model.pageKey)
    }

    func watches() -> Int {
        return commands.filter { if case .watch = $0 { return true } else { return false } }.count
    }

    var lastCursors: String? {
        return orders.last { $0.contains(#""type":"cursors""#) }
    }

    func has(order part: String) -> Bool {
        return orders.contains { $0.contains(part) }
    }
}

private let renderer = String(repeating: "a", count: 64)

private func fields(_ order: String) throws -> NSDictionary {
    return try #require(JSONSerialization.jsonObject(with: Data(order.utf8)) as? NSDictionary)
}

private func pageState(_ status: SharedBrowserStatus = .live, title: String = "Example", loading: Bool = false, back: Bool = true,
                       access: SharedBrowserAccess = .everyone, renderer name: String? = renderer) -> SharedBrowserPageState {
    return SharedBrowserPageState(status: status, title: title, loading: loading, canGoBack: back, canGoForward: false, access: access,
                                  renderer: name)
}

private func inputs(session: Int = 1, active: Bool = true, connected: Bool = true, host: Bool = false, observer: Bool = false,
                    sharing: Bool = false, address: String = "https://www.example.com/docs",
                    page: SharedBrowserPageState = pageState(), pointers: [BrowserPointer] = []) -> BrowserPageInputs {
    return BrowserPageInputs(callSession: session, isActive: active, isConnected: connected, isHost: host, isObserver: observer,
                             address: address, sharerName: sharing ? "You" : "Avery", isYouSharing: sharing, page: page,
                             pointers: pointers, assetsURL: "https://sfu.example")
}

@MainActor
struct SharedBrowserCursorTests {
    private let maya = BrowserPointer(key: 1, name: "Maya", color: "rgb(1, 2, 3)")

    @Test func thePageIsToldWhoPointsWhereFromTheMomentItStarts() {
        let rig = Rig()
        rig.page.apply(inputs(pointers: [maya]))
        rig.page.showCursors("[[1,10,20,0,0]]")
        #expect(rig.orders.isEmpty)
        rig.startPage()
        #expect(rig.has(order: #""name":"Maya""#))
        #expect(rig.orders.last == #"{"type":"cursors","cursors":[[1,10,20,0,0]]}"#)

        rig.page.apply(inputs(pointers: [BrowserPointer(key: 1, name: "Maya Lopez", color: "rgb(1, 2, 3)")]))
        #expect(rig.orders.last?.contains("Maya Lopez") == true)
        let told = rig.orders.count
        let model = rig.page.model
        rig.page.showCursors("[[1,11,20,0,0]]")
        #expect(rig.orders.count == told + 1 && rig.page.model == model)
        rig.clock.finish()
    }

    @Test func cursorsGoWhenThePageIsNoLongerWatched() {
        let rig = Rig()
        rig.page.apply(inputs(pointers: [maya]))
        rig.startPage()
        rig.page.showCursors("[[1,10,20,0,0]]")
        rig.page.apply(inputs(connected: false, pointers: [maya]))
        #expect(rig.lastCursors == #"{"type":"cursors","cursors":[]}"#)
        rig.page.showCursors("[[1,10,20,0,0]]")
        #expect(rig.lastCursors == #"{"type":"cursors","cursors":[]}"#, "a late list does not bring them back")
        rig.clock.finish()
    }

    @Test func cuttingCopiesFirstAndThenRemovesThatVeryText() {
        let rig = Rig()
        var clipboard: [String] = []
        rig.page.onCopied = { clipboard.append($0) }
        rig.page.apply(inputs())
        rig.startPage()
        rig.page.cut()
        #expect(rig.commands.last == .copy(isCut: true, browser: 1))
        #expect(!rig.has(order: #""cut""#))
        rig.page.copyAnswered("a word", isCut: true, browser: 1)
        #expect(clipboard == ["a word"])
        #expect(rig.has(order: #""type":"cut""#) && rig.has(order: #""text":"a word""#))

        let told = rig.orders.count
        rig.page.copyAnswered("", isCut: true, browser: 1)
        rig.page.copyAnswered("kept", isCut: false, browser: 1)
        #expect(rig.orders.count == told)
        rig.clock.finish()
    }
}

@MainActor
struct SharedBrowserPageTests {
    @Test func thePageIsWatchedOnlyWhileItIsOnScreen() async {
        let rig = Rig(shown: false)
        rig.page.apply(inputs())
        #expect(rig.commands.isEmpty)
        rig.page.setOnScreen(true)
        #expect(rig.commands == [.watch(1)])

        rig.page.setOnScreen(false)
        #expect(rig.commands == [.watch(1)], "a short look at the video keeps the stream")
        rig.page.setOnScreen(true)
        #expect(await rig.clock.pass(SharedBrowserTimeouts.keepWatchingMillis))
        #expect(rig.commands == [.watch(1)])

        rig.page.setOnScreen(false)
        #expect(await rig.clock.pass(SharedBrowserTimeouts.keepWatchingMillis))
        #expect(rig.commands == [.watch(1), .unwatch])
        rig.page.setOnScreen(true)
        #expect(rig.commands == [.watch(1), .unwatch, .watch(2)])
        rig.clock.finish()
    }

    @Test func aDroppedConnectionKeepsThePictureAndWatchesAgain() async {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.startPage()
        #expect(rig.page.model.notice == .opening)
        rig.draw()
        #expect(rig.page.model.notice == .none && rig.page.model.hasPicture)

        rig.page.apply(inputs(connected: false))
        #expect(rig.commands.last == .unwatch)
        #expect(!(await rig.clock.pass(SharedBrowserTimeouts.sayReconnectingMillis)))
        #expect(rig.page.model.notice == .none && rig.page.model.hasPicture, "the banner of the call tells of its line")

        rig.page.apply(inputs())
        #expect(rig.watches() == 2 && rig.page.model.notice == .none)
        rig.clock.finish()
    }

    @Test func aBrowserThatLostItsOwnConnectionSaysSoAfterASecond() async {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.startPage()
        rig.draw()

        rig.page.apply(inputs(page: pageState(.reconnecting)))
        #expect(rig.page.model.notice == .none, "a blip is not announced")
        #expect(await rig.clock.pass(SharedBrowserTimeouts.sayReconnectingMillis))
        #expect(rig.page.model.notice == .reconnecting && rig.page.model.hasPicture)

        rig.page.apply(inputs(connected: false, page: pageState(.reconnecting)))
        #expect(rig.page.model.notice == .none)
        rig.clock.finish()
    }

    @Test func aPageThatLostItsDrawingIsSentEverythingAgainUnderTheOldPicture() {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.startPage()
        rig.draw()
        let first = rig.page.model.pageKey
        rig.page.heard(#"{"type":"lost"}"#, key: first)
        #expect(rig.commands == [.watch(1), .unwatch, .watch(2)])
        #expect(rig.page.model.hasPicture && rig.page.model.notice == .none && rig.page.model.pageKey == first)
        rig.page.apply(inputs(connected: false))
        rig.page.heard(#"{"type":"lost"}"#, key: first)
        #expect(rig.commands.last == .unwatch && rig.watches() == 2)
        rig.clock.finish()
    }

    @Test func nothingIsTypedIntoAPageThatIsNotConnected() {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.startPage()
        rig.draw()
        rig.page.setTyping(true)
        rig.page.apply(inputs(connected: false))
        #expect(!rig.page.isTyping && rig.page.model.canUse, "the keyboard goes and the bar stays")
        #expect(rig.has(order: #""canUse":false"#))
        rig.orders = []
        rig.commands = []
        rig.page.setTyping(true)
        rig.page.paste("lost")
        rig.page.cut()
        rig.page.heardInput("[]", key: rig.page.model.pageKey)
        #expect(!rig.page.isTyping && rig.orders.isEmpty && rig.commands.isEmpty)

        rig.page.apply(inputs())
        #expect(rig.has(order: #""canUse":true"#))
        rig.page.setTyping(true)
        #expect(rig.page.isTyping)
        rig.clock.finish()
    }

    @Test func aRefusedWatchIsAskedAgain() async {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.page.watchFailed(1)
        #expect(await rig.clock.pass(SharedBrowserTimeouts.watchAgainMillis))
        #expect(rig.commands == [.watch(1), .watch(2)])

        rig.page.watchFailed(1)
        rig.page.watchFailed(2)
        rig.page.apply(inputs(active: false))
        #expect(await rig.clock.pass(SharedBrowserTimeouts.watchAgainMillis))
        #expect(rig.commands.last == .unwatch && rig.watches() == 2, "nothing is asked for a page that closed")
        rig.clock.finish()
    }

    @Test func aPictureThatNeverComesFailsAndTryAgainStartsAFreshPage() async {
        let rig = Rig()
        rig.page.apply(inputs())
        let first = rig.page.model.pageKey
        #expect(await rig.clock.pass(SharedBrowserTimeouts.firstFrameMillis))
        #expect(rig.page.model.notice == .undrawable && rig.page.model.canTryAgain && rig.page.model.pageKey.isEmpty)
        #expect(rig.commands.last == .unwatch)

        rig.page.tryAgain()
        #expect(rig.page.model.notice == .opening && !rig.page.model.pageKey.isEmpty && rig.page.model.pageKey != first)
        #expect(rig.commands.last == .watch(2))
        rig.page.heard(#"{"type":"shown"}"#, key: first)
        #expect(!rig.page.model.hasPicture, "the page that was replaced says nothing")
        rig.draw()
        #expect(rig.page.model.notice == .none)
        rig.clock.finish()
    }

    @Test func aFloatingPageIsStillWatchedAfterTheStageIsGone() async {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.page.heard(#"{"type":"shown","width":1280,"height":960}"#, key: rig.page.model.pageKey)
        #expect(rig.page.pageSize == RendererFrameSize(width: 1280, height: 960))
        rig.page.setFloating(true)
        rig.page.setOnScreen(false)
        #expect(await rig.clock.pass(SharedBrowserTimeouts.keepWatchingMillis))
        #expect(rig.watches() == 1 && !rig.commands.contains(.unwatch))
        rig.page.setFloating(false)
        #expect(rig.commands.last == .unwatch)
        rig.clock.finish()
    }

    @Test func aPageThatFloatedInTheLastCallIsNotWatchedUnseenInTheNext() async {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.page.setFloating(true)
        rig.page.setOnScreen(false)
        #expect(await rig.clock.pass(SharedBrowserTimeouts.keepWatchingMillis))
        rig.page.reset()
        let watches = rig.watches()
        rig.page.apply(inputs())
        #expect(rig.watches() == watches)
        rig.clock.finish()
    }

    @Test func aPageThatReloadsUnseenIsGivenUpOnlyWhenSomebodyWaitsForIt() async {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.draw()
        rig.page.setFloating(true)
        rig.page.setOnScreen(false)
        #expect(await rig.clock.pass(SharedBrowserTimeouts.keepWatchingMillis))
        let timers = rig.clock.waits(SharedBrowserTimeouts.firstFrameMillis)
        rig.page.pageEnded(key: rig.page.model.pageKey)
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.watches() == 2 && rig.clock.waits(SharedBrowserTimeouts.firstFrameMillis) == timers)
        rig.page.setOnScreen(true)
        #expect(await settle { rig.clock.waits(SharedBrowserTimeouts.firstFrameMillis) == timers + 1 })
        #expect(await rig.clock.pass(SharedBrowserTimeouts.firstFrameMillis))
        #expect(rig.page.model.notice == .undrawable)
        rig.clock.finish()
    }

    @Test func aPageThatDiesAfterDrawingComesBackByItself() {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.draw()
        let first = rig.page.model.pageKey
        rig.page.pageEnded(key: first)
        #expect(rig.page.model.notice == .opening && rig.page.model.pageKey != first && rig.watches() == 2)
        rig.page.pageEnded(key: first)
        #expect(rig.watches() == 2)
        rig.page.pageEnded(key: rig.page.model.pageKey)
        #expect(rig.page.model.notice == .undrawable, "a page that cannot draw even once stops trying")
        rig.clock.finish()
    }

    @Test func aPageThatCannotBeReachedIsReloadedOnlyByPeopleWhoMayUseIt() {
        let rig = Rig()
        rig.page.apply(inputs(page: pageState(.failed)))
        #expect(rig.page.model.notice == .unreachable && rig.page.model.canTryAgain)
        rig.page.tryAgain()
        #expect(rig.commands.last == .control(.reload))
        rig.page.apply(inputs(page: pageState(.failed, access: .sharer)))
        #expect(rig.page.model.notice == .unreachable && !rig.page.model.canTryAgain)
        rig.clock.finish()
    }

    @Test func onlyMeTakesTheControlsFromEveryoneElse() {
        let rig = Rig()
        rig.page.apply(inputs(host: true))
        rig.startPage()
        rig.page.setTyping(true)
        #expect(rig.page.model.canUse && rig.page.isTyping && rig.has(order: #""canUse":true"#))

        rig.orders = []
        rig.page.apply(inputs(host: true, page: pageState(access: .sharer)))
        #expect(!rig.page.model.canUse && !rig.page.model.canGoBack && !rig.page.isTyping && rig.page.model.isHost)
        #expect(rig.has(order: #""canUse":false"#))
        let before = rig.commands
        rig.page.heardInput("[]", key: rig.page.model.pageKey)
        rig.page.control(.back)
        rig.page.copy()
        rig.page.setTyping(true)
        #expect(!rig.page.open("example.org") && !rig.page.isTyping && rig.commands == before)
        rig.page.setAccess(.everyone)
        #expect(rig.commands.last == .setAccess(.everyone), "the host can give it back")

        rig.page.apply(inputs(sharing: true, page: pageState(access: .sharer)))
        #expect(rig.page.model.canUse && rig.page.model.canGoBack)
        rig.page.setAccess(.everyone)
        rig.page.close()
        #expect(rig.commands.last == .setAccess(.everyone) && !rig.commands.contains(.close), "only the host closes it")

        rig.page.apply(inputs(host: true, observer: true, sharing: true))
        #expect(!rig.page.model.canUse && !rig.page.model.isHost && rig.watches() == 1, "an attendee only watches")
        rig.clock.finish()
    }

    @Test func aNewAddressShowsAtOnceAndComesBackWhenItIsRefused() {
        let rig = Rig()
        rig.page.apply(inputs())
        #expect(rig.page.model.site == "example.com")
        #expect(!rig.page.open("two words"))
        #expect(rig.page.model.problem == .spaces && rig.watches() == rig.commands.count)
        rig.page.clearProblem()
        #expect(rig.page.model.problem == .none)

        #expect(rig.page.open(" news.example.org/today "))
        #expect(rig.commands.last == .navigate("https://news.example.org/today", browser: 1))
        #expect(rig.page.model.site == "news.example.org" && rig.page.model.isLoading && rig.page.model.title.isEmpty)
        rig.page.openAnswered(false, browser: 1)
        #expect(rig.page.model.site == "example.com" && rig.page.model.didNotOpen)

        #expect(rig.page.open("http://plain.example"))
        #expect(!rig.page.model.didNotOpen && rig.commands.last == .navigate("http://plain.example", browser: 1))
        rig.page.apply(inputs(address: "http://plain.example/", page: pageState(title: "Plain", loading: false)))
        #expect(rig.page.model.title == "Plain" && !rig.page.model.isLoading)
        rig.clock.finish()
    }

    @Test func theHostClosesItOnceAndAFailureAllowsAnotherTry() {
        let rig = Rig()
        rig.page.apply(inputs(host: true))
        rig.page.close()
        rig.page.close()
        #expect(rig.commands.filter { $0 == .close }.count == 1 && rig.page.model.isClosing)
        rig.page.closeFailed()
        rig.page.close()
        #expect(rig.commands.filter { $0 == .close }.count == 2)

        let surface = TestSurface()
        rig.page.surface = surface
        rig.page.apply(inputs(active: false))
        #expect(surface.isClosed && rig.page.surface == nil && rig.page.model == BrowserPageModel.none && rig.commands.last == .unwatch)
        rig.clock.finish()
    }

    @Test func onlyTheSharerSetsTheSizeOfThePage() {
        let rig = Rig()
        rig.page.apply(inputs())
        let size = #"{"type":"resize","width":1280,"height":720}"#
        rig.page.heard(size, key: rig.page.model.pageKey)
        #expect(rig.watches() == rig.commands.count)
        rig.page.apply(inputs(sharing: true))
        rig.page.heard(size, key: rig.page.model.pageKey)
        #expect(rig.commands.last == .resize(width: 1280, height: 720))
        rig.clock.finish()
    }

    @Test func aPageThatStartsLateLearnsTheStageAndTheKeyboard() {
        let rig = Rig()
        rig.page.setStage(width: 390, height: 600)
        rig.page.apply(inputs())
        rig.page.setTyping(true)
        rig.startPage()
        #expect(rig.has(order: #""type":"use""#) && rig.has(order: #""width":390"#) && rig.has(order: #""isTyping":true"#))
        let told = rig.orders.count
        rig.page.setStage(width: 390, height: 600)
        #expect(rig.orders.count == told)
        rig.clock.finish()
    }

    @Test func copyPutsTheSelectionOnTheClipboardAndSaysSo() async {
        let rig = Rig()
        var copied: [String] = []
        rig.page.onCopied = { copied.append($0) }
        rig.page.apply(inputs())
        rig.page.copy()
        #expect(rig.commands.last == .copy(isCut: false, browser: 1))
        rig.page.copyAnswered("Hello", isCut: false, browser: 1)
        #expect(copied == ["Hello"] && rig.page.note == .copied)
        #expect(await rig.clock.pass(BrowserPagePresenter.noteMillis))
        #expect(rig.page.note == .none)
        rig.page.copyAnswered("", isCut: false, browser: 1)
        #expect(copied == ["Hello"] && rig.page.note == .nothingSelected)
        rig.clock.finish()
    }

    @Test func aLateAnswerDoesNotReachTheNextBrowser() {
        let rig = Rig()
        var copied: [String] = []
        rig.page.onCopied = { copied.append($0) }
        rig.page.apply(inputs())
        rig.startPage()
        rig.page.cut()
        rig.page.apply(inputs(active: false))
        rig.page.apply(inputs())
        rig.startPage()
        rig.page.copyAnswered("a word", isCut: true, browser: 1)
        rig.page.openAnswered(false, browser: 1)
        #expect(copied.isEmpty && !rig.has(order: #""type":"cut""#))
        #expect(rig.page.note == .none && !rig.page.model.didNotOpen)

        rig.page.cut()
        guard case .copy(true, let browser) = rig.commands.last else { Issue.record("no cut was asked for"); return }
        rig.page.copyAnswered("a word", isCut: true, browser: browser)
        #expect(copied == ["a word"] && rig.has(order: #""type":"cut""#))
        rig.clock.finish()
    }

    @Test func aTapThatIsNotForThePageReachesTheCall() {
        let rig = Rig()
        var taps = 0
        rig.page.onTapped = { taps += 1 }
        rig.page.apply(inputs())
        rig.startPage()
        rig.page.heard(#"{"type":"tapped"}"#, key: "another page")
        #expect(taps == 0)
        rig.page.heard(#"{"type":"tapped"}"#, key: rig.page.model.pageKey)
        #expect(taps == 1)
        rig.clock.finish()
    }

    @Test func pastedTextGoesToThePageAsText() {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.startPage()
        rig.orders = []
        rig.page.paste("a \"quoted\" line")
        rig.page.paste("")
        #expect(rig.orders.count == 1)
        let order = try? JSONDecoder().decode(BrowserPageOrder.self, from: Data(rig.orders[0].utf8))
        #expect(order == BrowserPageOrder.text("a \"quoted\" line"))
        rig.clock.finish()
    }
}

struct SharedBrowserFrameTests {
    private static let message = Data([75, 0, 1, 255, 10, 13, 0])
    private static let page = "renderer#0"

    private func openQueue() -> BrowserFrameQueue {
        let queue = BrowserFrameQueue()
        queue.open(for: Self.page)
        return queue
    }

    @Test func framesReachThePageInOrderWithTheirBytesUntouched() {
        let queue = openQueue()
        var taken: [Data] = []
        func read() {
            queue.next(for: Self.page) { frame in
                if let frame { taken.append(frame.body) }
                return true
            }
        }
        read()
        queue.offer(Self.message) { _ in }
        queue.offer(Data([1])) { _ in }
        #expect(taken == [Data([0, 0, 0, 1]) + Self.message])
        read()
        #expect(taken.last == Data([0, 0, 0, 2, 1]))
    }

    @Test func theServerIsAnsweredOnceAndOnlyAfterThePageHasDrawn() {
        let queue = openQueue()
        var answers: [Bool] = []
        queue.offer(Self.message) { answers.append($0) }
        queue.next(for: Self.page) { _ in true }
        #expect(answers.isEmpty)
        queue.drawn(id: 1, isDrawn: true)
        queue.drawn(id: 1, isDrawn: false)
        #expect(answers == [true])
    }

    @Test func aStreamThatEndsReleasesTheWaitingPageAndForgetsItsFrames() {
        let queue = openQueue()
        var answers: [Bool] = []
        var released = 0
        for _ in 0..<2 {
            queue.next(for: Self.page) { frame in
                if frame == nil { released += 1 }
                return true
            }
        }
        #expect(released == 1, "a second reader takes the place of the first")
        queue.clear()
        #expect(released == 2)
        queue.offer(Self.message) { answers.append($0) }
        queue.clear()
        queue.drawn(id: 1, isDrawn: true)
        #expect(answers.isEmpty)
        var next: BrowserFrame? = nil
        queue.next(for: Self.page) {
            next = $0
            return true
        }
        #expect(next == nil)
    }

    @Test func aFrameNobodyTookGoesToTheNextReaderAheadOfLaterOnes() {
        let queue = openQueue()
        var given: [Int] = []
        let stopped = queue.next(for: Self.page) { frame in
            given.append(frame?.id ?? 0)
            return true
        }
        queue.cancel(stopped)
        queue.next(for: Self.page) { _ in false }
        queue.offer(Self.message) { _ in }
        queue.offer(Self.message) { _ in }
        #expect(given.isEmpty)
        for _ in 0..<2 {
            queue.next(for: Self.page) { frame in
                given.append(frame?.id ?? 0)
                return true
            }
        }
        #expect(given == [1, 2])
    }

    @Test func aPageThatWasReplacedNeitherTakesAFrameNorPushesOutTheNewPage() {
        let queue = openQueue()
        queue.open(for: "renderer#1")
        var given: [Int] = []
        queue.next(for: "renderer#1") { frame in
            given.append(frame?.id ?? 0)
            return true
        }
        var old: [Int] = []
        queue.next(for: Self.page) { frame in
            old.append(frame?.id ?? 0)
            return true
        }
        #expect(old == [0])
        queue.offer(Self.message) { _ in }
        #expect(given == [1])
    }
}

struct SharedBrowserTypingTests {
    private func typed(_ before: String, _ after: String) -> [BrowserPageOrder] {
        return BrowserTyping.orders(BrowserTyping.change(from: before, to: after))
    }

    @Test func whatTheKeyboardDidBecomesTextAndKeys() {
        let start = BrowserTyping.guardText
        #expect(typed(start, start + "h") == [.text("h")])
        #expect(typed(start + "teh", start + "the ") == [.key(.backspace), .key(.backspace), .text("he ")])
        #expect(typed(start, "") == [.key(.backspace)], "deleting in an empty field still deletes on the page")
        #expect(typed(start, start + "one\ntwo") == [.text("one"), .key(.enter), .text("two")])
        #expect(typed(start + "a👨‍👩‍👧", start + "a") == [.key(.backspace)], "one emoji is one key")
        #expect(typed(start + "a", start + "a👍🏽é") == [.text("👍🏽é")])
        #expect(typed(start + "same", start + "same").isEmpty)
    }

    @Test func aKeyTellsThePageHowFarItReachesAndWhetherItSelects() throws {
        #expect(try fields(BrowserPageOrder.key(.arrowLeft).json) == ["type": "key", "key": "ArrowLeft"])
        #expect(try fields(BrowserPageOrder.key(.arrowLeft, reach: .word).json) == ["type": "key", "key": "ArrowLeft", "reach": "word"])
        #expect(try fields(BrowserPageOrder.key(.arrowUp, reach: .line, isExtending: true).json)
            == ["type": "key", "key": "ArrowUp", "reach": "line", "isExtending": true])
    }
}

struct SharedBrowserAddressTests {
    @Test func thePageReachesOnlyItsOwnPartsOfTheServer() {
        let wasm = "/browser/renderer/" + renderer + ".wasm"
        #expect(BrowserPageAddress.request(path: "/native-shared-browser.html") == .page)
        #expect(BrowserPageAddress.request(path: "/frames/next") == .nextFrame)
        #expect(BrowserPageAddress.request(path: wasm) == .asset(wasm))
        #expect(BrowserPageAddress.request(path: "/browser/fonts/Inter-Regular_1.ttf") == .asset("/browser/fonts/Inter-Regular_1.ttf"))
        for path in ["/", "/health", "/browser/renderer/abc.wasm", "/browser/renderer/" + String(repeating: "A", count: 64) + ".wasm",
                     "/browser/fonts/", "/browser/fonts/.env", "/browser/fonts/../state", "/browser/fonts/a%2Fb", "/rooms"] {
            #expect(BrowserPageAddress.request(path: path) == .refused, "\(path)")
        }
        #expect(BrowserPageAddress.assetURL(sfuURL: "https://sfu.example:4443/?token=secret", path: wasm) == "https://sfu.example:4443" + wasm)
        #expect(BrowserPageAddress.assetURL(sfuURL: "", path: wasm) == nil)
        #expect(BrowserPageAddress.assetURL(sfuURL: "file:///etc", path: wasm) == nil)
        #expect(BrowserPageAddress.mimeType(path: wasm) == "application/wasm")
    }

    @Test func aBareDomainIsAnAddress() {
        #expect(BrowserURLValidationPolicy.address(" example.com ") == "https://example.com")
        #expect(BrowserURLValidationPolicy.address("http://example.com/a") == "http://example.com/a")
        #expect(BrowserURLValidationPolicy.address("localhost:3000") == "https://localhost:3000")
    }

    @Test func theServersStateIsRead() throws {
        let text = #"{"active":true,"url":"https://example.com/","controllerUserId":"person_1","provider":"kitesurf","roomId":"r","#
            + #""page":{"status":"live","title":"Example Domain","loading":true,"canGoBack":true,"canGoForward":false,"access":"sharer","#
            + #""renderer":""# + renderer + #""}}"#
        let state = try JSONDecoder().decode(BrowserStateNotification.self, from: Data(text.utf8))
        #expect(state.noVncUrl == nil)
        #expect(state.page == SharedBrowserPageState(status: .live, title: "Example Domain", loading: true, canGoBack: true,
                                                     canGoForward: false, access: .sharer, renderer: renderer))
        let old = try JSONDecoder().decode(BrowserStateNotification.self,
                                           from: Data(#"{"active":true,"url":"https://example.com/","noVncUrl":"https://b.example"}"#.utf8))
        #expect(old.page == nil && old.noVncUrl == "https://b.example")
    }
}

#if os(iOS)
@MainActor
struct SharedBrowserHardwareKeyTests {
    @Test func everyArrowReachesThePageWithTheKeysHeldWithIt() throws {
        let rig = Rig()
        rig.page.apply(inputs())
        rig.startPage()
        rig.draw()
        let field = BrowserKeyboardField(page: rig.page)
        let commands = try #require(field.keyCommands)
        let arrows: [(String, BrowserPageKey)] = [
            (UIKeyCommand.inputLeftArrow, .arrowLeft), (UIKeyCommand.inputRightArrow, .arrowRight),
            (UIKeyCommand.inputUpArrow, .arrowUp), (UIKeyCommand.inputDownArrow, .arrowDown)
        ]
        let holds: [(UIKeyModifierFlags, BrowserKeyReach, Bool)] = [
            ([], .character, false), (.shift, .character, true),
            (.alternate, .word, false), ([.alternate, .shift], .word, true),
            (.command, .line, false), ([.command, .shift], .line, true)
        ]
        #expect(commands.count == arrows.count * holds.count)
        for (input, key) in arrows {
            for (held, reach, isExtending) in holds {
                let command = try #require(commands.first { $0.input == input && $0.modifierFlags == held })
                #expect(command.wantsPriorityOverSystemBehavior)
                _ = field.perform(try #require(command.action), with: command)
                let sent = try fields(try #require(rig.orders.last))
                #expect(try sent == fields(BrowserPageOrder.key(key, reach: reach, isExtending: isExtending).json))
            }
        }
        rig.clock.finish()
    }
}
#endif

#if os(macOS)
@MainActor
struct SharedBrowserCallTests {
    private func call() -> MeetingViewModel {
        let viewModel = isolatedViewModel()
        viewModel.testDetachHostNetworkMonitor()
        viewModel.state = MeetingState(userId: "local@example.com#local-session", sessionId: "local-session")
        viewModel.state.roomId = "room-a"
        viewModel.state.connectionState = ConnectionState.joined
        return viewModel
    }

    private func notice(noVncUrl: String? = nil, page: SharedBrowserPageState? = nil) -> BrowserStateNotification {
        return BrowserStateNotification(active: true, url: "https://example.com/", noVncUrl: noVncUrl, controllerUserId: "avery",
                                        provider: page == nil ? "chromium" : "kitesurf", page: page, roomId: "room-a")
    }

    @Test func aStreamedPageAndAnOlderBrowserEachGetTheirOwnStage() async {
        let viewModel = call()
        let session = viewModel.activitySession
        viewModel.socketManager.onBrowserState?(notice(page: pageState(access: .sharer)))
        #expect(await settle { session.browserPage.model.isActive })
        #expect(!session.browser.model.isActive && !session.browserPage.model.canUse && session.browserPage.model.site == "example.com")

        var body: Data? = nil
        session.browserPage.setOnScreen(true)
        session.browserPage.frames.next(for: session.browserPage.model.pageKey) {
            body = $0?.body
            return true
        }
        viewModel.socketManager.onBrowserFrame?(Data([9, 8])) { _ in }
        #expect(body?.suffix(2) == Data([9, 8]))

        viewModel.socketManager.onBrowserState?(notice(noVncUrl: "https://b.example/vnc.html"))
        #expect(await settle { session.browser.model.isActive && !session.browserPage.model.isActive })

        viewModel.socketManager.onBrowserClosed?(BrowserClosedNotification(closedBy: nil, roomId: "room-a"))
        #expect(await settle { !session.browser.model.isActive && !viewModel.state.isBrowserActive })
    }

    @Test func otherPeoplesCursorsHaveTheNameAndColourOfTheirTile() async throws {
        let viewModel = call()
        viewModel.state.displayNames = ["person_maya": "Maya"]
        viewModel.socketManager.onBrowserState?(notice(page: pageState()))
        viewModel.socketManager.onBrowserCursorOwners?([
            SharedBrowserCursorOwner(key: 1, userId: "person_maya"),
            SharedBrowserCursorOwner(key: 2, userId: try #require(viewModel.state.userId.isEmpty ? nil : viewModel.state.userId))
        ])
        #expect(await settle { viewModel.makeBrowserPageInputs().pointers.count == 1 })
        let pointer = try #require(viewModel.makeBrowserPageInputs().pointers.first)
        #expect(pointer.key == 1 && pointer.name == "Maya")
        let tile = DesignTokens.avatarPalette[ConclaveAvatarIdentity.make(name: "Maya", id: "person_maya").paletteIndex]
        #expect(pointer.color == "rgb(\((tile >> 16) & 255), \((tile >> 8) & 255), \(tile & 255))")

        viewModel.state.displayNames = ["person_maya": "Maya Lopez"]
        #expect(viewModel.makeBrowserPageInputs().pointers.first?.name == "Maya Lopez")
        viewModel.socketManager.onBrowserState?(BrowserStateNotification(active: false, url: nil, noVncUrl: nil, controllerUserId: nil,
                                                                         provider: nil, roomId: nil))
        #expect(await settle { viewModel.state.browserCursorOwners.isEmpty })
    }

    @Test func aWebinarAttendeeSeesTheStreamedPageButNotAnOlderBrowser() async {
        let viewModel = call()
        viewModel.state.webinarRole = "attendee"
        viewModel.socketManager.onBrowserState?(notice(page: pageState()))
        #expect(await settle { viewModel.stage.kind == .browser })
        #expect(await settle { viewModel.activitySession.browserPage.model.isActive })
        #expect(!viewModel.activitySession.browserPage.model.canUse && !viewModel.activitySession.browserPage.model.isHost)
        viewModel.socketManager.onBrowserState?(notice(noVncUrl: "https://b.example/vnc.html"))
        #expect(await settle { viewModel.stage.kind == .attendeeWaiting })
    }
}
#endif
#endif
