#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
final class LinkRig {
    private(set) var links: [SfuLink] = []
    var answers: [String: Result<Void, SfuConnectionError>] = [:]
    let memory: SfuRouteMemory

    init(directHeadStartMilliseconds: Int = 250) {
        memory = SfuRouteMemory(directHeadStartMilliseconds: directHeadStartMilliseconds)
    }

    static func name(_ route: SfuRoute) -> String {
        route.isDirect ? "direct" : (route.isWebSocketOnly ? "usual" : "polling")
    }

    var started: [String] { links.map { Self.name($0.route) } }

    func link(_ name: String) -> SfuLink? {
        links.first { Self.name($0.route) == name }
    }

    func opening(directURL: String? = nil, isEarly: Bool = false) -> SfuOpening {
        SfuOpening(url: "https://usual.test", directURL: directURL, memory: memory, makeLink: { route in
            let link = try SfuLink(route: route, token: "token", isEarly: isEarly)
            link.testOpen = { [weak self] in
                while !link.isClosed {
                    if let answer = self?.answers[Self.name(route)] { return try answer.get() }
                    try? await Task.sleep(nanoseconds: 1_000_000)
                }
            }
            self.links.append(link)
            return link
        })
    }
}

@MainActor
final class EarlyRig {
    let links = LinkRig()
    var nowMillis = 1_000.0
    var asked: [String] = []
    var isAnswering = true
    var lifetimeMillis = 60_000.0
    lazy var store = EarlyConnections(
        askToJoin: { [weak self] join in
            self?.asked.append(join.roomId)
            while self?.isAnswering == false { try? await Task.sleep(nanoseconds: 1_000_000) }
            return SfuJoinInfo(token: "early-token", sfuUrl: "https://usual.test", iceServers: nil)
        },
        makeOpening: { [links] _ in links.opening(isEarly: true) },
        lifetimeMillis: lifetimeMillis,
        nowMillis: { [weak self] in self?.nowMillis ?? 0 }
    )

    nonisolated static func join(_ roomId: String = "abc", name: String = "Ana", userId: String? = nil, isHost: Bool = false) -> IntendedJoin {
        IntendedJoin(roomId: roomId, sessionId: "session", user: SfuJoinUser(id: userId, email: nil, name: name), isHost: isHost,
                     joinMode: .meeting, clientId: "client", allowRoomCreation: isHost, meetingInviteCode: nil, webinarInviteCode: nil)
    }

    func ready(_ join: IntendedJoin = EarlyRig.join()) async -> Bool {
        links.answers["usual"] = .success(())
        store.getReady(join)
        return await settle { self.isReady }
    }

    var isReady: Bool {
        links.links.last?.isOpen == true && links.links.last?.onEnded != nil
    }
}

@MainActor
@Suite(.serialized)
struct SfuOpeningTests {
    @Test func theDirectAddressWinsAndTheUsualOneIsNeverOpened() async throws {
        let rig = LinkRig()
        rig.answers["direct"] = .success(())
        let link = try await rig.opening(directURL: "https://direct.test").open()
        #expect(link.route.isDirect)
        #expect(rig.started == ["direct"])
    }

    @Test func theUsualAddressStartsAtOnceWhenTheDirectOneFails() async throws {
        let rig = LinkRig(directHeadStartMilliseconds: 600_000)
        rig.answers["direct"] = .failure(SfuConnectionError(message: "blocked", isRefusal: false))
        rig.answers["usual"] = .success(())
        let link = try await rig.opening(directURL: "https://direct.test").open()
        #expect(!link.route.isDirect)
        #expect(rig.started == ["direct", "usual"])
    }

    @Test func aSilentDirectAddressLosesToTheUsualOneAndIsNotTriedAgainUntilTheNetworkChanges() async throws {
        let rig = LinkRig()
        rig.answers["usual"] = .success(())
        let link = try await rig.opening(directURL: "https://direct.test").open()
        #expect(!link.route.isDirect)
        #expect(link.isOpen)
        #expect(rig.link("direct")?.isClosed == true)

        #expect(rig.memory.routes(url: "https://usual.test", directURL: "https://direct.test").allSatisfy { !$0.isDirect })
        rig.memory.networkChanged()
        #expect(rig.memory.routes(url: "https://usual.test", directURL: "https://direct.test").first?.isDirect == true)
    }

    @Test func aNetworkWithoutWebSocketsFallsBackToPolling() async throws {
        let rig = LinkRig()
        rig.answers["usual"] = .failure(SfuConnectionError(message: "blocked", isRefusal: false))
        rig.answers["polling"] = .success(())
        let link = try await rig.opening().open()
        #expect(!link.route.isWebSocketOnly)
        #expect(rig.started == ["usual", "polling"])
    }

    @Test func aRefusalByTheServerIsTheAnswer() async {
        let rig = LinkRig()
        rig.answers["usual"] = .failure(SfuConnectionError(message: "Not allowed", isRefusal: true))
        await #expect(throws: SfuConnectionError.self) { try await rig.opening().open() }
        #expect(rig.started == ["usual"])
    }

    @Test func aCancelledOpeningClosesWhatItStarted() async {
        let rig = LinkRig()
        let opening = rig.opening()
        let result = Task { try await opening.open() }
        #expect(await settle { rig.started == ["usual"] })
        opening.cancel()
        await #expect(throws: SfuConnectionError.self) { try await result.value }
        #expect(rig.link("usual")?.isClosed == true)
    }

    @Test func anOpeningCancelledBeforeItsFirstRouteBeginsStartsNoSocket() async {
        let rig = LinkRig()
        let opening = rig.opening()
        let result = Task { try await opening.open() }
        let cancelled = Task { opening.cancel() }
        await #expect(throws: SfuConnectionError.self) { try await result.value }
        await cancelled.value
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.started.isEmpty)
    }
}

@MainActor
@Suite(.serialized)
struct EarlyConnectionsTests {
    enum Ending: CaseIterable {
        case used, droppedByTheJoin, droppedByTheStore, serverGone, lifetime
    }

    @Test(arguments: Ending.allCases)
    func whatHasEndedIsLetGo(_ ending: Ending) async {
        let rig = EarlyRig()
        if ending == .lifetime { rig.lifetimeMillis = 200 }
        #expect(await rig.ready())
        weak var opening = rig.store.held
        #expect(opening != nil)
        switch ending {
        case .used: #expect(await rig.store.claim(EarlyRig.join())?.take(withinMillis: 4_000) != nil)
        case .droppedByTheJoin: rig.store.claim(EarlyRig.join())?.drop()
        case .droppedByTheStore: rig.store.drop()
        case .serverGone: rig.links.links.first?.close()
        case .lifetime: break
        }
        #expect(await settle { opening == nil })
        #expect(rig.store.held == nil)
    }

    @Test func aPressUsesTheTokenAndTheSocketThatAreReady() async {
        let rig = EarlyRig()
        #expect(await rig.ready())
        let early = await rig.store.claim(EarlyRig.join())?.take(withinMillis: 4_000)
        #expect(early?.joinInfo.token == "early-token")
        #expect(early?.link?.isOpen == true)
        #expect(early?.link?.isEarly == true)
        rig.store.drop()
        #expect(early?.link?.isOpen == true)
    }

    @Test func gettingReadyTwiceForTheSameJoinAsksOnce() async {
        let rig = EarlyRig()
        #expect(await rig.ready())
        rig.store.getReady(EarlyRig.join())
        for _ in 0..<20 { await Task.yield() }
        #expect(rig.asked == ["abc"])
    }

    @Test(arguments: [
        EarlyRig.join("other"),
        EarlyRig.join(name: "Sam"),
        EarlyRig.join(userId: "account-2"),
        EarlyRig.join(isHost: true)
    ])
    func aPressForAnythingElseDropsIt(_ join: IntendedJoin) async {
        let rig = EarlyRig()
        #expect(await rig.ready())
        #expect(rig.store.claim(join) == nil)
        #expect(rig.links.links.first?.isClosed == true)
        #expect(rig.store.claim(EarlyRig.join()) == nil)
    }

    @Test func itIsClosedAfterItsLifetimeAndNeverUsedLate() async {
        let short = EarlyRig()
        short.lifetimeMillis = 30
        short.links.answers["usual"] = .success(())
        short.store.getReady(EarlyRig.join())
        #expect(await settle { short.links.links.first?.isClosed == true })

        let asleep = EarlyRig()
        #expect(await asleep.ready())
        asleep.nowMillis += 60_000
        #expect(asleep.store.claim(EarlyRig.join()) == nil)
        #expect(asleep.links.links.first?.isClosed == true)
    }

    @Test func aServerThatGoesAwayBeforeThePressLeavesNothingToUse() async {
        let rig = EarlyRig()
        #expect(await rig.ready())
        rig.links.links.first?.close()
        #expect(rig.store.claim(EarlyRig.join()) == nil)
    }

    @Test func aRefusedEarlySocketKeepsTheToken() async {
        let rig = EarlyRig()
        rig.links.answers["usual"] = .failure(SfuConnectionError(message: EarlyConnections.refusal, isRefusal: true))
        rig.store.getReady(EarlyRig.join())
        let early = await rig.store.claim(EarlyRig.join())?.take(withinMillis: 4_000)
        #expect(early?.joinInfo.token == "early-token")
        #expect(early?.link == nil)
    }

    @Test func aPressWaitsForWhatIsAlmostReadyButNotForLong() async {
        let rig = EarlyRig()
        rig.isAnswering = false
        rig.store.getReady(EarlyRig.join())
        let claimed = rig.store.claim(EarlyRig.join())
        #expect(await claimed?.take(withinMillis: 30) == nil)

        rig.store.getReady(EarlyRig.join())
        let second = rig.store.claim(EarlyRig.join())
        rig.links.answers["usual"] = .success(())
        rig.isAnswering = true
        #expect(await second?.take(withinMillis: 4_000)?.link?.isOpen == true)
        #expect(rig.links.links.count == 1)
    }

    @Test func aPhoneThatKeepsChangingItsMindIsHeldBack() async {
        let rig = EarlyRig()
        for index in 0..<10 { rig.store.getReady(EarlyRig.join("room-\(index)")) }
        #expect(await settle { rig.asked.count == EarlyConnections.openingsAtOnce })
        rig.nowMillis += EarlyConnections.openingRefillMillis
        rig.store.getReady(EarlyRig.join("room-a"))
        rig.store.getReady(EarlyRig.join("room-b"))
        #expect(await settle { rig.asked.last == "room-a" })
        #expect(rig.asked.count == EarlyConnections.openingsAtOnce + 1)
    }
}

@MainActor
@Suite(.serialized)
struct ReadyBeforeThePressTests {
    private final class Asked {
        var requests: [LobbyJoinRequest?] = []
        var last: LobbyJoinRequest? { requests.last ?? nil }
    }

    private func presenter(_ inputs: PremeetingInputs) -> (PremeetingPresenter, Asked) {
        let presenter = PremeetingPresenter()
        let asked = Asked()
        let hooks = LobbyCoreHooks()
        hooks.getReady = { asked.requests.append($0) }
        hooks.resolvedClientId = { "conclave" }
        presenter.nameSettleMillis = 20
        presenter.apply(inputs)
        presenter.lobbyHooks = hooks
        presenter.refreshReadiness()
        return (presenter, asked)
    }

    @Test func homePreparesTheMeetingThatNewMeetingOpens() {
        let (presenter, asked) = presenter(PremeetingInputs.make(accountName: "Ana"))
        let prepared = asked.last
        #expect(prepared?.isHost == true)
        #expect(prepared?.displayName == "Ana")
        presenter.newMeeting()
        #expect(presenter.path.last?.roomId == prepared?.roomId)
        #expect(asked.last?.roomId == prepared?.roomId)
        presenter.setPath([])
        #expect(asked.last?.roomId != prepared?.roomId)
    }

    @Test func nobodyIsPreparedForUntilTheirNameIsKnown() async {
        let (presenter, asked) = presenter(PremeetingInputs.make())
        #expect(asked.requests.isEmpty)
        presenter.handleIncomingURL("https://conclave.acmvit.in/rose-sora-luffy")
        #expect(asked.last == nil)
        presenter.setGuestName("A")
        presenter.setGuestName("Ana")
        #expect(asked.last == nil)
        #expect(await settle { asked.last?.displayName == "Ana" })
        #expect(asked.requests.compactMap { $0?.displayName } == ["Ana"])
        presenter.setGuestName("Anab")
        #expect(asked.last == nil)
        presenter.screenTouched()
        #expect(asked.last?.displayName == "Anab")
        presenter.setPath([])
    }

    @Test func leavingTheAppDropsItAndComingBackPreparesAgain() {
        let (presenter, asked) = presenter(PremeetingInputs.make(accountName: "Ana"))
        presenter.apply(PremeetingInputs.make(accountName: "Ana", isAppActive: false))
        #expect(asked.requests.count == 2 && asked.last == nil)
        presenter.apply(PremeetingInputs.make(accountName: "Ana"))
        #expect(asked.last?.displayName == "Ana")
        presenter.apply(PremeetingInputs.make(accountName: "Ana", isNetworkOffline: true))
        #expect(asked.last == nil)
    }

    @Test func aStillScreenAsksOnceAndATouchAsksAgain() {
        let (presenter, asked) = presenter(PremeetingInputs.make(accountName: "Ana"))
        presenter.apply(PremeetingInputs.make(accountName: "Ana", micIntentOn: true))
        #expect(asked.requests.count == 1)
        presenter.screenTouched()
        #expect(asked.requests.count == 2)
        #expect(asked.requests[0]?.roomId == asked.requests[1]?.roomId)
    }

    @Test func theFreshCodeIsCheckedBeforeThePress() async {
        let presenter = PremeetingPresenter()
        presenter.apply(PremeetingInputs.make(accountName: "Ana"))
        let hooks = LobbyCoreHooks()
        var checked: [String] = []
        var joined: [String] = []
        hooks.fetchPresence = { room, _ in
            checked.append(room)
            return checked.count == 1 ? 2 : 0
        }
        hooks.join = { joined.append($0.roomId) }
        presenter.lobbyHooks = hooks
        var codes = ["taken-code", "free-code"]
        presenter.generateRoomCode = { codes.isEmpty ? "extra" : codes.removeFirst() }
        presenter.newMeeting()
        #expect(await settle { presenter.lobbyLink?.roomLabel == "free-code" && presenter.liveTaskCount == 0 })
        #expect(joined.isEmpty)
        presenter.startOrJoin()
        #expect(joined == ["free-code"])
        #expect(checked == ["taken-code", "free-code"])
        presenter.setPath([])
    }
}

@MainActor
@Suite(.serialized)
struct EarlyJoinTests {
    @MainActor
    private final class Rig {
        let call = RejoinHarness()
        let early = EarlyRig()
        var normalAsks = 0
        var joins: [(isEarly: Bool, seconds: Int)] = []
        var refusals: [String] = []
        var viewModel: MeetingViewModel { call.viewModel }

        @MainActor init() {
            call.media.isConfigured = false
            viewModel.earlyConnections = early.store
            early.links.answers["usual"] = .success(())
            let links = early.links
            viewModel.askToJoin = { [weak self] _ in
                self?.normalAsks += 1
                return SfuJoinInfo(token: "token", sfuUrl: "https://usual.test", iceServers: nil)
            }
            viewModel.makeOpening = { _ in links.opening() }
            viewModel.socketManager.testJoinRoom = { [weak self] link, seconds in
                self?.joins.append((link?.isEarly == true, seconds))
                if let self, !self.refusals.isEmpty { throw SfuConnectionError(message: self.refusals.removeFirst(), isRefusal: false) }
                return JoinRoomResponse(rtpCapabilities: RtpCapabilities(codecs: nil, headerExtensions: nil),
                                        existingProducers: [], status: "joined", roomId: "room-a")
            }
        }

        @MainActor func getReady() async -> Bool {
            viewModel.getReadyToJoin(roomId: "room-a", user: nil, isHost: false, joinMode: .meeting,
                                     clientId: "test-client", allowRoomCreation: false)
            return await settle { self.early.isReady }
        }

        @MainActor func getReadyWithoutASocket() async -> Bool {
            early.links.answers["usual"] = .failure(SfuConnectionError(message: EarlyConnections.refusal, isRefusal: true))
            viewModel.getReadyToJoin(roomId: "room-a", user: nil, isHost: false, joinMode: .meeting,
                                     clientId: "test-client", allowRoomCreation: false)
            return await settle { self.early.links.links.first?.isClosed == true }
        }

        @MainActor func press() {
            viewModel.joinRoom(roomId: "room-a", displayName: "Ana", clientId: "test-client")
        }

        @MainActor func joined() async -> Bool {
            await settle { self.viewModel.state.connectionState == .joined }
        }
    }

    @Test func aReadyPressSendsOnlyTheJoin() async {
        let rig = Rig()
        #expect(await rig.getReady())
        rig.press()
        #expect(await rig.joined())
        #expect(rig.normalAsks == 0)
        #expect(rig.joins.map(\.isEarly) == [true])
        #expect(rig.joins.first?.seconds == EarlyConnections.answerSeconds)
        #expect(rig.early.links.links.count == 1)
        await rig.call.finish()
    }

    @Test func aPressWithNothingReadyAsksTheNormalWay() async {
        let rig = Rig()
        rig.press()
        #expect(await rig.joined())
        #expect(rig.normalAsks == 1)
        #expect(rig.joins.map(\.isEarly) == [false])
        await rig.call.finish()
    }

    @Test func anEarlyJoinThatFailsIsTriedOnceTheNormalWay() async {
        let rig = Rig()
        rig.refusals = ["Timed out waiting for the SFU"]
        #expect(await rig.getReady())
        rig.press()
        #expect(await rig.joined())
        #expect(rig.normalAsks == 1)
        #expect(rig.joins.map(\.isEarly) == [true, false])
        await rig.call.finish()

        let twice = Rig()
        twice.refusals = ["Timed out waiting for the SFU", "Timed out waiting for the SFU"]
        #expect(await twice.getReady())
        twice.press()
        #expect(await settle { twice.joins.count == 2 && twice.call.joinAttemptCount == 1 })
        twice.call.releaseJoinAttempts()
        #expect(await settle { twice.viewModel.state.connectionState == .error })
        #expect(twice.joins.count == 2)
        await twice.call.finish()
    }

    @Test func anEarlyAnswerWithoutItsSocketGetsTheSameShortWait() async {
        let rig = Rig()
        #expect(await rig.getReadyWithoutASocket())
        rig.early.links.answers["usual"] = .success(())
        rig.refusals = ["Timed out waiting for the SFU"]
        rig.press()
        #expect(await rig.joined())
        #expect(rig.normalAsks == 1)
        #expect(rig.joins.map(\.seconds) == [EarlyConnections.answerSeconds, 30])
        await rig.call.finish()
    }

    @Test func anEarlyAnswerThatNamesASilentServerIsGivenUpInFourSeconds() async {
        let rig = Rig()
        #expect(await rig.getReadyWithoutASocket())
        let links = rig.early.links
        links.answers["usual"] = nil
        let ask = rig.viewModel.askToJoin
        rig.viewModel.askToJoin = { join in
            links.answers["usual"] = .success(())
            return try await ask(join)
        }
        let pressedAt = ContinuousClock.now
        rig.press()
        #expect(await settle(floor: .seconds(12)) { rig.viewModel.state.connectionState == .joined })
        #expect(pressedAt.duration(to: ContinuousClock.now) >= .seconds(EarlyConnections.answerSeconds))
        #expect(rig.normalAsks == 1)
        #expect(rig.joins.map(\.seconds) == [30])
        await rig.call.finish()
    }

    @Test func aRequestForACodeIsNotRepeated() async {
        let rig = Rig()
        rig.refusals = ["Meeting invite code required"]
        #expect(await rig.getReady())
        rig.press()
        #expect(await settle { rig.viewModel.state.joinFormErrorMessage != nil })
        #expect(rig.joins.count == 1)
        #expect(rig.normalAsks == 0)
        await rig.call.finish()
    }

    @Test func anEarlySocketThatClosesDuringTheJoinDoesNotStartAReconnect() async {
        let rig = Rig()
        let calls = rig.call.calls
        calls.hold("joinRoom")
        let answer = rig.viewModel.socketManager.testJoinRoom
        rig.viewModel.socketManager.testJoinRoom = { link, seconds in
            if link?.isEarly == true { try await calls.pass("joinRoom", generation: 0) }
            return try await answer!(link, seconds)
        }
        #expect(await rig.getReady())
        rig.press()
        #expect(await settle { calls.isHolding("joinRoom") })
        rig.viewModel.socketManager.onDisconnected?("transport close")
        rig.viewModel.socketManager.onReconnectFailed?()
        for _ in 0..<50 { await Task.yield() }
        #expect(!rig.viewModel.state.isRecoveringConnection)
        calls.fail("joinRoom", with: SfuConnectionError.timedOut)
        #expect(await rig.joined())
        #expect(rig.normalAsks == 1)
        #expect(rig.joins.map(\.isEarly) == [false])
        await rig.call.finish()
    }
}
#endif
