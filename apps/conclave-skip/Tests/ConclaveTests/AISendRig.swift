#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

final class AssistantWire: URLProtocol {
    private static let path = "/api/conclave/assistant"
    private static let lock = NSLock()
    nonisolated(unsafe) private static var bodies: [String] = []
    nonisolated(unsafe) private static var tokens: [String] = []
    nonisolated(unsafe) private static var refusals: [String: [String]] = [:]
    private static let isInstalled = URLProtocol.registerClass(AssistantWire.self)

    static func bodies(with text: String) -> [String] {
        lock.withLock { bodies.filter { $0.contains(text) } }
    }

    static func tokens(with text: String) -> [String] {
        lock.withLock { zip(bodies, tokens).filter { $0.0.contains(text) }.map(\.1) }
    }

    static func refuse(_ text: String, with answers: [String]) {
        lock.withLock { refusals[text] = answers }
    }

    private static func receive(_ body: String, token: String) -> String? {
        lock.withLock {
            bodies.append(body)
            tokens.append(token)
            guard let text = refusals.keys.first(where: { body.contains($0) }), refusals[text]?.isEmpty == false else { return nil }
            return refusals[text]?.removeFirst()
        }
    }

    private static func answer(to body: Data) -> String {
        let question = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
        let now = (Date().timeIntervalSince1970 * 1000.0).rounded()
        let relay: [String: Any] = ["id": question?["answerId"] ?? "", "roomId": "room-a", "channelId": "room-a", "requesterUserId": "me",
                                    "questionMessageId": "q", "content": "Done.", "done": true, "timestamp": now, "expiresAt": now, "signature": "s"]
        let done = (try? JSONSerialization.data(withJSONObject: ["type": "done", "relay": relay])) ?? Data()
        return "data: {\"type\":\"delta\",\"delta\":\"Done.\"}\n\ndata: " + String(decoding: done, as: UTF8.self) + "\n\n"
    }

    static func install() async throws {
        try #require(isInstalled)
        let marker = UUID().uuidString
        var probe = URLRequest(url: try #require(URL(string: "http://127.0.0.1:9" + path)))
        probe.httpMethod = "POST"
        probe.httpBody = Data(marker.utf8)
        _ = try await URLSession.shared.data(for: probe)
        try #require(bodies(with: marker).count == 1, "no question may reach a real server")
    }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.path == path }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4_096)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { body.append(contentsOf: buffer[0..<count]) }
            stream.close()
        }
        let refusal = AssistantWire.receive(String(decoding: body, as: UTF8.self),
                                            token: request.value(forHTTPHeaderField: "Authorization") ?? "")
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: refusal == nil ? 200 : 403, httpVersion: nil,
                                             headerFields: ["Content-Type": refusal == nil ? "text/event-stream" : "application/json"])
        else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data((refusal ?? AssistantWire.answer(to: body)).utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor
final class WorkerSocket: TranscriptWebSocket {
    private(set) var messages: [[String: Any]] = []

    var sent: [String] { messages.map { $0["type"] as? String ?? "" } }

    override func connect(urlString: String) { onOpen?() }
    override func close() {}
    override func send(_ text: String) {
        messages.append((try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]) ?? [:])
    }
}

@MainActor
final class AISendRig {
    static let sarvam = "saaras:v3"
    static let openAITranscribe = "gpt-live-transcribe"
    static let claude = "claude-opus-5-5"
    static let gpt = "gpt-5.6-terra"

    let viewModel: MeetingViewModel
    private(set) var sockets: [WorkerSocket] = []
    private var acceptedStart = ""

    var consent: AIConsentPresenter { viewModel.shell.aiConsent }
    var worker: WorkerSocket { sockets[sockets.count - 1] }
    var sentToWorker: [String] { sockets.flatMap(\.sent) }

    init(notes: [String] = [], assistant: [String] = [], defaults: UserDefaults = IsolatedDefaults.make()) {
        let store = AIConsentStore(defaults: defaults)
        store.accept(.liveNotes, providers: notes)
        store.accept(.assistant, providers: assistant)
        viewModel = isolatedViewModel(defaults: defaults)
        viewModel.socketManager.testTranscriptToken = TranscriptTokenResponse(
            roomId: "room-a", workerUrl: "http://127.0.0.1:9", token: "t", expiresAt: 0,
            capabilities: TranscriptTokenCapabilities(start: true, takeover: true, stop: true, ask: true, relayAudio: false))
        viewModel.socketManager.testRoomAI = { throw CancellationError() }
        viewModel.socketManager.testConclaveAuthorization = { ConclaveAuthorizeResponse(token: "relay", error: nil) }
        viewModel.transcriptService?.makeSocket = { [weak self] in
            let socket = WorkerSocket()
            self?.sockets.append(socket)
            return socket
        }
        viewModel.state = MeetingState(userId: "me", sessionId: "s")
        viewModel.state.displayName = "Me"
        viewModel.state.roomId = "room-a"
        viewModel.state.connectionState = .joined
        viewModel.lastJoinContext = MeetingViewModel.JoinContext(
            roomId: "room-a", displayName: "Me", socketDisplayName: nil, isHost: false, joinMode: .meeting,
            meetingInviteCode: nil, webinarInviteCode: nil, clientId: "acme", allowRoomCreation: false, user: nil)
    }

    func connect() async throws {
        if !sockets.isEmpty { viewModel.retryTranscriptConnection() }
        try #require(await settle { self.viewModel.transcriptState.connectionStatus == .connected })
    }

    static func room(captions: String = openAITranscribe, text: String = gpt, assistant: String = gpt) throws -> RoomAIState {
        func feature(_ model: String) -> String { #"{"model":"\#(model)","enabled":true}"# }
        let key = #"{"source":"deployment"}"#
        let json = #"{"features":{"transcription":\#(feature(captions)),"minutes":\#(feature(text)),"questions":\#(feature(text)),"assistant":\#(feature(assistant))},"openai":\#(key),"anthropic":\#(key),"sarvam":\#(key)}"#
        return try JSONDecoder().decode(RoomAIState.self, from: Data(json.utf8))
    }

    func serverSends(_ room: RoomAIState) async throws {
        viewModel.socketManager.onRoomAIChanged?(room)
        try #require(await settle { self.consent.room == room })
    }

    func session(_ status: String, captions: String = openAITranscribe, text: String = gpt, controller: String = "bob",
                 hearing: Any? = nil, startedAt: Any? = nil, requestId: String? = nil) {
        var session: [String: Any] = ["status": status, "transcriptModel": captions, "qaModel": text, "transportMode": "sfu",
                                      "controller": ["userId": controller, "displayName": controller]]
        if let hearing { session["hearingModel"] = hearing }
        if let startedAt { session["startedAt"] = startedAt }
        session["requestId"] = requestId ?? acceptedStart
        say(["type": "snapshot", "session": session])
    }

    func accepts(_ companies: [String], startedAt: Double) {
        say(["type": "consent.accepted", "companies": companies, "notesStartedAt": startedAt])
    }

    func switchesAssistantOnTheWay(to room: RoomAIState) {
        viewModel.socketManager.testConclaveAuthorization = { [weak self] in
            self?.viewModel.socketManager.onRoomAIChanged?(room)
            _ = await settle { self?.consent.room == room }
            return ConclaveAuthorizeResponse(token: "relay", error: nil)
        }
    }

    func say(_ message: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
        worker.onMessage?(String(decoding: data, as: UTF8.self))
    }

    func runNotes(captions: String = openAITranscribe, text: String = gpt) throws {
        viewModel.startTranscription(options: TranscriptStartOptions(transcriptModel: captions, qaModel: text))
        try #require(worker.sent == ["session.start"])
        acceptedStart = try #require(worker.messages[0]["requestId"] as? String)
        accepts(consent.agreed(.liveNotes).map(\.rawValue), startedAt: 1_000)
        session("live", captions: captions, text: text, controller: "me", startedAt: 1_000)
    }

    func answer(_ accepted: Bool) throws {
        let id = try #require(consent.prompt).id
        if accepted { consent.accept(id: id) } else { consent.cancel(id: id) }
    }
}
#endif
