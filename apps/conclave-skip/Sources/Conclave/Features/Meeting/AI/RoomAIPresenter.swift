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

struct RoomAICatalogsRequest: Codable, Equatable {
    static let event = "ai:models"

    let roomId: String
}

struct RoomAICatalogModel: Codable, Equatable {
    let id: String
    let label: String
}

struct RoomAICatalog: Codable, Equatable {
    let provider: String
    let source: String
    let models: [RoomAICatalogModel]

    var isLive: Bool { source == "live" }
}

struct RoomAICatalogsResponse: Codable, Equatable {
    let catalogs: [RoomAICatalog]?
    let error: String?
}

@MainActor
@Observable
final class RoomAIKeyEditor {
    @ObservationIgnored let choices: [RoomAIProvider]
    private(set) var provider: RoomAIProvider
    private(set) var key = ""
    private(set) var accountId = ""
    private(set) var shortForm = ""
    private(set) var isChecking = false
    private(set) var isAccepted = false
    private(set) var problem = RoomAIKeyProblem.none
    private(set) var refusal = ""

    init(choices: [RoomAIProvider]) {
        self.choices = choices
        provider = choices.first ?? RoomAIProvider.openai
    }

    var isBusy: Bool { isChecking || isAccepted }

    var hasKeyText: Bool { !key.isEmpty || isAccepted }

    var recognized: RoomAIProvider? {
        choices.count == 1 || isAccepted || RoomAIKeyPolicy.recognize(key) == provider ? provider : nil
    }

    var canSubmit: Bool {
        !isBusy && !RoomAIKeyPolicy.trimmed(key).isEmpty
            && (provider != RoomAIProvider.cloudflare || !RoomAIKeyPolicy.trimmed(accountId).isEmpty)
    }

    func editKey(_ text: String) {
        if key == text || isBusy { return }
        let isPaste = text.count > key.count + 1
        key = text
        shortForm = isPaste ? RoomAIKeyPolicy.shortForm(text) : ""
        if let found = RoomAIKeyPolicy.recognize(text), choices.contains(found) { provider = found }
        clearProblem()
    }

    func pasteKey(_ text: String) {
        let pasted = RoomAIKeyPolicy.trimmed(text)
        if pasted.isEmpty { return }
        editKey(pasted)
        leaveKey()
    }

    func leaveKey() {
        if !isBusy && !key.isEmpty { shortForm = RoomAIKeyPolicy.shortForm(key) }
    }

    func editAccountId(_ text: String) {
        if accountId == text || isBusy { return }
        accountId = text
        clearProblem()
    }

    func begin() -> Bool {
        if isBusy { return false }
        leaveKey()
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
            isAccepted = true
            key = ""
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
    let use: RoomAIUse?
    let host: AIConsentHost
    let editor: RoomAIKeyEditor
    let status: RoomAIKeyStatus
}

private struct RoomAIWaitingAction {
    let carryOn: () -> Void
    let cancelled: () -> Void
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
    private(set) var catalogs: [RoomAICatalog] = []

    @ObservationIgnored var loadCatalogs: (() async -> [RoomAICatalog])? = nil
    @ObservationIgnored var perform: ((RoomAICommand) async -> RoomAIConfigureResponse)? = nil
    @ObservationIgnored var personName: ((String) -> String?)? = nil
    @ObservationIgnored private var editors: [String: RoomAIKeyEditor] = [:]
    @ObservationIgnored private var waiting: [RoomAIWaitingAction] = []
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

    func keyOwnerName(_ provider: RoomAIProvider) -> String? {
        guard keyStatus(provider) == RoomAIKeyStatus.added, let owner = provider.key(in: state)?.ownerId else { return nil }
        return personName?(owner)
    }

    func canChange(_ use: RoomAIUse) -> Bool {
        RoomAIPolicy.canChange(use.switchFeature, in: state, userId: inputs.userId, isHost: inputs.isHost)
    }

    func canChooseModel(_ features: [RoomAIFeatureID]) -> Bool {
        RoomAIPolicy.canChooseModel(features, in: state, userId: inputs.userId, isHost: inputs.isHost)
    }

    func models(_ feature: RoomAIFeatureID) -> [RoomAIModel] {
        RoomAIPolicy.models(feature, in: state, userId: inputs.userId, isHost: inputs.isHost, catalogs: catalogs)
    }

    var writingKeys: String {
        var parts = [String(inputs.callSession)]
        for provider in [RoomAIProvider.openai, RoomAIProvider.anthropic] {
            let key = provider.key(in: state)
            parts.append((key?.source ?? "") + "/" + (key?.ownerId ?? "") + "/" + (key?.model ?? ""))
        }
        return parts.joined(separator: " ")
    }

    func refreshModels() async {
        guard let loadCatalogs else { return }
        let keys = writingKeys
        let next = await loadCatalogs()
        if keys == writingKeys && next != catalogs { catalogs = next }
    }

    func showsSettings(_ use: RoomAIUse) -> Bool {
        status(use) != RoomAIUseStatus.needsKey
            || RoomAIPolicy.canUseAnotherKey(use, in: state(for: use), userId: inputs.userId, isHost: inputs.isHost)
    }

    func canRemoveKey(_ provider: RoomAIProvider) -> Bool {
        RoomAIPolicy.canRemoveKey(provider, in: state, userId: inputs.userId, isHost: inputs.isHost)
    }

    private func editor(for provider: RoomAIProvider) -> RoomAIKeyEditor {
        if let editor = editors[provider.rawValue] { return editor }
        let editor = RoomAIKeyEditor(choices: [provider])
        editors[provider.rawValue] = editor
        return editor
    }

    private func editor(for use: RoomAIUse) -> RoomAIKeyEditor {
        let choices = missingKeyProviders(use)
        if let editor = editors[use.rawValue], editor.choices == choices || editor.isChecking { return editor }
        let editor = RoomAIKeyEditor(choices: choices)
        editors[use.rawValue] = editor
        return editor
    }

    private func release(_ editor: RoomAIKeyEditor) {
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
        if missingKeyProviders(use).isEmpty { return true }
        if request?.use != use || request?.host != host { openKey(for: use, on: host) }
        waiting.append(RoomAIWaitingAction(carryOn: next, cancelled: cancelled))
        return false
    }

    func openKey(for use: RoomAIUse, on host: AIConsentHost) {
        if missingKeyProviders(use).isEmpty { return }
        abandonRequest()
        nextId += 1
        request = RoomAIKeyRequest(id: nextId, use: use, host: host, editor: editor(for: use), status: RoomAIKeyStatus.missing)
    }

    func openKey(_ provider: RoomAIProvider, on host: AIConsentHost) {
        abandonRequest()
        nextId += 1
        request = RoomAIKeyRequest(id: nextId, use: nil, host: host, editor: editor(for: provider), status: keyStatus(provider))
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
        let given = waiting
        if let current = request { release(current.editor) }
        request = nil
        waiting = []
        carriesOnWhenClosed = false
        for action in given { action.cancelled() }
    }

    func requestDidClose() {
        guard request == nil, carriesOnWhenClosed else { return }
        let ready = waiting
        carriesOnWhenClosed = false
        waiting = []
        for action in ready { action.carryOn() }
    }

    func hostDidClose(_ host: AIConsentHost) {
        if let current = request, current.host == host { abandonRequest() }
    }

    private func addKey(_ editor: RoomAIKeyEditor, for use: RoomAIUse?) async {
        guard perform != nil, editor.begin() else { return }
        let session = inputs.callSession
        let command = RoomAICommand.make(RoomAICommandKind.addKey, provider: editor.provider,
                                         apiKey: RoomAIKeyPolicy.credential(provider: editor.provider, key: editor.key,
                                                                            accountId: editor.accountId))
        var response = await send(command, session: session)
        if let use, response.state != nil, inputs.callSession == session {
            for change in RoomAIPolicy.modelsToUse(editor.provider, for: use, in: state(for: use)) {
                response = await send(RoomAICommand.make(RoomAICommandKind.setModel, feature: change.feature, model: change.model), session: session)
                if response.state == nil { break }
            }
        }
        editor.finish(response)
        if editor.isAccepted || request?.editor !== editor { release(editor) }
    }

    func addRequestedKey() async {
        guard let current = request else { return }
        await addKey(current.editor, for: current.use)
        followOpenRequest()
    }

    private func followOpenRequest() {
        if let current = request, !current.editor.isChecking { followRequest(current) }
    }

    private func followRequest(_ current: RoomAIKeyRequest) {
        if let use = current.use {
            let choices = missingKeyProviders(use)
            if choices.isEmpty {
                closeRequest(current)
            } else if choices != current.editor.choices || current.editor.isAccepted {
                show(current, editor: editor(for: use), status: RoomAIKeyStatus.missing)
            }
            return
        }
        let provider = current.editor.provider
        let status = keyStatus(provider)
        let isOver = current.status == RoomAIKeyStatus.missing ? status == RoomAIKeyStatus.mine : status == RoomAIKeyStatus.missing
        if isOver {
            closeRequest(current)
        } else if status != current.status || current.editor.isAccepted {
            release(current.editor)
            show(current, editor: editor(for: provider), status: status)
        }
    }

    private func closeRequest(_ current: RoomAIKeyRequest) {
        release(current.editor)
        carriesOnWhenClosed = true
        request = nil
    }

    private func show(_ current: RoomAIKeyRequest, editor: RoomAIKeyEditor, status: RoomAIKeyStatus) {
        request = RoomAIKeyRequest(id: current.id, use: current.use, host: current.host, editor: editor, status: status)
    }

    func removeKey(_ provider: RoomAIProvider) async {
        await change(provider.rawValue, commands: [RoomAICommand.make(RoomAICommandKind.removeKey, provider: provider)])
    }

    func setEnabled(_ use: RoomAIUse, on: Bool) async {
        await change(use.rawValue, commands: [RoomAICommand.make(RoomAICommandKind.setEnabled, feature: use.switchFeature, enabled: on)])
    }

    func setModel(_ use: RoomAIUse, features: [RoomAIFeatureID], model: String) async {
        guard let first = features.first, let choice = models(first).first(where: { $0.id == model }) else { return }
        if !inputs.isHost && keyStatus(choice.provider) != RoomAIKeyStatus.mine { return }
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
        catalogs = []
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
        guard let perform, inputs.callSession == session else { return RoomAIConfigureResponse.unanswered }
        let response = await perform(command)
        if let next = response.state, inputs.callSession == session { applyRoom(next) }
        return response
    }
}
