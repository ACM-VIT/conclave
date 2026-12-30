#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct AIConsentReconnectTests {
    @MainActor
    private final class Rig {
        let harness = RejoinHarness()
        let snapshots: [String: Any]
        let photo: URL
        let room = "room-" + UUID().uuidString
        private(set) var starts = 0
        private(set) var uploadPermits = 0

        var viewModel: MeetingViewModel { harness.viewModel }
        var consent: AIConsentPresenter { viewModel.shell.aiConsent }
        var activities: ActivitiesPresenter { viewModel.activitySession.activities }
        var games: GameStagePresenter { viewModel.activitySession.games }
        var pictures: [ChatMessage] { viewModel.state.chatMessages.filter { $0.image != nil } }

        init(agreed: Bool = false) async throws {
            let store = AIConsentStore(defaults: harness.defaults)
            if agreed { store.accept(.gameQuestions, providers: ["OpenAI", "Cloudflare"]) }
            let url = try #require(Bundle.module.url(forResource: "LongShotFixtures", withExtension: "json"))
            let root = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
            snapshots = try #require(root["snapshots"] as? [String: Any])
            photo = FileManager.default.temporaryDirectory.appendingPathComponent("reconnect-" + UUID().uuidString + ".jpg")
            try Data([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 1]).write(to: photo)
            viewModel.socketManager.testAck = { [weak self] event, request in
                guard let self else { throw CancellationError() }
                let body = try #require(try JSONSerialization.jsonObject(with: request) as? [String: Any])
                let hasAgreed = (body["agreedCompanies"] as? [String])?.isEmpty == false
                let wire = try SafetyWire.load()
                if event == "game:start" {
                    self.starts += 1
                    var answer: [String: Any] = hasAgreed ? ["gameId": "long-shot"] : wire.gameQuestionsRefusal
                    answer["success"] = hasAgreed
                    return try JSONSerialization.data(withJSONObject: answer)
                }
                if !hasAgreed { return try JSONSerialization.data(withJSONObject: wire.chatImagesRefusal) }
                self.uploadPermits += 1
                return try JSONSerialization.data(withJSONObject: ["token": self.room, "uploadUrl": "http://127.0.0.1:9/chat-images",
                                                                   "maxBytes": 6_291_456])
            }
            try #require(await harness.join())
            viewModel.state.isAdmin = true
            viewModel.state.gameCatalog = [try JSONDecoder().decode(GameCatalogEntry.self,
                                                                    from: JSONSerialization.data(withJSONObject: try #require(root["catalog"])))]
            viewModel.activitySession.applyActivities(viewModel.makeActivitiesInputs())
        }

        deinit { try? FileManager.default.removeItem(at: photo) }

        func game(_ name: String) throws -> GameStateResponse {
            let snapshot = try #require(snapshots[name] as? [String: Any])
            let state = try JSONDecoder().decode(GamePublicState.self,
                                                 from: JSONSerialization.data(withJSONObject: try #require(snapshot["public"])))
            return GameStateResponse(active: true, publicState: state, view: nil, vote: nil)
        }

        func serverSends(_ name: String) throws {
            viewModel.socketManager.testGameState = try game(name)
            viewModel.state.gamePublicState = try game(name).publicState
        }

        func startWithTopic() {
            activities.beginSetup("long-shot")
            activities.setText("topic", text: "Deep sea animals")
            activities.startGame()
        }

        func answer(_ accepted: Bool) throws {
            let id = try #require(consent.prompt).id
            if accepted { consent.accept(id: id) } else { consent.cancel(id: id) }
        }

        func loseConnection() async -> Bool {
            viewModel.socketManager.onDisconnected?("transport close")
            return await settle { self.viewModel.state.connectionState == .reconnecting }
        }

        func comeBack() async throws {
            let catalog = viewModel.state.gameCatalog
            viewModel.socketManager.testGameCatalog = catalog
            try #require(await harness.rejoin())
            harness.markJoined()
            viewModel.state.isAdmin = true
            let refreshes = harness.calls.count("getGameState")
            viewModel.refreshGameState()
            try #require(await settle { self.harness.calls.count("getGameState") == refreshes + 1 })
            for _ in 0..<50 { await Task.yield() }
        }
    }

    @Test func theTopicQuestionClosesWithTheConnectionAndTheTopicCanBeStartedAgain() async throws {
        let rig = try await Rig()
        rig.startWithTopic()
        #expect(await settle { rig.consent.prompt?.kind == .gameQuestions })
        #expect(await rig.loseConnection())
        #expect(await settle { rig.consent.prompt == nil && rig.activities.setup?.phase == .idle })
        #expect(rig.activities.draftText("topic") == "Deep sea animals" && rig.consent.agreed(.gameQuestions).isEmpty)
        try await rig.comeBack()
        #expect(rig.activities.setup?.phase == .idle && rig.activities.snapshot.inlineError == .none)
        rig.activities.startGame()
        #expect(await settle { rig.consent.prompt?.kind == .gameQuestions } && rig.starts == 2)
        rig.viewModel.socketManager.testGameState = try rig.game("classic-lobby")
        try rig.answer(true)
        #expect(await settle { rig.activities.dismissSignal == 1 })
        #expect(rig.starts == 3 && rig.activities.setup?.phase == .idle)
        await rig.harness.finish()
    }

    @Test func aRematchQuestionClosesWithTheConnectionAndTheRematchCanBeAskedForAgain() async throws {
        let rig = try await Rig()
        try rig.serverSends("classic-results")
        rig.games.rematch()
        #expect(await settle { rig.consent.prompt?.kind == .gameQuestions } && rig.games.results.rematchPending)
        #expect(await rig.loseConnection())
        #expect(await settle { rig.consent.prompt == nil && !rig.games.results.rematchPending })
        try await rig.comeBack()
        #expect(rig.games.results.canRematch)
        rig.games.rematch()
        #expect(await settle { rig.consent.prompt?.kind == .gameQuestions } && rig.starts == 2)
        await rig.harness.finish()
    }

    @Test(arguments: [false, true]) func aStartThatWasOnTheWayEndsWithWhatTheServerSays(started: Bool) async throws {
        let rig = try await Rig(agreed: true)
        rig.harness.calls.hold("startGame")
        rig.startWithTopic()
        #expect(await settle { rig.harness.calls.isHolding("startGame") })
        #expect(await rig.loseConnection())
        #expect(rig.activities.setup?.phase == .starting, "nobody knows yet whether it started")
        if started { rig.viewModel.socketManager.testGameState = try rig.game("classic-lobby") }
        try await rig.comeBack()
        #expect(rig.activities.setup?.phase == (started ? .idle : .failed) && rig.activities.dismissSignal == (started ? 1 : 0))
        #expect(rig.activities.setup?.failureServerText == "" && rig.activities.snapshot.inlineError == .none)
        #expect(!rig.viewModel.state.isGameActionInFlight)

        if !started {
            rig.harness.calls.hold("startGame")
            rig.activities.startGame()
        }
        #expect(await settle { rig.harness.calls.heldCount("startGame") == (started ? 1 : 2) })
        rig.harness.calls.fail("startGame", with: URLError(.timedOut))
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.activities.setup?.phase == (started ? .idle : .starting), "the late answer is about the old request")
        #expect(rig.viewModel.state.isGameActionInFlight == !started)
        await rig.harness.finish()
    }

    @Test func anAcceptedStartWhoseGameIsGoneAfterTheReconnectCanBeRepeated() async throws {
        let rig = try await Rig(agreed: true)
        rig.harness.calls.hold("getGameState")
        rig.startWithTopic()
        #expect(await settle { rig.harness.calls.isHolding("getGameState") })
        #expect(await rig.loseConnection())
        try await rig.comeBack()
        #expect(rig.activities.setup?.phase == .failed)
        rig.activities.startGame()
        #expect(await settle { rig.starts == 2 })
        await rig.harness.finish()
    }

    @Test(arguments: [false, true]) func anEndThatWasOnTheWayDoesNotWaitForEver(ended: Bool) async throws {
        let rig = try await Rig()
        try rig.serverSends("classic-lobby")
        rig.harness.calls.hold("endGame")
        rig.games.requestEnd()
        #expect(await settle { rig.harness.calls.isHolding("endGame") } && rig.games.chrome.endPending)
        #expect(await rig.loseConnection())
        if ended { rig.viewModel.socketManager.testGameState = GameStateResponse(active: false, publicState: nil, view: nil, vote: nil) }
        try await rig.comeBack()
        #expect(!rig.games.chrome.endPending && rig.games.chrome.endFailed == !ended)
        rig.harness.calls.fail("endGame", with: URLError(.timedOut))
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.games.chrome.endFailed == !ended)
        await rig.harness.finish()
    }

    @Test func aTapThatCannotBeSentSaysSoAndDoesNotKeepWaiting() async throws {
        let rig = try await Rig()
        try rig.serverSends("classic-results")
        rig.viewModel.state.isGameActionInFlight = true
        rig.startWithTopic()
        #expect(rig.activities.setup?.phase == .failed && rig.starts == 0)
        rig.games.rematch()
        #expect(!rig.games.results.rematchPending)
        rig.games.requestEnd()
        #expect(!rig.games.chrome.endPending && rig.games.chrome.endFailed)
        await rig.harness.finish()
    }

    @Test(arguments: [false, true]) func aPictureAgreedToAfterAReconnectIsSentOrNotUploaded(isBack: Bool) async throws {
        try #require(ImageWire.isInstalled)
        let rig = try await Rig()
        var result: Bool? = nil
        Task { result = await rig.viewModel.sendChatImage(fileURL: rig.photo, caption: "Our whiteboard") }
        #expect(await settle { rig.consent.prompt?.kind == .chatImages })
        #expect(await rig.loseConnection())
        if isBack { try await rig.comeBack() }
        try rig.answer(true)
        #expect(await settle { result != nil })
        #expect(result == isBack && rig.uploadPermits == (isBack ? 1 : 0))
        #expect(ImageWire.uploads(from: rig.room).count == (isBack ? 1 : 0) && rig.pictures.map(\.content) == (isBack ? ["Our whiteboard"] : []))
        #expect(isBack || rig.viewModel.state.systemMessages.last?.displayText == "Image upload failed. Check your connection.")
        #expect(!rig.viewModel.state.isChatImageUploading)
        await rig.harness.finish()
    }

    @Test func aPhotoWhoseUploadOutlivesTheConnectionCanBeTriedAgain() async throws {
        try #require(ImageWire.isInstalled)
        let rig = try await Rig()
        let chat = rig.viewModel.chat
        chat.attachPhoto(fileURL: rig.photo.absoluteString, mimeType: "image/jpeg", fileName: "photo.jpg")
        #expect(await settle { chat.composer.attachment.isReady })
        #expect(chat.send(text: "Our whiteboard") == .asked)
        ImageWire.hold(token: rig.room)
        try rig.answer(true)
        #expect(await settle { ImageWire.isHolding(token: rig.room) })
        #expect(await rig.loseConnection())
        try await rig.comeBack()
        ImageWire.release(token: rig.room)
        #expect(await settle { chat.composer.attachment.phase == .failed })
        #expect(chat.composer.attachment.failure == .notConnected && rig.pictures.isEmpty)
        chat.retryAttachment()
        #expect(await settle { chat.composer.attachment.isReady })
        #expect(chat.send(text: "Our whiteboard") == .dispatched && rig.consent.prompt == nil)
        #expect(await settle { rig.pictures.map(\.content) == ["Our whiteboard"] })
        await rig.harness.finish()
    }

    @Test func aQuestionToTheAssistantThatTheReconnectInterruptedCanBeTriedAgain() async throws {
        let rig = try await Rig()
        let room = RoomAIState(assistantModel: "claude-opus-5-5", features: nil)
        rig.viewModel.socketManager.testRoomAI = { room }
        rig.consent.applyRoom(room)
        AIConsentStore(defaults: rig.harness.defaults).accept(.assistant, providers: ["Anthropic"])
        var permit: CheckedContinuation<ConclaveAuthorizeResponse, Error>? = nil
        rig.viewModel.socketManager.testConclaveAuthorization = { try await withCheckedThrowingContinuation { permit = $0 } }
        rig.viewModel.chat.openPanel()
        #expect(rig.viewModel.chat.send(text: "@Conclave what did we agree on?") == .dispatched)
        #expect(await settle { permit != nil })
        #expect(await rig.loseConnection())
        try await rig.comeBack()
        permit?.resume(returning: ConclaveAuthorizeResponse(token: "relay", error: nil))
        #expect(await settle { rig.viewModel.state.chatMessages.last?.content == NativeConclaveAssistantService.genericFailureMessage })
        let row = try #require(rig.viewModel.chat.currentTimeline.rowIds.last)
        #expect(rig.viewModel.chat.rows.entry(for: row).assistant?.canRetry == true)
        await rig.harness.finish()
    }
}
#endif
