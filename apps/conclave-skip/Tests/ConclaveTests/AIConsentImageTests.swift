#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

final class ImageWire: URLProtocol {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var refusals: [String: Data] = [:]
    nonisolated(unsafe) private static var tokens: [String] = []
    static let isInstalled = URLProtocol.registerClass(ImageWire.self)

    static func refuse(token: String, with body: Data) { lock.withLock { refusals[token] = body } }
    static func uploads(from room: String) -> [String] { lock.withLock { tokens.filter { $0.hasPrefix(room) } } }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.path == "/chat-images" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let token = (request.value(forHTTPHeaderField: "Authorization") ?? "").replacingOccurrences(of: "Bearer ", with: "")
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
    }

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
        #expect(rig.chat.sentAgreedPhoto == ChatSentPhoto(number: 1, caption: "Our whiteboard"))
        #expect(rig.chat.drafts.text(for: key) == (changed ? "Something else" : "") && (rig.chat.composer.reply != nil) == changed)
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
