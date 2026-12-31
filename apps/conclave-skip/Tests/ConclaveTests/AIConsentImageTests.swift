#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

final class ImageWire: URLProtocol {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var refusals: [String: Data] = [:]
    nonisolated(unsafe) private static var tokens: [String] = []
    nonisolated(unsafe) private static var held: [String: ImageWire?] = [:]
    static let isInstalled = URLProtocol.registerClass(ImageWire.self)

    static func refuse(token: String, with body: Data) { lock.withLock { refusals[token] = body } }
    static func hold(token: String) { lock.withLock { held[token] = .some(nil) } }
    static func isHolding(token: String) -> Bool { lock.withLock { (held[token] ?? nil) != nil } }
    static func release(token: String) { lock.withLock { (held.removeValue(forKey: token) ?? nil) }?.startLoading() }
    static func uploads(from room: String) -> [String] { lock.withLock { tokens.filter { $0.hasPrefix(room) } } }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.path == "/chat-images" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let token = (request.value(forHTTPHeaderField: "Authorization") ?? "").replacingOccurrences(of: "Bearer ", with: "")
        let isHeld = ImageWire.lock.withLock {
            guard ImageWire.held.keys.contains(token) else { return false }
            ImageWire.held[token] = .some(self)
            return true
        }
        if isHeld { return }
        let refusal = ImageWire.lock.withLock {
            ImageWire.tokens.append(token)
            return ImageWire.refusals[token]
        }
        let stored = #"{"image":{"id":"a1","url":"http://127.0.0.1:9/chat-images/a1","fileName":"photo.jpg","mimeType":"image/jpeg","size":14}}"#
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: refusal == nil ? 201 : 403, httpVersion: nil,
                                             headerFields: ["Content-Type": "application/json"]) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: refusal ?? Data(stored.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor
struct AIConsentImageTests {
    @MainActor
    private final class Rig {
        let viewModel: MeetingViewModel
        let room = "room-" + UUID().uuidString
        let photo: URL
        private(set) var authorizations: [[String]] = []
        var refusesWithoutConsent = true

        var consent: AIConsentPresenter { viewModel.shell.aiConsent }
        var chat: ChatPresenter { viewModel.chat }
        var attachment: ChatAttachmentState { chat.composer.attachment }
        var sent: [ChatMessage] { viewModel.state.chatMessages.filter { $0.image != nil } }

        init(agreed: Bool = false) throws {
            try #require(ImageWire.isInstalled)
            let defaults = IsolatedDefaults.make()
            if agreed { AIConsentStore(defaults: defaults).accept(.chatImages, providers: ["OpenAI"]) }
            photo = FileManager.default.temporaryDirectory.appendingPathComponent("consent-" + UUID().uuidString + ".jpg")
            try Data([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 1]).write(to: photo)
            viewModel = isolatedViewModel(defaults: defaults)
            viewModel.state = MeetingState(userId: "me", sessionId: "s")
            viewModel.state.displayName = "Me"
            viewModel.state.roomId = "room-a"
            viewModel.state.connectionState = .joined
            viewModel.socketManager.testAck = { [weak self] event, request in
                guard let self, event == "chat:imageUploadAuthorize" else { throw CancellationError() }
                let body = try #require(try JSONSerialization.jsonObject(with: request) as? [String: Any])
                let agreed = try #require(body["agreedCompanies"] as? [String])
                self.authorizations.append(agreed)
                if self.refusesWithoutConsent && !agreed.contains("openai") {
                    return try JSONSerialization.data(withJSONObject: try SafetyWire.load().chatImagesRefusal)
                }
                return try JSONSerialization.data(withJSONObject: ["token": self.token(self.authorizations.count),
                                                                   "uploadUrl": "http://127.0.0.1:9/chat-images", "maxBytes": 6_291_456])
            }
        }

        deinit { try? FileManager.default.removeItem(at: photo) }

        func token(_ number: Int) -> String { room + "-" + String(number) }

        func pick() async throws {
            chat.attachPhoto(fileURL: photo.absoluteString, mimeType: "image/jpeg", fileName: "photo.jpg")
            try #require(await settle { self.attachment.isReady })
        }

        func answer(_ accepted: Bool) throws {
            let id = try #require(consent.prompt).id
            if accepted { consent.accept(id: id) } else { consent.cancel(id: id) }
        }

        func show(_ people: [String: String]) {
            viewModel.state.participants = people.reduce(into: [:]) { all, person in
                all[person.key] = Participant(id: person.key, displayName: person.value)
            }
            viewModel.state.displayNames = people
        }

        func agreeToUpload(_ caption: String) async throws -> String {
            try await pick()
            let key = chat.composer.draftKey
            chat.drafts.setText(caption, for: key)
            try #require(chat.send(text: caption) == .asked)
            try answer(true)
            try #require(attachment.isUploading)
            return key
        }
    }

    enum Later: CaseIterable { case privateChip, privateReply, voiceMode }

    @Test func thePhotoGoesOutWithItsCaptionAfterOneYes() async throws {
        let rig = try Rig()
        try await rig.pick()
        #expect(rig.consent.prompt == nil, "picking a photo asks nothing")
        #expect(rig.chat.send(text: "Our whiteboard") == .asked)
        #expect(rig.consent.prompt?.kind == .chatImages && rig.consent.prompt?.providers == ["OpenAI"])
        #expect(ImageWire.uploads(from: rig.room).isEmpty)
        try rig.answer(true)
        #expect(await settle { rig.sent.count == 1 })
        #expect(rig.sent[0].content == "Our whiteboard" && rig.sent[0].image?.id == "a1" && rig.attachment.phase == .none)
        #expect(rig.authorizations == [[], ["openai"]] && ImageWire.uploads(from: rig.room) == [rig.token(2)])

        try await rig.pick()
        #expect(rig.chat.send(text: "") == .dispatched)
        #expect(await settle { rig.sent.count == 2 })
        #expect(rig.consent.prompt == nil && rig.authorizations.count == 3)
    }

    @Test func cancelKeepsThePhotoAndSendsNothing() async throws {
        let rig = try Rig()
        try await rig.pick()
        #expect(rig.chat.send(text: "Our whiteboard") == .asked)
        try rig.answer(false)
        #expect(rig.attachment.isReady && rig.attachment.thumbnailKey == rig.photo.absoluteString)
        #expect(rig.sent.isEmpty && ImageWire.uploads(from: rig.room).isEmpty && rig.chat.composer.inlineNotice == .none)
        #expect(rig.chat.send(text: "Our whiteboard") == .asked && rig.consent.prompt?.kind == .chatImages)
    }

    @Test(arguments: [false, true]) func whatChangesDuringTheUploadStaysInTheBox(changed: Bool) async throws {
        let rig = try Rig()
        rig.viewModel.state.chatMessages.append(ChatMessage(id: "m1", userId: "bob", displayName: "Bob", content: "Hello"))
        rig.chat.openPanel()
        try await rig.pick()
        let key = rig.chat.composer.draftKey
        rig.chat.drafts.setText("Our whiteboard", for: key)
        #expect(rig.chat.send(text: "Our whiteboard") == .asked)
        try rig.answer(true)
        #expect(rig.attachment.isUploading)
        if changed {
            rig.chat.drafts.setText("Something else", for: key)
            rig.chat.beginReply(rowId: "m1")
            #expect(rig.chat.composer.reply != nil)
        }
        #expect(await settle { rig.sent.count == 1 })
        #expect(rig.sent[0].content == "Our whiteboard" && rig.sent[0].replyTo == nil)
        #expect(rig.chat.sentAgreedPhoto == ChatSentPhoto(number: 1, draftKey: key, caption: "Our whiteboard"))
        #expect(rig.chat.drafts.text(for: key) == (changed ? "Something else" : "") && (rig.chat.composer.reply != nil) == changed)
    }

    @Test(arguments: Later.allCases) func theAgreedPhotoGoesToTheRoomWhateverTheBoxIsForByThen(later: Later) async throws {
        let rig = try Rig()
        rig.show(["avery": "Avery"])
        rig.viewModel.state.chatMessages = [
            ChatMessage(id: "m1", userId: "bob", displayName: "Bob", content: "Hello"),
            ChatMessage(id: "m2", userId: "avery", displayName: "Avery", content: "Psst", isDirect: true, dmTargetUserId: "me")]
        rig.chat.openPanel()
        rig.chat.beginReply(rowId: "m1")
        let key = try await rig.agreeToUpload("Our whiteboard")
        switch later {
        case .privateChip: rig.chat.setPrivateTo(userId: "avery")
        case .privateReply: rig.chat.beginReply(rowId: "m2")
        case .voiceMode: rig.chat.setVoiceMode(true)
        }
        let laterKey = rig.chat.composer.draftKey
        if laterKey != key { rig.chat.drafts.setText("Our whiteboard", for: laterKey) }
        #expect(await settle { rig.sent.count == 1 })
        #expect(rig.sent.first?.content == "Our whiteboard" && rig.sent.first?.isDirect == false && rig.sent.first?.replyTo?.id == "m1")
        #expect(await settle { rig.viewModel.socketManager.testSentChats == ["Our whiteboard"] })
        let box = rig.chat.composer
        #expect(box.inlineNotice == .none && box.attachment.phase == .none && box.isVoiceMode == (later == .voiceMode))
        #expect(box.privateTo?.userId == (later == .voiceMode ? nil : "avery"))
        #expect((box.reply != nil) == (later == .privateReply))
        #expect(rig.chat.drafts.text(for: laterKey) == (laterKey == key ? "" : "Our whiteboard"))
        #expect(laterKey == key || rig.chat.drafts.text(for: key).isEmpty)
    }

    @Test func aPhotoForOnePersonGoesToThatPersonOnly() async throws {
        let rig = try Rig()
        rig.show(["avery-1": "Avery"])
        rig.viewModel.socketManager.testSendChatResponse = ChatMessage(
            userId: "me", displayName: "Me", content: "look",
            image: ChatImageAttachment(id: "a1", url: "http://127.0.0.1:9/chat-images/a1", fileName: "photo.jpg", mimeType: "image/jpeg", size: 14),
            isDirect: true, dmTargetUserId: "avery-1")
        _ = try await rig.agreeToUpload("@avery look")
        rig.show(["avery-1": "Avery Lee", "avery-2": "Avery"])
        #expect(await settle { rig.sent.count == 1 })
        #expect(rig.sent.first?.dmTargetUserId == "avery-1" && rig.sent.first?.content == "look")
        #expect(await settle { rig.viewModel.socketManager.testSentChats == ["/dm avery-1 look"] })

        let left = try Rig()
        left.show(["avery-1": "Avery"])
        let key = try await left.agreeToUpload("@avery look")
        left.show(["avery-2": "Avery"])
        #expect(await settle { left.attachment.isReady })
        #expect(left.sent.isEmpty && left.viewModel.socketManager.testSentChats.isEmpty)
        #expect(left.chat.composer.inlineNotice == .privateTargetLeft && left.chat.drafts.text(for: key) == "@avery look")
    }

    @Test(arguments: [("@quinn look", ChatFailure.privateTargetMissing), ("@avery look", .privateTargetAmbiguous)])
    func aPhotoForNobodyItCanNameIsNotAskedAbout(caption: String, notice: ChatFailure) async throws {
        let rig = try Rig()
        rig.show(["avery-1": "Avery", "avery-2": "Avery"])
        try await rig.pick()
        #expect(rig.chat.send(text: caption) == .blocked)
        #expect(rig.consent.prompt == nil && rig.chat.composer.inlineNotice == notice && rig.attachment.isReady)
    }

    @Test func aPhotoThatCannotGoOutYetStaysReadyWithItsCaption() async throws {
        let rig = try Rig()
        let key = try await rig.agreeToUpload("Our whiteboard")
        rig.viewModel.state.isChatLocked = true
        #expect(await settle { rig.attachment.isReady })
        #expect(rig.sent.isEmpty && rig.chat.drafts.text(for: key) == "Our whiteboard")
        rig.viewModel.state.isChatLocked = false
        #expect(rig.sent.isEmpty, "it does not go out by itself later")
        #expect(rig.chat.send(text: "Our whiteboard") == .dispatched && rig.consent.prompt == nil)
        #expect(await settle { rig.sent.count == 1 })
    }

    @Test func aCheckThatIsSwitchedOnDuringTheUploadAsksToo() async throws {
        let rig = try Rig()
        rig.refusesWithoutConsent = false
        ImageWire.refuse(token: rig.token(1), with: try JSONSerialization.data(withJSONObject: try SafetyWire.load().chatImagesRefusal))
        try await rig.pick()
        #expect(ImageWire.uploads(from: rig.room) == [rig.token(1)])
        #expect(rig.chat.send(text: "Our whiteboard") == .asked)
        try rig.answer(true)
        #expect(await settle { rig.sent.count == 1 })
        #expect(rig.authorizations == [[], ["openai"]] && ImageWire.uploads(from: rig.room) == [rig.token(1), rig.token(2)])
    }

    @Test func aRefusalAfterAYesIsAnErrorAndNotAQuestion() async throws {
        let rig = try Rig(agreed: true)
        ImageWire.refuse(token: rig.token(1), with: try JSONSerialization.data(withJSONObject: try SafetyWire.load().chatImagesRefusal))
        rig.chat.attachPhoto(fileURL: rig.photo.absoluteString, mimeType: "image/jpeg", fileName: "photo.jpg")
        #expect(await settle { rig.attachment.phase == .failed })
        #expect(rig.attachment.failure == .photoUnavailable && rig.consent.prompt == nil && rig.authorizations == [["openai"]])
    }
}
#endif
