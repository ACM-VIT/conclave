import Foundation

enum TranscriptRecoveryErrorPolicy {
    static func errorAfterSuccessfulRelayRecovery(_ currentError: String?) -> String? {
        guard let currentError else { return nil }
        let normalized = currentError.lowercased()
        let recoveryMarkers = [
            "relay",
            "transcript audio",
            "transcription audio",
            "reconnect",
            "controller disconnected",
            "worker updated",
            "resume or take over"
        ]
        return recoveryMarkers.contains { normalized.contains($0) } ? nil : currentError
    }
}

@MainActor
final class TranscriptService {
    private let state: TranscriptState
    private let socketManager: SocketIOManager
    private let consent: AIConsentPresenter

    var makeSocket: () -> TranscriptWebSocket = { TranscriptWebSocket() }

    private var webSocket: TranscriptWebSocket?
    private var roomId = ""
    private var startAfterConnect: NotesRequest?
    private var latestStart = NotesRequest(kind: .start)
    private var sentRequests: [String: NotesRequest] = [:]
    private var pendingRelayStart = false
    private var didRequestClose = false
    private var reconnectTask: Task<Void, Never>?
    private var reconnectAttempt = 0
    private var recoverSessionAfterReconnect = false
    private var startedByThisClient = false
    private var relaySerial = 0

    private var openGeneration = 0

    init(state: TranscriptState, socketManager: SocketIOManager, consent: AIConsentPresenter) {
        self.state = state
        self.socketManager = socketManager
        self.consent = consent
    }

    func open() async {
        guard state.connectionStatus == .idle || state.connectionStatus == .error else { return }
        state.connectionStatus = .connecting
        state.errorMessage = nil
        state.setIssue(.none)
        didRequestClose = false
        openGeneration += 1
        let generation = openGeneration

        do {
            let token = try await socketManager.getTranscriptToken()

            guard generation == openGeneration, !didRequestClose else { return }
            roomId = token.roomId
            state.applyCapabilities(
                start: token.capabilities.start,
                takeover: token.capabilities.takeover,
                stop: token.capabilities.stop,
                ask: token.capabilities.ask
            )

            guard let urlString = Self.workerWebSocketURL(token: token) else {
                throw TranscriptServiceError.invalidURL
            }

            webSocket?.close()
            webSocket = nil
            let ws = makeSocket()
            ws.onOpen = { [weak self] in self?.handleOpen(generation: generation) }
            ws.onMessage = { [weak self] text in self?.handleMessage(text, generation: generation) }
            ws.onClosed = { [weak self] reason in self?.handleClosed(reason, generation: generation) }
            webSocket = ws
            ws.connect(urlString: urlString)
        } catch {
            guard generation == openGeneration else { return }
            if didRequestClose {
                state.connectionStatus = .idle
            } else {
                scheduleReconnect()
            }
        }
    }

    func close() {
        didRequestClose = true
        openGeneration += 1
        reconnectTask?.cancel()
        reconnectTask = nil
        reconnectAttempt = 0
        state.recordFailedAttempts(0)
        webSocket?.close()
        webSocket = nil
        startAfterConnect = nil
        latestStart = NotesRequest(kind: .start)
        sentRequests = [:]
        pendingRelayStart = false
        recoverSessionAfterReconnect = false
        startedByThisClient = false
        relaySerial += 1
        if state.connectionStatus != .idle {
            state.connectionStatus = .idle
        }
    }

    func retryConnection() {
        reconnectTask?.cancel()
        reconnectTask = nil
        reconnectAttempt = 0
        state.recordFailedAttempts(0)
        if state.connectionStatus == .connecting {
            state.connectionStatus = .idle
        }
        Task { await open() }
    }

    func probeRelayAvailability() async {
        do {
            let status = try await socketManager.getTranscriptSfuRelayStatus()
            state.setRelay(status.available ? RelayAvailability.available : RelayAvailability.unavailable)
        } catch {

        }
    }

    func startTranscription(options: TranscriptStartOptions = TranscriptStartOptions()) {
        let isTakeover = state.sessionStatus == "takeover_needed"
        guard isTakeover ? state.canTakeover : state.canStart else {
            state.errorMessage = "You do not have permission to control this transcript."
            state.setIssue(.noPermission)
            return
        }
        state.errorMessage = nil
        state.setIssue(.none)

        recoverSessionAfterReconnect = false
        state.sessionStatus = "starting"
        begin(NotesRequest(kind: isTakeover ? .takeover : .start, id: Self.newRequestId(), options: options))
    }

    private func begin(_ start: NotesRequest) {
        latestStart = start
        if state.connectionStatus == .connected {
            send(start)
            return
        }
        startAfterConnect = start
        if state.connectionStatus != .connecting { Task { await open() } }
    }

    func stopTranscription() {
        guard state.canStop || state.isLive else { return }
        guard state.connectionStatus == .connected else {
            state.errorMessage = "Transcript controls are reconnecting. Try again in a moment."
            state.setIssue(.controlsReconnecting)
            return
        }
        state.sessionStatus = "stopping"
        pendingRelayStart = false
        recoverSessionAfterReconnect = false
        startedByThisClient = false
        sendJSON(["type": "session.stop"])
        Task { [socketManager] in
            _ = try? await socketManager.stopTranscriptSfuRelay()
        }
    }

    @discardableResult
    func pauseTranscription() -> Bool {
        guard state.canPause else {
            state.errorMessage = "You do not have permission to pause this transcript."
            state.setIssue(.noPermission)
            return false
        }
        guard state.connectionStatus == .connected else {
            state.errorMessage = "Transcript controls are reconnecting. Try again in a moment."
            state.setIssue(.controlsReconnecting)
            return false
        }
        state.errorMessage = nil
        state.setIssue(.none)
        return sendJSON(["type": "session.pause"])
    }

    @discardableResult
    func resumeTranscription() -> Bool {
        let request = NotesRequest(kind: .resume)
        return isReady(for: request) && send(request)
    }

    @discardableResult
    func ask(_ question: String) -> Bool {
        let trimmed = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let now = Date().timeIntervalSince1970 * 1000.0
        let id = "qa-\(Int(now))-\(String(UUID().uuidString.prefix(6)).lowercased())"
        let request = NotesRequest(kind: .question, id: id, question: trimmed)
        guard isReady(for: request) else { return false }
        state.beginQuestion(id: id, question: trimmed, timestamp: now)
        return send(request)
    }

    @discardableResult
    func refreshMinutes() -> Bool {
        let request = NotesRequest(kind: .refreshMinutes)
        return isReady(for: request) && send(request)
    }

    private func isReady(for request: NotesRequest) -> Bool {
        let isPermitted = request.kind == .resume ? state.canPause : state.canAsk
        guard isPermitted else {
            state.errorMessage = request.kind.denial
            state.setIssue(.noPermission)
            return false
        }
        guard state.connectionStatus == .connected else {
            state.errorMessage = "Transcript controls are reconnecting. Try again in a moment."
            state.setIssue(.controlsReconnecting)
            return false
        }
        state.errorMessage = nil
        state.setIssue(.none)
        return true
    }

    private func handleOpen(generation: Int) {
        guard generation == openGeneration, !didRequestClose else { return }
        reconnectTask = nil
        state.connectionStatus = .connected
        if let start = startAfterConnect {
            startAfterConnect = nil
            send(start)
        }
    }

    private func handleClosed(_ reason: String?, generation: Int) {
        guard generation == openGeneration else { return }
        webSocket = nil
        sentRequests = [:]
        if didRequestClose {
            state.connectionStatus = .idle
            return
        }
        if startedByThisClient && Self.isRecoverableSessionStatus(state.sessionStatus) {
            recoverSessionAfterReconnect = true
            pendingRelayStart = true
        }
        scheduleReconnect()
    }

    private func scheduleReconnect() {
        guard !didRequestClose, reconnectTask == nil else { return }
        let attempt = reconnectAttempt
        reconnectAttempt += 1

        state.recordFailedAttempts(reconnectAttempt)
        let reconnectDelaysNanoseconds: [UInt64] = [
            UInt64(500_000_000),
            UInt64(1_000_000_000),
            UInt64(2_000_000_000),
            UInt64(4_000_000_000),
            UInt64(8_000_000_000),
            UInt64(10_000_000_000)
        ]
        let delayNanoseconds = reconnectDelaysNanoseconds[min(attempt, reconnectDelaysNanoseconds.count - 1)]
        state.connectionStatus = .connecting
        if attempt >= 3 {
            state.errorMessage = "Reconnecting transcription automatically…"
        }
        reconnectTask = Task { @MainActor [weak self] in
            do {
                try await Task.sleep(nanoseconds: delayNanoseconds)
            } catch {
                return
            }
            guard let self, !self.didRequestClose else { return }
            self.reconnectTask = nil
            self.state.connectionStatus = .idle
            await self.open()
        }
    }

    private static func isRecoverableSessionStatus(_ status: String) -> Bool {
        status == "starting" || status == "live" || status == "paused"
    }

    @discardableResult
    private func send(_ request: NotesRequest) -> Bool {
        guard allows(request, proceed: { [weak self] in self?.sendAgreed(request) }) else {
            hold(request)
            return request.kind == .question
        }
        var sending = request
        sending.agreed = consent.agreed(request.kind.consent)
        sending.companies = notesCompanies(for: request)
        if request.kind.startsNotes {
            latestStart = sending
            startedByThisClient = true
            pendingRelayStart = true
        }
        if request.kind == .question { state.markQuestionSent(id: request.id) }
        guard sendJSON(sending.payload) else {
            if request.kind == .question { state.markQuestionNotSent(id: request.id) }
            return false
        }
        sentRequests[request.slot] = sending
        return true
    }

    private func allows(_ request: NotesRequest, proceed: @escaping () -> Void) -> Bool {
        let named = request.named.map { company in company.label }
        switch request.kind {
        case .start, .takeover:
            return consent.allowsLiveNotes(options: request.options, named: named, proceed: proceed)
        case .resume:
            return consent.allowsResumedNotes(transcriptModel: state.sessionTranscriptModel, qaModel: state.sessionQaModel,
                                              named: named, proceed: proceed)
        case .refreshMinutes:
            return consent.allowsMinutes(qaModel: state.sessionQaModel, named: named, proceed: proceed)
        case .question:
            return consent.allowsTranscriptQuestion(qaModel: state.sessionQaModel, named: named, proceed: proceed)
        }
    }

    private func notesCompanies(for request: NotesRequest) -> [String] {
        guard request.kind.consent == AIConsentKind.liveNotes, let room = consent.room else { return [] }
        let named = request.named.map { company in company.label }
        if request.kind == .resume {
            return named + AIProviderPolicy.liveNotes(room: room, transcriptModel: state.sessionTranscriptModel,
                                                      qaModel: state.sessionQaModel)
        }
        return named + AIProviderPolicy.startingLiveNotes(room: room, options: request.options)
    }

    private func noteAcceptance(status: String, requestId: String) {
        if !requestId.isEmpty && requestId == latestStart.id { consent.notesAccepted(latestStart.companies) }
        guard status != "paused", let resume = sentRequests.removeValue(forKey: NotesRequestKind.resume.rawValue) else { return }
        if status == "live" { consent.notesAccepted(resume.companies) }
    }

    private func hold(_ request: NotesRequest) {
        if request.kind.startsNotes { undoStart() }
        if request.kind == .question { state.markQuestionNotSent(id: request.id) }
    }

    private func sendAgreed(_ request: NotesRequest) {
        if request.kind.startsNotes {
            guard request.id == latestStart.id else { return }
            state.sessionStatus = "starting"
            begin(request)
        } else if isReady(for: request) {
            send(request)
        }
    }

    private func undoStart() {
        startedByThisClient = false
        pendingRelayStart = false
        if state.sessionStatus == "starting" { state.sessionStatus = state.serverSessionStatus }
    }

    private func handleRefusal(_ data: Data) {
        guard let refusal = try? JSONDecoder().decode(NotesConsentRefusal.self, from: data) else { return }
        let id = refusal.requestId ?? ""
        let slot = NotesRequest(kind: refusal.request, id: id).slot
        guard let refused = sentRequests[slot], refused.id == id else { return }
        sentRequests.removeValue(forKey: slot)
        var request = refused
        request.named = AIConsentRefusal.companies(in: data)
        request.refusedFor = NotesMark(startedAt: refusal.notesStartedAt)
        if AIConsentRefusal.canAskAgain(named: request.named, agreed: request.agreed) {
            send(request)
            return
        }
        if request.kind == .question {
            state.applyQuestionUpdate(id: request.id, question: request.question, answer: "", status: .error,
                                      error: AIConsentRefusal.unsolvedMessage, timestamp: Date().timeIntervalSince1970 * 1000.0)
            return
        }
        if request.kind.startsNotes { undoStart() }
        state.errorMessage = AIConsentRefusal.unsolvedMessage
        state.setIssue(.server, serverText: AIConsentRefusal.unsolvedMessage)
    }

    private static func newRequestId() -> String { UUID().uuidString.lowercased() }

    private func handleMessage(_ text: String, generation: Int) {
        guard generation == openGeneration, !didRequestClose else { return }
        guard let data = text.data(using: .utf8),
              let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = envelope["type"] as? String else {
            return
        }
        reconnectAttempt = 0
        state.recordFailedAttempts(0)
        if state.errorMessage == "Reconnecting transcription automatically…" {
            state.errorMessage = nil
        }

        switch type {
        case "snapshot":
            state.markSessionSnapshot()
            applyProviderKeyAvailability(envelope)
            if let session = envelope["session"] as? [String: Any] {
                applySession(session)
            }
            let finals = (envelope["segments"] as? [[String: Any]] ?? []).compactMap { Self.parseSegment($0) }
            let partials = (envelope["partials"] as? [[String: Any]] ?? []).compactMap { Self.parseSegment($0) }
            state.replaceSnapshot(finals: finals, partials: partials)
            if let minutes = envelope["minutes"] as? [String: Any] {
                state.applyMinutes(Self.parseMinutes(minutes, fallbackModel: state.sessionQaModel))
            }
            if let rawStatus = envelope["minutesStatus"] as? String,
               let status = TranscriptMinutesStatus(rawValue: rawStatus) {
                state.applyMinutesStatus(status)
            }
        case "session.state", "handoff.requested":
            applyProviderKeyAvailability(envelope)
            if let session = envelope["session"] as? [String: Any] {
                applySession(session)
            }
        case "segment.delta":
            if let delta = envelope["delta"] as? [String: Any],
               let segment = Self.parseDelta(delta) {
                state.applyPartial(segment)
            }
        case "segment.final":
            if let raw = envelope["segment"] as? [String: Any],
               let segment = Self.parseSegment(raw) {
                state.applyFinal(segment)
            }
        case "partials.reset":
            state.resetPartials()
        case "minutes.updated":
            if let minutes = envelope["minutes"] as? [String: Any] {
                state.applyMinutes(Self.parseMinutes(minutes, fallbackModel: state.sessionQaModel))
            }
        case "minutes.status":
            if let rawStatus = envelope["status"] as? String,
               let status = TranscriptMinutesStatus(rawValue: rawStatus) {
                state.applyMinutesStatus(status)
            }
        case "qa.delta":
            applyQuestionEnvelope(envelope, status: .streaming)
        case "qa.final":
            let rawStatus = (envelope["status"] as? String) ?? "done"
            applyQuestionEnvelope(
                envelope,
                status: rawStatus == TranscriptQAStatus.error.rawValue ? .error : .done
            )
        case NotesConsentRefusal.type:
            handleRefusal(data)
        case "sfu.relayStartToken":
            handleRelayToken(envelope)
        case "error":
            if let message = envelope["message"] as? String, !message.isEmpty {
                state.errorMessage = message
                state.setIssue(.server, serverText: message)
            }
            sentRequests.removeValue(forKey: NotesRequestKind.resume.rawValue)

            if state.sessionStatus == "starting" || state.sessionStatus == "stopping" {
                state.sessionStatus = "error"
            }
            pendingRelayStart = false
        default:
            break
        }
    }

    private func handleRelayToken(_ envelope: [String: Any]) {
        let automatic = (envelope["automatic"] as? Bool) == true
        guard (pendingRelayStart || automatic),
              let token = envelope["token"] as? String,
              !token.isEmpty else { return }
        pendingRelayStart = false
        relaySerial += 1
        startRelay(token: token, automatic: automatic, serial: relaySerial)
    }

    private func startRelay(token: String, automatic: Bool, serial: Int) {
        guard consent.allowsAudioRelay(transcriptModel: state.captionModelInUse ?? state.sessionTranscriptModel, proceed: { [weak self] in
            guard let self, serial == self.relaySerial, self.state.serverSessionStatus == "live" else { return }
            self.startRelay(token: token, automatic: automatic, serial: serial)
        }) else { return }
        Task { @MainActor [weak self] in
            guard let self else { return }
            var response: TranscriptSfuRelayStartResponse?
            let relayRetryDelaysNanoseconds: [UInt64] = [
                UInt64(0),
                UInt64(300_000_000),
                UInt64(900_000_000)
            ]
            for delayNanoseconds in relayRetryDelaysNanoseconds {
                if delayNanoseconds > UInt64(0) {
                    try? await Task.sleep(nanoseconds: delayNanoseconds)
                }
                response = try? await self.socketManager.startTranscriptSfuRelay(relayStartToken: token)
                if response?.success == true { break }
            }
            if response == nil || response?.success == false {
                if !automatic {
                    self.state.errorMessage = response?.reason ?? "Transcription audio relay could not start."
                    self.state.setIssue(.relayFailed)
                    self.sendJSON([
                        "type": "session.relayFailed",
                        "message": response?.reason ?? "Transcription audio relay could not start."
                    ])
                }
            } else {
                self.state.errorMessage = TranscriptRecoveryErrorPolicy
                    .errorAfterSuccessfulRelayRecovery(self.state.errorMessage)
                if self.state.issue == .relayFailed || self.state.issue == .controlsReconnecting {
                    self.state.setIssue(.none)
                }
            }
        }
    }

    private func applySession(_ session: [String: Any]) {
        let nextControllerName: String?
        var nextControllerUserId = ""
        if let controller = session["controller"] as? [String: Any] {
            let trimmed = (controller["displayName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            nextControllerName = trimmed?.isEmpty == false ? trimmed : nil

            nextControllerUserId = ((controller["userId"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            nextControllerName = nil
        }
        if state.controllerName != nextControllerName {
            state.controllerName = nextControllerName
        }
        if state.controllerUserId != nextControllerUserId {
            state.controllerUserId = nextControllerUserId
        }
        if let transcriptModel = session["transcriptModel"] as? String, !transcriptModel.isEmpty,
           state.sessionTranscriptModel != transcriptModel {
            state.sessionTranscriptModel = transcriptModel
        }
        if let qaModel = session["qaModel"] as? String, !qaModel.isEmpty,
           state.sessionQaModel != qaModel {
            state.sessionQaModel = qaModel
        }
        if let startedAt = Self.doubleValue(session["startedAt"]) {
            state.applySessionStartedAt(startedAt)
        } else if let status = session["status"] as? String, status == "idle" {
            state.applySessionStartedAt(0.0)
        }
        if let status = session["status"] as? String, !status.isEmpty {
            state.applyServerSession(status: status, hearingModel: session["hearingModel"] as? String)
            consent.applyNotes(NotesMoment(startedAt: state.sessionStartedAtMillis, status: status))
            noteAcceptance(status: status, requestId: (session["requestId"] as? String) ?? "")
            if status == "error" || status == "idle" {
                pendingRelayStart = false
            }
            if status == "live" || status == "paused" {
                recoverSessionAfterReconnect = false
            } else if status == "takeover_needed",
                      recoverSessionAfterReconnect,
                      startedByThisClient,
                      state.canStart {
                recoverSessionAfterReconnect = false
                begin(NotesRequest(kind: .takeover, id: Self.newRequestId(), options: latestStart.options))
            } else if status == "idle" {
                recoverSessionAfterReconnect = false
                startedByThisClient = false
            }
        }
        if let transportMode = session["transportMode"] as? String, !transportMode.isEmpty,
           state.sessionTransportMode != transportMode {
            state.sessionTransportMode = transportMode
        }
        if session.keys.contains("error") {
            let rawError = (session["error"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let nextError = rawError?.isEmpty == false ? rawError : nil
            if state.errorMessage != nextError { state.errorMessage = nextError }
            if let text = nextError {
                state.setIssue(.server, serverText: text)
            } else if state.issue == .server {
                state.setIssue(.none)
            }
        }
    }

    private func applyProviderKeyAvailability(_ envelope: [String: Any]) {
        let providerKeys = envelope["globalProviderKeysAvailable"] as? [String: Any]
        let legacyOpenAI = Self.boolValue(envelope["globalOpenAiKeyAvailable"])
        guard providerKeys != nil || legacyOpenAI != nil else { return }
        let openAI = Self.boolValue(providerKeys?["openai"]) ?? legacyOpenAI ?? false
        let sarvam = Self.boolValue(providerKeys?["sarvam"]) ?? false
        state.applyProviderKeyAvailability(openAI: openAI, sarvam: sarvam)
    }

    private func applyQuestionEnvelope(_ envelope: [String: Any], status: TranscriptQAStatus) {
        guard let id = envelope["id"] as? String, !id.isEmpty else { return }
        let question = (envelope["question"] as? String) ?? ""
        let answer = (envelope["answer"] as? String) ?? ""
        let error = envelope["error"] as? String
        state.applyQuestionUpdate(
            id: id,
            question: question,
            answer: answer,
            status: status,
            error: error,
            timestamp: Date().timeIntervalSince1970 * 1000.0
        )
    }

    @discardableResult
    private func sendJSON(_ payload: [String: Any]) -> Bool {
        guard state.connectionStatus == .connected, let webSocket else { return false }
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let text = String(data: data, encoding: .utf8) else {
            return false
        }
        webSocket.send(text)
        return true
    }

    private static func parseSegment(_ dict: [String: Any]) -> TranscriptSegmentModel? {
        guard let itemId = dict["itemId"] as? String else { return nil }
        return TranscriptSegmentModel(
            itemId: itemId,
            sequence: intValue(dict["sequence"]) ?? 0,
            speakerUserId: (dict["speakerUserId"] as? String) ?? "",
            speakerDisplayName: (dict["speakerDisplayName"] as? String) ?? "Speaker",
            text: (dict["text"] as? String) ?? "",
            startMs: doubleValue(dict["startMs"]) ?? 0.0,
            isFinal: (dict["isFinal"] as? Bool) ?? true
        )
    }

    private static func parseDelta(_ dict: [String: Any]) -> TranscriptSegmentModel? {
        guard let itemId = dict["itemId"] as? String else { return nil }
        let speaker = dict["speaker"] as? [String: Any]
        return TranscriptSegmentModel(
            itemId: itemId,
            sequence: intValue(dict["sequence"]) ?? 0,
            speakerUserId: (speaker?["userId"] as? String) ?? "",
            speakerDisplayName: (speaker?["displayName"] as? String) ?? "Speaker",
            text: (dict["text"] as? String) ?? "",
            startMs: doubleValue(dict["startMs"]) ?? 0.0,
            isFinal: false
        )
    }

    private static func parseMinutes(
        _ dict: [String: Any],
        fallbackModel: String
    ) -> TranscriptMinutesSnapshotModel {
        TranscriptMinutesSnapshotModel(
            summary: (dict["summary"] as? String) ?? "",
            topics: parseMinutesEntries(dict["topics"], prefix: "topic"),
            decisions: parseMinutesEntries(dict["decisions"], prefix: "decision"),
            actionItems: parseMinutesEntries(dict["actionItems"], prefix: "action"),
            openQuestions: parseMinutesEntries(dict["openQuestions"], prefix: "question"),
            followUps: parseMinutesEntries(dict["followUps"], prefix: "follow-up"),
            updatedAt: doubleValue(dict["updatedAt"]) ?? 0.0,
            model: (dict["model"] as? String) ?? fallbackModel
        )
    }

    private static func parseMinutesEntries(_ value: Any?, prefix: String) -> [TranscriptMinutesEntryModel] {
        guard let rows = value as? [[String: Any]] else { return [] }
        return rows.enumerated().compactMap { index, row in
            let text = ((row["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return nil }
            return TranscriptMinutesEntryModel(
                id: (row["id"] as? String) ?? "\(prefix)-\(index)",
                text: text,
                speakerUserId: row["speakerUserId"] as? String,
                speakerDisplayName: row["speakerDisplayName"] as? String,
                owner: row["owner"] as? String,
                due: row["due"] as? String
            )
        }
    }

    private static func intValue(_ value: Any?) -> Int? {
        if let intValue = value as? Int { return intValue }
        if let doubleValue = value as? Double { return Int(doubleValue) }
        if let numberValue = value as? NSNumber { return numberValue.intValue }
        return nil
    }

    private static func doubleValue(_ value: Any?) -> Double? {
        if let doubleValue = value as? Double { return doubleValue }
        if let intValue = value as? Int { return Double(intValue) }
        if let numberValue = value as? NSNumber { return numberValue.doubleValue }
        return nil
    }

    private static func boolValue(_ value: Any?) -> Bool? {
        if let boolValue = value as? Bool { return boolValue }
        if let numberValue = value as? NSNumber { return numberValue.doubleValue != 0.0 }
        return nil
    }

    static func workerWebSocketURL(token: TranscriptTokenResponse) -> String? {
        guard var components = URLComponents(string: token.workerUrl) else { return nil }
        components.scheme = (components.scheme == "https") ? "wss" : "ws"
        var basePath = components.path
        while basePath.hasSuffix("/") { basePath = String(basePath.dropLast()) }
        let encodedRoom = token.roomId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? token.roomId
        components.path = "\(basePath)/rooms/\(encodedRoom)/ws"
        components.queryItems = [URLQueryItem(name: "token", value: token.token)]
        return components.url?.absoluteString
    }
}

enum TranscriptServiceError: Error {
    case invalidURL
}
