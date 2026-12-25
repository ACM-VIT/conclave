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
    private var startAfterConnect = false

    private var pendingStartIsTakeover = false
    private var activeStartOptions = TranscriptStartOptions()
    private var pendingRelayStart = false
    private var didRequestClose = false
    private var reconnectTask: Task<Void, Never>?
    private var reconnectAttempt = 0
    private var recoverSessionAfterReconnect = false
    private var startedByThisClient = false
    private var startSerial = 0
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
        startAfterConnect = false
        pendingRelayStart = false
        recoverSessionAfterReconnect = false
        startedByThisClient = false
        startSerial += 1
        relaySerial += 1
        activeStartOptions = TranscriptStartOptions()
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

        pendingStartIsTakeover = isTakeover
        activeStartOptions = options
        recoverSessionAfterReconnect = false
        state.sessionStatus = "starting"
        sendSessionStartWhenConnected()
    }

    private func sendSessionStartWhenConnected() {
        switch state.connectionStatus {
        case .connected:
            sendSessionStart()
        case .connecting:
            startAfterConnect = true
        default:
            startAfterConnect = true
            Task { await open() }
        }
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
        guard state.canPause else {
            state.errorMessage = "You do not have permission to resume this transcript."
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
        guard consent.allowsResumedNotes(transcriptModel: state.sessionTranscriptModel, qaModel: state.sessionQaModel, proceed: { [weak self] in
            _ = self?.resumeTranscription()
        }) else { return false }
        return sendJSON(["type": "session.resume"])
    }

    @discardableResult
    func ask(_ question: String) -> Bool {
        let trimmed = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        guard state.canAsk else {
            state.errorMessage = "You do not have permission to ask about this transcript."
            state.setIssue(.noPermission)
            return false
        }
        guard state.connectionStatus == .connected else {
            state.errorMessage = "Transcript controls are reconnecting. Try again in a moment."
            state.setIssue(.controlsReconnecting)
            return false
        }
        guard consent.allowsTranscriptQuestion(qaModel: state.sessionQaModel, proceed: { [weak self] in
            _ = self?.ask(trimmed)
        }) else { return false }

        let id = "qa-\(Int(Date().timeIntervalSince1970 * 1000.0))-\(String(UUID().uuidString.prefix(6)).lowercased())"
        let now = Date().timeIntervalSince1970 * 1000.0
        state.errorMessage = nil
        state.setIssue(.none)
        state.beginQuestion(id: id, question: trimmed, timestamp: now)
        let didSend = sendJSON(["type": "qa.ask", "id": id, "question": trimmed])
        if !didSend {

            state.markQuestionNotSent(id: id)
            state.applyQuestionUpdate(
                id: id,
                question: trimmed,
                answer: "",
                status: .error,
                error: "Question could not be sent.",
                timestamp: now
            )
        }
        return didSend
    }

    @discardableResult
    func refreshMinutes() -> Bool {
        guard state.canAsk else {
            state.errorMessage = "You do not have permission to refresh meeting minutes."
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
        guard consent.allowsMinutes(qaModel: state.sessionQaModel, proceed: { [weak self] in
            _ = self?.refreshMinutes()
        }) else { return false }
        return sendJSON(["type": "minutes.refresh"])
    }

    private func handleOpen(generation: Int) {
        guard generation == openGeneration, !didRequestClose else { return }
        reconnectTask = nil
        state.connectionStatus = .connected
        if startAfterConnect {
            startAfterConnect = false
            sendSessionStart()
        }
    }

    private func handleClosed(_ reason: String?, generation: Int) {
        guard generation == openGeneration else { return }
        webSocket = nil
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

    private func sendSessionStart() {
        let options = activeStartOptions
        let isTakeover = pendingStartIsTakeover
        let known = state.serverSessionStatus
        pendingStartIsTakeover = false
        startSerial += 1
        let serial = startSerial
        guard consent.allowsLiveNotes(options: options, proceed: { [weak self] in
            guard let self, serial == self.startSerial, known == self.state.serverSessionStatus else { return }
            self.activeStartOptions = options
            self.pendingStartIsTakeover = isTakeover
            self.sendSessionStartWhenConnected()
        }) else {
            startedByThisClient = false
            if state.sessionStatus == "starting" { state.sessionStatus = known }
            return
        }
        startedByThisClient = true
        pendingRelayStart = true

        var payload: [String: Any] = [
            "type": isTakeover ? "session.takeover" : "session.start",
            "transportMode": "sfu",
            "transcriptModel": options.transcriptModel,
            "qaModel": options.qaModel
        ]
        if let apiKey = options.apiKey {
            payload["apiKey"] = apiKey
        }
        if let assistantApiKey = options.assistantApiKey {
            payload["assistantApiKey"] = assistantApiKey
        }
        sendJSON(payload)
    }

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
        case "sfu.relayStartToken":
            handleRelayToken(envelope)
        case "error":
            if let message = envelope["message"] as? String, !message.isEmpty {
                state.errorMessage = message
                state.setIssue(.server, serverText: message)
            }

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
        if let status = session["status"] as? String, !status.isEmpty {
            state.applyServerSession(status: status, hearingModel: session["hearingModel"] as? String)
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
                pendingStartIsTakeover = true
                sendSessionStart()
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

        if let startedAt = Self.doubleValue(session["startedAt"]) {
            state.applySessionStartedAt(startedAt)
        } else if let status = session["status"] as? String, status == "idle" {
            state.applySessionStartedAt(0.0)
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
