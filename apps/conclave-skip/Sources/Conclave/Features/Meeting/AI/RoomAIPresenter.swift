import Foundation
import Observation

struct RoomAIInputs: Equatable {
    let callSession: Int
    let userId: String
    let isHost: Bool

    static func make(callSession: Int = 0, userId: String = "", isHost: Bool = false) -> RoomAIInputs {
        RoomAIInputs(callSession: callSession, userId: userId, isHost: isHost)
    }
}

enum RoomAICommandKind: String, CaseIterable, Equatable {
    case addKey, removeKey, setEnabled, setModel
}

struct RoomAICommand: Equatable {
    let kind: RoomAICommandKind
    let provider: RoomAIProvider
    let apiKey: String
    let feature: RoomAIFeatureID
    let enabled: Bool
    let model: String

    static func make(_ kind: RoomAICommandKind, provider: RoomAIProvider = RoomAIProvider.openai, apiKey: String = "",
                     feature: RoomAIFeatureID = RoomAIFeatureID.assistant, enabled: Bool = true, model: String = "") -> RoomAICommand {
        RoomAICommand(kind: kind, provider: provider, apiKey: apiKey, feature: feature, enabled: enabled, model: model)
    }

    func payload(roomId: String) -> RoomAIConfigureRequest {
        switch kind {
        case .addKey:
            return RoomAIConfigureRequest(roomId: roomId, provider: provider.rawValue, apiKey: apiKey, remove: nil, feature: nil, settings: nil)
        case .removeKey:
            return RoomAIConfigureRequest(roomId: roomId, provider: provider.rawValue, apiKey: nil, remove: true, feature: nil, settings: nil)
        case .setEnabled:
            return RoomAIConfigureRequest(roomId: roomId, provider: nil, apiKey: nil, remove: nil, feature: feature.rawValue,
                                          settings: RoomAIFeature(model: nil, enabled: enabled))
        case .setModel:
            return RoomAIConfigureRequest(roomId: roomId, provider: nil, apiKey: nil, remove: nil, feature: feature.rawValue,
                                          settings: RoomAIFeature(model: model, enabled: nil))
        }
    }
}

struct RoomAIConfigureRequest: Codable, Equatable {
    static let event = "ai:configure"

    let roomId: String
    let provider: String?
    let apiKey: String?
    let remove: Bool?
    let feature: String?
    let settings: RoomAIFeature?
}

struct RoomAIConfigureResponse: Codable, Equatable {
    static let unanswered = RoomAIConfigureResponse(state: nil, error: nil)

    let state: RoomAIState?
    let error: String?
}

@MainActor
@Observable
final class RoomAIKeyEditor {
    @ObservationIgnored let choices: [RoomAIProvider]
    private(set) var provider: RoomAIProvider
    private(set) var key = ""
    private(set) var accountId = ""
    private(set) var isChecking = false
    private(set) var problem = RoomAIKeyProblem.none
    private(set) var refusal = ""

    init(choices: [RoomAIProvider]) {
        self.choices = choices
        provider = choices.first ?? RoomAIProvider.openai
    }

    var canSubmit: Bool {
        !isChecking && !RoomAIKeyPolicy.trimmed(key).isEmpty
            && (provider != RoomAIProvider.cloudflare || !RoomAIKeyPolicy.trimmed(accountId).isEmpty)
    }

    func editKey(_ text: String) {
        if key == text || isChecking { return }
        key = text
        if let found = RoomAIKeyPolicy.recognize(text), choices.contains(found) { provider = found }
        clearProblem()
    }

    func editAccountId(_ text: String) {
        if accountId == text || isChecking { return }
        accountId = text
        clearProblem()
    }

    func begin() -> Bool {
        if isChecking { return false }
        let next = RoomAIKeyPolicy.problem(provider: provider, key: key, accountId: accountId, choices: choices)
        problem = next
        refusal = ""
        if next != RoomAIKeyProblem.none { return false }
        isChecking = true
        return true
    }

    func finish(_ response: RoomAIConfigureResponse) {
        isChecking = false
        refusal = response.error ?? ""
        if response.state != nil {
            key = ""
            accountId = ""
            problem = RoomAIKeyProblem.none
        } else {
            problem = refusal.isEmpty ? RoomAIKeyProblem.notSaved : RoomAIKeyProblem.refused
        }
    }

    private func clearProblem() {
        if problem != RoomAIKeyProblem.none { problem = RoomAIKeyProblem.none }
        if !refusal.isEmpty { refusal = "" }
    }
}

@MainActor
struct RoomAIKeyRequest: Identifiable {
    let id: Int
    let use: RoomAIUse
    let host: AIConsentHost
    let editor: RoomAIKeyEditor
}

@MainActor
@Observable
final class RoomAIPresenter {
    private(set) var state = RoomAIState()
    private(set) var isKnown = false
    private(set) var notesKeys: [RoomAIProvider] = []
    private(set) var inputs = RoomAIInputs.make()
    private(set) var request: RoomAIKeyRequest? = nil
    private(set) var pending = ""
    private(set) var failure = ""
    private(set) var failureText = ""

    @ObservationIgnored var perform: ((RoomAICommand) async -> RoomAIConfigureResponse)? = nil
    @ObservationIgnored private var editors: [String: RoomAIKeyEditor] = [:]
    @ObservationIgnored private var waitingAction: (() -> Void)? = nil
    @ObservationIgnored private var cancelledAction: (() -> Void)? = nil
    @ObservationIgnored private var carriesOnWhenClosed = false
    @ObservationIgnored private var nextId = 0

    func apply(_ next: RoomAIInputs) {
        if next.callSession != inputs.callSession { reset() }
        if next != inputs { inputs = next }
    }

    func applyRoom(_ next: RoomAIState) {
        if state != next { state = next }
        if !isKnown { isKnown = true }
        followOpenRequest()
    }

    func applyNotesKeys(_ next: [RoomAIProvider]) {
        guard next != notesKeys else { return }
        notesKeys = next
        followOpenRequest()
    }

    func state(for use: RoomAIUse) -> RoomAIState {
        use == RoomAIUse.notes ? RoomAIPolicy.adding(notesKeys, to: state) : state
    }

    func status(_ use: RoomAIUse) -> RoomAIUseStatus {
        RoomAIPolicy.status(use, in: state(for: use))
    }

    func keyStatus(_ provider: RoomAIProvider) -> RoomAIKeyStatus {
        RoomAIPolicy.keyStatus(provider, in: state, userId: inputs.userId)
    }

    func canChange(_ use: RoomAIUse) -> Bool {
        RoomAIPolicy.canChange(use, in: state, userId: inputs.userId, isHost: inputs.isHost)
    }

    func canRemoveKey(_ provider: RoomAIProvider) -> Bool {
        RoomAIPolicy.canRemoveKey(provider, in: state, userId: inputs.userId, isHost: inputs.isHost)
    }

    func editor(for provider: RoomAIProvider) -> RoomAIKeyEditor {
        if let editor = editors[provider.rawValue] { return editor }
        let editor = RoomAIKeyEditor(choices: [provider])
        editors[provider.rawValue] = editor
        return editor
    }

    func editor(for use: RoomAIUse) -> RoomAIKeyEditor {
        let choices = missingKeyProviders(use)
        if let editor = editors[use.rawValue], editor.choices == choices || editor.isChecking { return editor }
        let editor = RoomAIKeyEditor(choices: choices)
        editors[use.rawValue] = editor
        return editor
    }

    func pageDidClose(_ editor: RoomAIKeyEditor) {
        if editor.isChecking { return }
        var closed = ""
        for (key, open) in editors where open === editor { closed = key }
        if !closed.isEmpty { editors[closed] = nil }
    }

    private func missingKeyProviders(_ use: RoomAIUse) -> [RoomAIProvider] {
        RoomAIPolicy.missingKeyProviders(use, in: state(for: use))
    }

    func hasKey(for use: RoomAIUse, host: AIConsentHost, carryOn next: @escaping () -> Void,
                cancelled: @escaping () -> Void = {}) -> Bool {
        if !isKnown { return true }
        let choices = missingKeyProviders(use)
        if choices.isEmpty { return true }
        abandonRequest()
        nextId += 1
        waitingAction = next
        cancelledAction = cancelled
        request = RoomAIKeyRequest(id: nextId, use: use, host: host, editor: RoomAIKeyEditor(choices: choices))
        return false
    }

    func request(on host: AIConsentHost) -> RoomAIKeyRequest? {
        guard let request, request.host == host else { return nil }
        return request
    }

    func cancelRequest(id: Int) {
        guard let current = request, current.id == id else { return }
        abandonRequest()
    }

    private func abandonRequest() {
        let cancelled = cancelledAction
        request = nil
        waitingAction = nil
        cancelledAction = nil
        carriesOnWhenClosed = false
        cancelled?()
    }

    func requestDidClose() {
        guard request == nil, carriesOnWhenClosed else { return }
        let next = waitingAction
        carriesOnWhenClosed = false
        waitingAction = nil
        cancelledAction = nil
        next?()
    }

    func hostDidClose(_ host: AIConsentHost) {
        if let current = request, current.host == host { abandonRequest() }
    }

    @discardableResult
    func addKey(_ editor: RoomAIKeyEditor, for use: RoomAIUse? = nil) async -> Bool {
        guard perform != nil, editor.begin() else { return false }
        let session = inputs.callSession
        let command = RoomAICommand.make(RoomAICommandKind.addKey, provider: editor.provider,
                                         apiKey: RoomAIKeyPolicy.credential(provider: editor.provider, key: editor.key,
                                                                            accountId: editor.accountId))
        let response = await send(command, session: session)
        editor.finish(response)
        guard response.state != nil && inputs.callSession == session else { return false }
        if let use {
            for change in RoomAIPolicy.modelsToUse(editor.provider, for: use, in: state(for: use)) {
                _ = await send(RoomAICommand.make(RoomAICommandKind.setModel, feature: change.feature, model: change.model), session: session)
            }
        }
        return inputs.callSession == session
    }

    func addRequestedKey() async {
        guard let current = request, await addKey(current.editor, for: current.use) else { return }
        guard let latest = request, latest.id == current.id else { return }
        followRequest(latest)
    }

    private func followOpenRequest() {
        if let current = request, !current.editor.isChecking { followRequest(current) }
    }

    private func followRequest(_ current: RoomAIKeyRequest) {
        let choices = missingKeyProviders(current.use)
        if choices.isEmpty {
            carriesOnWhenClosed = true
            request = nil
        } else if choices != current.editor.choices {
            request = RoomAIKeyRequest(id: current.id, use: current.use, host: current.host, editor: RoomAIKeyEditor(choices: choices))
        }
    }

    func removeKey(_ provider: RoomAIProvider) async {
        await change(provider.rawValue, commands: [RoomAICommand.make(RoomAICommandKind.removeKey, provider: provider)])
    }

    func setEnabled(_ use: RoomAIUse, on: Bool) async {
        await change(use.rawValue, commands: [RoomAICommand.make(RoomAICommandKind.setEnabled, feature: use.switchFeature, enabled: on)])
    }

    func setModel(_ use: RoomAIUse, features: [RoomAIFeatureID], model: String) async {
        var commands: [RoomAICommand] = []
        for feature in features where RoomAIPolicy.model(feature, in: state) != model {
            commands.append(RoomAICommand.make(RoomAICommandKind.setModel, feature: feature, model: model))
        }
        if commands.isEmpty { return }
        await change(use.rawValue, commands: commands)
    }

    func reset() {
        state = RoomAIState()
        isKnown = false
        notesKeys = []
        abandonRequest()
        editors = [:]
        pending = ""
        failure = ""
        failureText = ""
    }

    private func change(_ key: String, commands: [RoomAICommand]) async {
        if !pending.isEmpty { return }
        let session = inputs.callSession
        pending = key
        failure = ""
        failureText = ""
        for command in commands {
            let response = await send(command, session: session)
            guard inputs.callSession == session else { return }
            if response.state == nil {
                failure = key
                failureText = response.error ?? ""
                break
            }
        }
        pending = ""
    }

    private func send(_ command: RoomAICommand, session: Int) async -> RoomAIConfigureResponse {
        guard let perform else { return RoomAIConfigureResponse.unanswered }
        let response = await perform(command)
        if let next = response.state, inputs.callSession == session { applyRoom(next) }
        return response
    }
}
