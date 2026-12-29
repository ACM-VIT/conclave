import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

@MainActor
final class TranscriptWebSocket {
    var onOpen: (() -> Void)?
    var onMessage: ((String) -> Void)?
    var onClosed: ((String?) -> Void)?

    #if SKIP
    private var bridge: TranscriptWebSocketBridge?
    private var connectionGeneration = 0

    func connect(urlString: String) {
        close()
        let generation = connectionGeneration
        bridge = TranscriptWebSocketBridge(url: urlString) { event, payload in
            Task { @MainActor in
                guard self.bridge != nil, self.connectionGeneration == generation else { return }
                switch event {
                case "open":
                    self.onOpen?()
                case "message":
                    if let payload { self.onMessage?(payload) }
                case "closed", "error":
                    self.bridge = nil
                    self.onClosed?(payload)
                default:
                    break
                }
            }
        }
    }

    func send(_ text: String) {
        bridge?.send(text: text)
    }

    func close() {
        connectionGeneration += 1
        bridge?.close()
        bridge = nil
    }
    #else
    private var task: URLSessionWebSocketTask?
    private var pingTask: Task<Void, Never>?
    private var isActive = false

    func connect(urlString: String) {
        guard let url = URL(string: urlString) else {
            onClosed?("Invalid transcript worker URL.")
            return
        }
        let session = URLSession(configuration: .default)
        let task = session.webSocketTask(with: url)
        self.task = task
        isActive = true
        task.resume()

        onOpen?()
        startPingLoop(for: task)
        receiveNext()
    }

    private func receiveNext() {
        task?.receive { [weak self] result in
            Task { @MainActor in
                guard let self, self.isActive else { return }
                switch result {
                case .success(let message):
                    switch message {
                    case .string(let text):
                        self.onMessage?(text)
                    case .data(let data):
                        if let text = String(data: data, encoding: .utf8) {
                            self.onMessage?(text)
                        }
                    @unknown default:
                        break
                    }
                    if self.isActive {
                        self.receiveNext()
                    }
                case .failure(let error):
                    self.finishClosed(error.localizedDescription)
                }
            }
        }
    }

    private func startPingLoop(for socketTask: URLSessionWebSocketTask) {
        pingTask?.cancel()
        pingTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                do {
                    try await Task.sleep(nanoseconds: 20_000_000_000)
                } catch {
                    return
                }
                guard let self,
                      self.isActive,
                      self.task === socketTask else { return }
                socketTask.sendPing { [weak self] error in
                    guard let error else { return }
                    Task { @MainActor [weak self] in
                        self?.finishClosed(error.localizedDescription)
                    }
                }
            }
        }
    }

    private func finishClosed(_ reason: String?) {
        guard isActive else { return }
        isActive = false
        pingTask?.cancel()
        pingTask = nil
        task = nil
        onClosed?(reason)
    }

    func send(_ text: String) {
        task?.send(.string(text)) { _ in }
    }

    func close() {
        isActive = false
        pingTask?.cancel()
        pingTask = nil
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
    }
    #endif
}
