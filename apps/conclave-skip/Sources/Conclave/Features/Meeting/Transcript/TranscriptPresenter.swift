import Foundation
import Observation

struct TranscriptInputs: Equatable {
    let callSession: Int
    let roomId: String

    let localUserId: String
    let isAttendee: Bool

    let canPostToChat: Bool

    let recap: RecapPhase

    let joinedAtMillis: Double

    static func make(callSession: Int = 0, roomId: String = "", localUserId: String = "", isAttendee: Bool = false,
                     canPostToChat: Bool = false, recap: RecapPhase = RecapPhase.idle, joinedAtMillis: Double = 0.0) -> TranscriptInputs {
        TranscriptInputs(callSession: callSession, roomId: roomId, localUserId: localUserId, isAttendee: isAttendee,
                         canPostToChat: canPostToChat, recap: recap, joinedAtMillis: joinedAtMillis)
    }
}

enum TranscriptCommandKind: String, CaseIterable, Equatable {
    case start, takeover, stop, pause, resume, ask, refreshMinutes, retryConnection, postRecap
}

struct TranscriptCommand: Equatable {
    let kind: TranscriptCommandKind
    let text: String
    let options: TranscriptStartOptions

    static func make(_ kind: TranscriptCommandKind, text: String = "",
                     options: TranscriptStartOptions = TranscriptStartOptions()) -> TranscriptCommand {
        TranscriptCommand(kind: kind, text: text, options: options)
    }
}

struct TranscriptSnapshot: Equatable {
    let revision: Int
    let phase: LiveNotesPhase
    let link: TranscriptLink
    let reconnectAttempt: Int
    let issue: TranscriptIssue

    let issueServerText: String
    let canStart: Bool
    let canTakeover: Bool
    let canStop: Bool
    let canPause: Bool
    let canAsk: Bool
    let isViewOnly: Bool
    let controllerName: String

    let provider: String
    let assistantModel: String

    let coverage: KeyCoverage
    let needsProviderKey: Bool
    let needsAssistantKey: Bool
    let keys: TranscriptKeys
    let stop: StopPhase
    let tabs: [TranscriptTab]

    let hasContent: Bool
    let minutesUpdatedAtMillis: Double
    let minutesUpdating: Bool
    let canRefreshMinutes: Bool
    let offersRecapToChat: Bool
    let recap: RecapPhase

    let catchUpMinutes: Int

    let relay: RelayAvailability
    let body: TranscriptBody
    let status: TranscriptStatusKind
    let host: TranscriptHostKind
    let startKind: TranscriptStartKind
    let blurb: TranscriptBlurb
    let offersStart: Bool
    let controlsDisabled: Bool

    static let initial = TranscriptSnapshot(
        revision: 0, phase: LiveNotesPhase.loading, link: TranscriptLink.reconnecting, reconnectAttempt: 0,
        issue: TranscriptIssue.none, issueServerText: "", canStart: false, canTakeover: false, canStop: false, canPause: false,
        canAsk: false, isViewOnly: false, controllerName: "", provider: TranscriptProvider.openAI.rawValue,
        assistantModel: TranscriptConfiguration.defaultAssistantModel, coverage: KeyCoverage.unknown, needsProviderKey: false,
        needsAssistantKey: false, keys: TranscriptKeys.unknown, stop: StopPhase.idle, tabs: [],
        hasContent: false, minutesUpdatedAtMillis: 0.0, minutesUpdating: false, canRefreshMinutes: false,
        offersRecapToChat: false, recap: RecapPhase.idle, catchUpMinutes: 0, relay: RelayAvailability.unknown,
        body: TranscriptBody.loading, status: TranscriptStatusKind.none, host: TranscriptHostKind.none,
        startKind: TranscriptStartKind.start, blurb: TranscriptBlurb.turnOn, offersStart: false, controlsDisabled: false)

    func withRevision(_ next: Int) -> TranscriptSnapshot {
        TranscriptSnapshot(
            revision: next, phase: phase, link: link, reconnectAttempt: reconnectAttempt, issue: issue,
            issueServerText: issueServerText, canStart: canStart, canTakeover: canTakeover, canStop: canStop, canPause: canPause,
            canAsk: canAsk, isViewOnly: isViewOnly, controllerName: controllerName, provider: provider,
            assistantModel: assistantModel, coverage: coverage, needsProviderKey: needsProviderKey,
            needsAssistantKey: needsAssistantKey, keys: keys,
            stop: stop, tabs: tabs, hasContent: hasContent, minutesUpdatedAtMillis: minutesUpdatedAtMillis,
            minutesUpdating: minutesUpdating, canRefreshMinutes: canRefreshMinutes, offersRecapToChat: offersRecapToChat,
            recap: recap, catchUpMinutes: catchUpMinutes, relay: relay, body: body, status: status, host: host,
            startKind: startKind, blurb: blurb, offersStart: offersStart, controlsDisabled: controlsDisabled)
    }

    var providerKind: TranscriptProvider { TranscriptProvider(rawValue: provider) ?? TranscriptProvider.openAI }
}

final class TranscriptDrafts {
    var ask = ""
    var provider = TranscriptProvider.openAI
    var assistantModel = TranscriptConfiguration.defaultAssistantModel
    var typedKeys = TranscriptTypedKeys.none
    var optionsExpanded = false

    var didSeedOptions = false

    init() {}

    func clearKeys() {
        typedKeys = TranscriptTypedKeys.none
    }

    func reset() {
        ask = ""
        provider = TranscriptProvider.openAI
        assistantModel = TranscriptConfiguration.defaultAssistantModel
        optionsExpanded = false
        didSeedOptions = false
        clearKeys()
    }
}

@MainActor
@Observable
final class AskRow {
    let id: String
    let question: String
    private(set) var state: AskRowState = AskRowState.thinking
    private(set) var blocks: [StreamingMarkdownBlock] = []

    private(set) var answerText: String = ""

    private(set) var errorText: String = ""
    private(set) var revision: Int = 0

    init(id: String, question: String) {
        self.id = id
        self.question = question
    }

    @discardableResult
    func update(state: AskRowState, answer: String, blocks: [StreamingMarkdownBlock], errorText: String) -> Bool {
        var changed = false
        if self.state != state {
            self.state = state
            changed = true
        }
        if answerText != answer {
            answerText = answer
            changed = true
        }
        if self.blocks != blocks {
            self.blocks = blocks
            changed = true
        }
        if self.errorText != errorText {
            self.errorText = errorText
            changed = true
        }
        if changed { revision += 1 }
        return changed
    }
}

@MainActor
@Observable
final class AskThread {
    private(set) var rowIds: [String] = []
    private(set) var tailGrowth: Int = 0

    @ObservationIgnored private var rows: [String: AskRow] = [:]
    @ObservationIgnored private var markdown: [String: StreamingMarkdownRenderState] = [:]
    @ObservationIgnored private var lastActivity: [String: Double] = [:]
    @ObservationIgnored private var lastStatus: [String: String] = [:]
    @ObservationIgnored private var timedOut: Set<String> = []

    @ObservationIgnored private var settled: [String: String] = [:]
    @ObservationIgnored private var hidden: Set<String> = []

    init() {}

    var isEmpty: Bool { rowIds.isEmpty }

    func row(_ id: String) -> AskRow {
        if let existing = rows[id] { return existing }
        return AskRow(id: id, question: "")
    }

    var hasPending: Bool {
        for id in rowIds {
            if let row = rows[id], AskRowPolicy.isPending(row.state) { return true }
        }
        return false
    }

    var nextDeadline: Double {
        var best = 0.0
        for id in rowIds {
            guard let row = rows[id], AskRowPolicy.isPending(row.state) else { continue }
            let deadline = (lastActivity[id] ?? 0.0) + AskRowPolicy.timeoutMillis
            if best == 0.0 || deadline < best { best = deadline }
        }
        return best
    }

    func sync(messages: [TranscriptQAMessageModel], unsent: Set<String>, nowMillis: Double) -> [String] {
        var answers: [String: TranscriptQAMessageModel] = [:]
        for message in messages where message.role == TranscriptQARole.assistant {
            answers[message.id] = message
        }
        var ids: [String] = []
        var completed: [String] = []
        for message in messages where message.role == TranscriptQARole.user {
            if hidden.contains(message.id) { continue }
            ids.append(message.id)
            let row = rows[message.id] ?? AskRow(id: message.id, question: message.content)
            rows[message.id] = row
            let answer = answers[message.id + ":assistant"]
            let status = answer?.status ?? TranscriptQAStatus.streaming
            let text = answer?.content ?? ""
            let fingerprint = status.rawValue + ":" + String(text.count)
            if lastStatus[message.id] != fingerprint {
                if lastStatus[message.id] != nil {

                    timedOut.remove(message.id)
                    settled[message.id] = nil
                }
                lastStatus[message.id] = fingerprint
                lastActivity[message.id] = nowMillis
            }
            let state = AskRowPolicy.state(status: status, answer: text, isUnsent: unsent.contains(message.id),
                                           isTimedOut: timedOut.contains(message.id), settledError: settled[message.id] != nil)
            let isStreaming = state == AskRowState.streaming || state == AskRowState.thinking
            let blocks = markdownBlocks(id: message.id, text: text, isStreaming: isStreaming)
            var errorText = ""
            if state == AskRowState.error {
                errorText = (answer?.error ?? settled[message.id] ?? "").trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
            }
            let previous = row.state
            let grew = row.answerText.count != text.count
            if row.update(state: state, answer: text, blocks: blocks, errorText: errorText) {
                if previous != AskRowState.done && state == AskRowState.done { completed.append(message.id) }
                if grew && message.id == (ids.last ?? "") { tailGrowth += 1 }
            }
        }
        if ids != rowIds { rowIds = ids }
        return completed
    }

    @discardableResult
    func settlePending(errorText: String) -> Bool {
        var changed = false
        for id in rowIds {
            guard let row = rows[id], AskRowPolicy.isPending(row.state) else { continue }
            settled[id] = errorText
            if row.update(state: AskRowState.error, answer: row.answerText, blocks: row.blocks, errorText: errorText) { changed = true }
        }
        return changed
    }

    @discardableResult
    func settleExpired(nowMillis: Double) -> Bool {
        var changed = false
        for id in rowIds {
            guard let row = rows[id], AskRowPolicy.isPending(row.state) else { continue }
            if nowMillis - (lastActivity[id] ?? nowMillis) < AskRowPolicy.timeoutMillis { continue }
            timedOut.insert(id)
            if row.update(state: AskRowState.timedOut, answer: row.answerText, blocks: row.blocks, errorText: "") { changed = true }
        }
        return changed
    }

    func hide(_ id: String) {
        hidden.insert(id)
        var ids: [String] = []
        for rowId in rowIds where rowId != id {
            ids.append(rowId)
        }
        if ids != rowIds { rowIds = ids }
    }

    func reset() {
        rows = [:]
        markdown = [:]
        lastActivity = [:]
        lastStatus = [:]
        timedOut = []
        settled = [:]
        hidden = []
        if !rowIds.isEmpty { rowIds = [] }
    }

    private func markdownBlocks(id: String, text: String, isStreaming: Bool) -> [StreamingMarkdownBlock] {
        if text.isEmpty { return [] }
        if let existing = markdown[id] {
            existing.update(markdown: text, isStreaming: isStreaming)
            return existing.blocks
        }
        let created = StreamingMarkdownRenderState(markdown: text, isStreaming: isStreaming)
        markdown[id] = created
        return created.blocks
    }
}

struct MinutesEntryModel: Equatable, Identifiable {
    let id: String
    let text: String

    let owner: String
    let due: String
}

struct MinutesSectionModel: Equatable, Identifiable {
    let id: String
    let section: MinutesSection
    let entries: [MinutesEntryModel]
}

@MainActor
@Observable
final class MinutesModel {
    private(set) var summary: String = ""
    private(set) var sections: [MinutesSectionModel] = []
    private(set) var updatedAtMillis: Double = 0.0
    private(set) var hasContent: Bool = false

    init() {}

    func apply(_ snapshot: TranscriptMinutesSnapshotModel) {
        let nextSummary = snapshot.summary.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
        let nextSections = MinutesPolicy.sections(snapshot)
        if summary != nextSummary { summary = nextSummary }
        if sections != nextSections { sections = nextSections }
        if updatedAtMillis != snapshot.updatedAt { updatedAtMillis = snapshot.updatedAt }
        let content = snapshot.hasContent
        if hasContent != content { hasContent = content }
    }

    func reset() {
        apply(TranscriptMinutesSnapshotModel.empty())
    }
}

@MainActor
@Observable
final class TranscriptPresenter {

    private(set) var snapshot: TranscriptSnapshot = TranscriptSnapshot.initial

    private(set) var tab: TranscriptTab = TranscriptTab.transcript

    private(set) var announcement: TranscriptAnnouncement? = nil

    private(set) var askReturns = 0

    private(set) var feedbackState = MeetingShellFeedbackState(session: 0, token: FeedbackToken.baseline)

    let feed = TranscriptFeed()
    let ask = AskThread()
    let minutes = MinutesModel()
    let drafts = TranscriptDrafts()
    @ObservationIgnored let aiConsent: AIConsentPresenter

    @ObservationIgnored var onCommand: ((TranscriptCommand) -> Bool)? = nil
    @ObservationIgnored var now: () -> Double = { Date().timeIntervalSince1970 * 1000.0 }
    @ObservationIgnored var sleep: (Double) async -> Void = { millis in
        try? await Task.sleep(nanoseconds: UInt64(max(0.0, millis) * 1_000_000.0))
    }
    @ObservationIgnored private(set) var state: TranscriptState? = nil
    @ObservationIgnored private(set) var inputs = TranscriptInputs.make()

    @ObservationIgnored private(set) var callLog: [String] = []

    @ObservationIgnored private(set) var exportBytes = 0
    @ObservationIgnored private(set) var copyCount = 0
    @ObservationIgnored private(set) var isPanelOpen = false
    @ObservationIgnored private var stopPhase = StopPhase.idle
    @ObservationIgnored private var restartAsksForKey = false
    @ObservationIgnored private var stopPending = false
    @ObservationIgnored private var lastPhase = LiveNotesPhase.loading
    @ObservationIgnored private var lastRecap = RecapPhase.idle
    @ObservationIgnored private var failedTokenSession = -1
    @ObservationIgnored private var nextAnnouncementId = 0
    @ObservationIgnored private var askTimer: Task<Void, Never>? = nil

    init(aiConsent: AIConsentPresenter) {
        self.aiConsent = aiConsent
        aiConsent.onRoomChanged = { [weak self] in self?.refresh() }
    }

    var hasAskTimer: Bool { askTimer != nil }

    func bind(state next: TranscriptState) {
        self.state = next
        next.onPanelChanged = { [weak self] change in
            self?.stateChanged(change)
        }
        feed.reset()
        _ = next.feedEngine.drainChanges()
        next.localUserId = inputs.localUserId
        feed.setLocalUserId(inputs.localUserId, engine: next.feedEngine)
        feed.apply(TranscriptFeedChange.full(), engine: next.feedEngine)
        minutes.apply(next.minutes)
        syncAsk()
        lastPhase = next.phase
        refresh()
    }

    func apply(_ next: TranscriptInputs) {
        if next == inputs { return }
        let previous = inputs
        if previous.callSession != next.callSession && previous.callSession != 0 {
            resetCallLocal()
        }
        inputs = next
        if previous.localUserId != next.localUserId, let state = state {
            state.localUserId = next.localUserId
            feed.setLocalUserId(next.localUserId, engine: state.feedEngine)
        }
        if next.recap != lastRecap {
            switch next.recap {
            case .posting: announce(TranscriptAnnouncementKind.recapPosting)
            case .posted: announce(TranscriptAnnouncementKind.recapPosted)
            case .failed: announce(TranscriptAnnouncementKind.recapFailed)
            case .idle: break
            }
            lastRecap = next.recap
        }
        refresh()
    }

    func panelDidOpen(destination: PanelDestination) {
        isPanelOpen = true
        switch destination {
        case .transcriptMinutes:
            select(TranscriptTab.minutes)
        case .transcriptAsk:
            select(TranscriptTab.ask)
        case .transcriptLive:
            select(TranscriptTab.transcript)
        default:
            break
        }
        seedOptionsIfNeeded()
    }

    func panelDidClose() {
        isPanelOpen = false
        aiConsent.hostDidClose(AIConsentHost.transcript)
        drafts.clearKeys()
        if stopPhase == StopPhase.confirming || restartAsksForKey {
            if stopPhase == StopPhase.confirming { stopPhase = StopPhase.idle }
            restartAsksForKey = false
            refresh()
        }
    }

    func select(_ next: TranscriptTab) {
        let visible = snapshot.tabs.isEmpty ? next : TranscriptViewPolicy.visibleTab(next, tabs: snapshot.tabs)
        if visible != tab { tab = visible }
    }

    var restartOptions: TranscriptStartOptions? {
        let keys = snapshot.keys
        let picked = TranscriptKeyPolicy.restartProvider(last: snapshot.providerKind, picked: drafts.provider, keys: keys,
                                                         typed: drafts.typedKeys)
        guard TranscriptKeyPolicy.hasRequiredKeys(picked: picked, keys: keys, typed: drafts.typedKeys) else { return nil }
        return TranscriptKeyPolicy.options(picked: picked, assistantModel: drafts.assistantModel, keys: keys, typed: drafts.typedKeys)
    }

    var canRestart: Bool { snapshot.offersStart && snapshot.keys.isKnown }

    func restart(started: @escaping () -> Void = {}) {
        if !canRestart { return }
        if let options = restartOptions {
            start(options: options, started: started)
            return
        }
        restartAsksForKey = true
        refresh()
    }

    @discardableResult
    func start(options: TranscriptStartOptions, started: @escaping () -> Void = {}) -> Bool {
        guard snapshot.offersStart else { return false }
        let kind = snapshot.startKind
        guard aiConsent.allowsLiveNotes(options: options, host: AIConsentHost.transcript, proceed: { [weak self] in
            guard let self, self.snapshot.offersStart, self.snapshot.startKind == kind else { return }
            _ = self.dispatchStart(kind, options: options, started: started)
        }) else { return false }
        return dispatchStart(kind, options: options, started: started)
    }

    private func dispatchStart(_ kind: TranscriptStartKind, options: TranscriptStartOptions, started: () -> Void) -> Bool {
        let command = kind == TranscriptStartKind.takeover ? TranscriptCommandKind.takeover : TranscriptCommandKind.start
        let accepted = dispatch(TranscriptCommand.make(command, options: options))
        if accepted {
            drafts.clearKeys()
            started()
        }
        refresh()
        return accepted
    }

    func requestStop() {
        guard snapshot.canStop, stopPhase != StopPhase.stopping else { return }
        stopPhase = StopPhase.confirming
        refresh()
    }

    func cancelStop() {
        if stopPhase != StopPhase.confirming { return }
        stopPhase = StopPhase.idle
        refresh()
    }

    @discardableResult
    func confirmStop() -> Bool {
        guard stopPhase == StopPhase.confirming || stopPhase == StopPhase.failed else { return false }
        stopPending = true
        stopPhase = StopPhase.stopping
        let accepted = dispatch(TranscriptCommand.make(TranscriptCommandKind.stop))
        if !accepted {
            stopPending = false
            stopPhase = StopPhase.failed
        }
        refresh()
        return accepted
    }

    @discardableResult
    func pause() -> Bool {
        guard snapshot.canPause, snapshot.phase == LiveNotesPhase.live, !snapshot.controlsDisabled else { return false }
        return dispatch(TranscriptCommand.make(TranscriptCommandKind.pause))
    }

    @discardableResult
    func resume() -> Bool {
        guard snapshot.canPause, snapshot.phase == LiveNotesPhase.paused, !snapshot.controlsDisabled else { return false }
        return dispatch(TranscriptCommand.make(TranscriptCommandKind.resume))
    }

    @discardableResult
    func askQuestion(_ text: String) -> Bool {
        guard canSend(text) else { return false }
        let session = inputs.callSession
        let giveBack: () -> Void = { [weak self] in
            guard let self, self.inputs.callSession == session else { return }
            guard self.drafts.ask.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines).isEmpty else { return }
            self.drafts.ask = text
            self.askReturns += 1
        }
        let isAllowed = aiConsent.allowsTranscriptQuestion(qaModel: questionModel, host: AIConsentHost.transcript, proceed: { [weak self] in
            guard let self, self.inputs.callSession == session else { return }
            if !self.canSend(text) || !self.dispatchQuestion(text) { giveBack() }
        }, refused: giveBack)
        guard !isAllowed || dispatchQuestion(text) else { return false }
        drafts.ask = ""
        return true
    }

    private var questionModel: String { state?.sessionQaModel ?? TranscriptConfiguration.defaultAssistantModel }

    private func canSend(_ question: String) -> Bool {
        AskRowPolicy.canSend(question, canAsk: snapshot.canAsk, phase: snapshot.phase, link: snapshot.link)
    }

    private func dispatchQuestion(_ text: String) -> Bool {
        dispatch(TranscriptCommand.make(TranscriptCommandKind.ask, text: text.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)))
    }

    @discardableResult
    func retryAsk(rowId: String) -> Bool {
        let row = ask.row(rowId)
        guard AskRowPolicy.offersRetry(row.state, phase: snapshot.phase), !row.question.isEmpty else { return false }
        guard canSend(row.question) else { return false }
        guard aiConsent.allowsTranscriptQuestion(qaModel: questionModel, host: AIConsentHost.transcript, key: "retry:" + rowId,
                                                 proceed: { [weak self] in
            _ = self?.retryAsk(rowId: rowId)
        }) else { return false }
        let accepted = dispatchQuestion(row.question)
        if accepted { ask.hide(rowId) }
        return accepted
    }

    @discardableResult
    func refreshMinutes() -> Bool {
        guard snapshot.canRefreshMinutes else { return false }
        return dispatch(TranscriptCommand.make(TranscriptCommandKind.refreshMinutes))
    }

    @discardableResult
    func retryConnection() -> Bool {
        dispatch(TranscriptCommand.make(TranscriptCommandKind.retryConnection))
    }

    @discardableResult
    func postRecapToChat() -> Bool {
        guard snapshot.offersRecapToChat, snapshot.recap != RecapPhase.posting else { return false }
        guard aiConsent.allowsAssistant(host: AIConsentHost.transcript, key: AIConsentPresenter.recapKey, proceed: { [weak self] in
            _ = self?.postRecapToChat()
        }) else { return false }
        return dispatch(TranscriptCommand.make(TranscriptCommandKind.postRecap))
    }

    func exportSnapshot(labels: TranscriptExportLabels) -> TranscriptExportSnapshot {
        TranscriptExportSnapshot(fileName: TranscriptExportPolicy.fileName(roomId: inputs.roomId),
                                 finals: state?.feedEngine.finals ?? [],
                                 minutes: state?.minutes ?? TranscriptMinutesSnapshotModel.empty(), labels: labels)
    }

    func recordExport(byteCount: Int, callSession: Int) {
        guard inputs.callSession == callSession else { return }
        exportBytes = byteCount
    }

    func exportFile(labels: TranscriptExportLabels, timeLabel: (Double) -> String) -> TranscriptExportFile {
        let content = documentText(labels: labels, timeLabel: timeLabel)
        let bytes = TranscriptExportPolicy.byteCount(content)
        exportBytes = bytes
        return TranscriptExportFile(fileName: TranscriptExportPolicy.fileName(roomId: inputs.roomId), content: content, byteCount: bytes)
    }

    func copyText(labels: TranscriptExportLabels, timeLabel: (Double) -> String) -> String {
        documentText(labels: labels, timeLabel: timeLabel)
    }

    func noteCopied() {
        copyCount += 1
        announce(TranscriptAnnouncementKind.copied)
    }

    func reset() {
        resetCallLocal()
        inputs = TranscriptInputs.make()
        feed.reset()
        ask.reset()
        minutes.reset()
        if let state = state {
            feed.apply(TranscriptFeedChange.full(), engine: state.feedEngine)
            minutes.apply(state.minutes)
        }
        refresh()
    }

    func callsReadout() -> String {
        callLog.isEmpty ? "none" : callLog.joined(separator: ",")
    }

    private func dispatch(_ command: TranscriptCommand) -> Bool {
        callLog.append(command.kind.rawValue)
        guard let handler = onCommand else { return false }
        return handler(command)
    }

    private func documentText(labels: TranscriptExportLabels, timeLabel: (Double) -> String) -> String {
        guard let state = state else {
            return TranscriptExportPolicy.markdown(finals: [], minutes: TranscriptMinutesSnapshotModel.empty(), labels: labels,
                                                   timeLabel: timeLabel)
        }
        return TranscriptExportPolicy.markdown(finals: state.feedEngine.finals, minutes: state.minutes, labels: labels,
                                               timeLabel: timeLabel)
    }

    private func stateChanged(_ change: TranscriptPanelChange) {
        guard let state = state else { return }
        switch change {
        case .session:
            refresh()
        case .rows:
            feed.apply(state.feedEngine.drainChanges(), engine: state.feedEngine)
        case .minutes:
            minutes.apply(state.minutes)
            refresh()
        case .ask:
            syncAsk()
        }
    }

    private func syncAsk() {
        guard let state = state else { return }
        let completed = ask.sync(messages: state.qaMessages, unsent: state.unsentQuestionIds, nowMillis: now())
        if !completed.isEmpty { announce(TranscriptAnnouncementKind.answerReady) }
        armAskTimer()
    }

    private func armAskTimer() {
        askTimer?.cancel()
        askTimer = nil
        let deadline = ask.nextDeadline
        if deadline <= 0.0 { return }
        let wait = max(0.0, deadline - now())
        let delay = sleep
        askTimer = Task { @MainActor [weak self] in
            await delay(wait)
            if Task.isCancelled { return }
            guard let self = self else { return }
            self.askTimer = nil
            self.expireAskRows()
        }
    }

    func expireAskRows() {
        ask.settleExpired(nowMillis: now())
        armAskTimer()
    }

    private func seedOptionsIfNeeded() {
        if drafts.didSeedOptions { return }
        drafts.didSeedOptions = true
        let current = snapshot
        drafts.provider = current.keys.provider(picked: current.providerKind)
        drafts.assistantModel = TranscriptConfiguration.normalizedAssistantModel(current.assistantModel)
        drafts.optionsExpanded = TranscriptKeyPolicy.optionsStartExpanded(
            TranscriptKeyPolicy.coverage(picked: drafts.provider, keys: current.keys))
    }

    private func resetCallLocal() {
        drafts.reset()
        stopPhase = StopPhase.idle
        stopPending = false
        restartAsksForKey = false
        lastRecap = RecapPhase.idle
        failedTokenSession = -1
        askTimer?.cancel()
        askTimer = nil
        if tab != TranscriptTab.transcript { tab = TranscriptTab.transcript }
        if announcement != nil { announcement = nil }
    }

    private func announce(_ kind: TranscriptAnnouncementKind) {
        nextAnnouncementId += 1
        announcement = TranscriptAnnouncement(id: nextAnnouncementId, kind: kind)
    }

    private func advanceFeedback(_ kind: FeedbackKind) {
        feedbackState = MeetingShellFeedbackState(session: inputs.callSession,
                                                  token: FeedbackToken(sequence: feedbackState.token.sequence + 1, kind: kind))
    }

    private func refresh() {
        guard let state = state else { return }
        let phase = state.phase
        let link = state.link
        let issue = state.issue
        let provider = TranscriptConfiguration.provider(for: state.sessionTranscriptModel)
        let canStop = TranscriptViewPolicy.canStop(isAllowed: state.canStop, phase: phase)
        let canPause = TranscriptViewPolicy.canPause(canStop: canStop, phase: phase)
        let keys = TranscriptKeys.make(isKnown: state.providerKeyAvailabilityKnown && aiConsent.knowsRoom,
                                       workerHasOpenAI: state.globalOpenAIKeyAvailable, workerHasSarvam: state.globalSarvamKeyAvailable,
                                       room: aiConsent.room,
                                       qaModel: TranscriptConfiguration.normalizedAssistantModel(state.sessionQaModel))
        let coverage = TranscriptKeyPolicy.coverage(picked: provider, keys: keys)
        let offersStart = TranscriptViewPolicy.offersStart(phase: phase, canStart: state.canStart, canTakeover: state.canTakeover,
                                                           relay: state.relay)
        let isRestarting = phase == LiveNotesPhase.starting || (phase == LiveNotesPhase.ended && offersStart)
        if !isRestarting { restartAsksForKey = false }
        let body = TranscriptViewPolicy.body(phase: phase, relay: state.relay, hasContent: state.hasContent && !restartAsksForKey)
        let tabs = TranscriptViewPolicy.tabs(body: body, phase: phase, canAsk: state.canAsk, hasQuestions: !ask.isEmpty)
        let status = TranscriptViewPolicy.status(phase: phase, link: link)
        let isViewOnly = TranscriptViewPolicy.isViewOnly(capabilitiesKnown: state.capabilitiesKnown, canStart: state.canStart,
                                                         canTakeover: state.canTakeover, canStop: canStop)
        let startKind = TranscriptViewPolicy.startKind(phase: phase)

        let nextStop = TranscriptStopPolicy.next(pending: stopPending, current: stopPhase, phase: phase, issue: issue)
        if stopPending && (nextStop == StopPhase.idle || nextStop == StopPhase.failed) { stopPending = false }
        stopPhase = nextStop
        let minutesUpdating = MinutesPolicy.isUpdating(state.minutesStatus)
        let candidate = TranscriptSnapshot(
            revision: snapshot.revision, phase: phase, link: link, reconnectAttempt: state.failedAttempts, issue: issue,
            issueServerText: state.issueServerText, canStart: state.canStart, canTakeover: state.canTakeover, canStop: canStop,
            canPause: canPause, canAsk: state.canAsk, isViewOnly: isViewOnly, controllerName: state.controllerName ?? "",
            provider: provider.rawValue, assistantModel: state.sessionQaModel, coverage: coverage,
            needsProviderKey: TranscriptKeyPolicy.needsProviderKey(picked: provider, keys: keys),
            needsAssistantKey: TranscriptKeyPolicy.needsAssistantKey(picked: provider, keys: keys),
            keys: keys, stop: stopPhase, tabs: tabs,
            hasContent: state.hasContent, minutesUpdatedAtMillis: state.minutes.updatedAt, minutesUpdating: minutesUpdating,
            canRefreshMinutes: MinutesPolicy.canRefresh(canAsk: state.canAsk, phase: phase),
            offersRecapToChat: RecapPolicy.offersRecap(canPostToChat: inputs.canPostToChat, phase: phase, hasContent: state.hasContent),
            recap: inputs.recap,
            catchUpMinutes: CatchUpPolicy.minutes(phase: phase, sessionStartedAtMillis: state.sessionStartedAtMillis,
                                                  joinedAtMillis: inputs.joinedAtMillis, isAttendee: inputs.isAttendee),
            relay: state.relay, body: body, status: status,
            host: TranscriptViewPolicy.host(phase: phase, controllerName: state.controllerName ?? "",
                                            controllerUserId: state.controllerUserId, localUserId: inputs.localUserId),
            startKind: startKind, blurb: TranscriptViewPolicy.blurb(kind: startKind, coverage: coverage, isViewOnly: isViewOnly),
            offersStart: offersStart,
            controlsDisabled: TranscriptViewPolicy.controlsDisabled(status: status, stop: stopPhase))
        if candidate != snapshot {
            snapshot = candidate.withRevision(snapshot.revision + 1)
        }

        if !tabs.isEmpty {
            let visible = TranscriptViewPolicy.visibleTab(tab, tabs: tabs)
            if visible != tab { tab = visible }
        }

        if phase != lastPhase {
            if let kind = TranscriptAnnouncementPolicy.transition(from: lastPhase, to: phase) { announce(kind) }
            lastPhase = phase
        }
        if issue == TranscriptIssue.server {
            if ask.settlePending(errorText: state.issueServerText) { armAskTimer() }
        } else if phase == LiveNotesPhase.ended || (link != TranscriptLink.connected && phase != LiveNotesPhase.loading) {
            if ask.settlePending(errorText: "") { armAskTimer() }
        }

        if (phase == LiveNotesPhase.unavailable || issue == TranscriptIssue.relayFailed) && failedTokenSession != inputs.callSession {
            failedTokenSession = inputs.callSession
            advanceFeedback(FeedbackKind.liveNotesFailed)
        }
    }
}
