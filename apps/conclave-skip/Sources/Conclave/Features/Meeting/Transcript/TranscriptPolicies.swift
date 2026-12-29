import Foundation

enum KeyCoverage: String, CaseIterable, Equatable {
    case unknown, covered, sarvamNeedsOpenAI, needsKeys
}

enum TranscriptTab: String, CaseIterable, Equatable {
    case transcript, ask, minutes
}

enum StopPhase: String, CaseIterable, Equatable {
    case idle, confirming, stopping, failed
}

enum RecapPhase: String, CaseIterable, Equatable {
    case idle, posting, posted, failed
}

enum TranscriptBody: String, CaseIterable, Equatable {

    case loading

    case startCard

    case relayUnavailable

    case unavailable

    case content
}

enum TranscriptStatusKind: String, CaseIterable, Equatable {
    case none, starting, live, paused, stopping, reconnecting, ended
}

enum TranscriptHostKind: String, CaseIterable, Equatable {
    case none, you, named, following
}

enum TranscriptStartKind: String, CaseIterable, Equatable {
    case start, takeover
}

enum TranscriptBlurb: String, CaseIterable, Equatable {
    case turnOn, takeoverCovered, takeoverBringKey, viewOnly
}

enum AskRowState: String, CaseIterable, Equatable {
    case thinking, streaming, done, error, notSent, timedOut
}

enum MinutesSection: String, CaseIterable, Equatable {
    case summary, topics, decisions, actionItems, openQuestions, followUps
}

enum MinutesEmptyKind: String, CaseIterable, Equatable {
    case none, buildAsYouTalk, cooking
}

enum MinutesStatusKind: String, CaseIterable, Equatable {
    case automatic, updating, updated
}

enum TranscriptAnnouncementKind: String, CaseIterable, Equatable {
    case started, paused, stopped, copied, recapPosting, recapPosted, recapFailed, answerReady
}

struct TranscriptAnnouncement: Equatable {
    let id: Int
    let kind: TranscriptAnnouncementKind
}

struct TranscriptKeys: Equatable {
    let isKnown: Bool
    let openAICovered: Bool
    let sarvamCovered: Bool
    let roomTranscriptModel: String
    let textNeedsOpenAI: Bool

    static let unknown = TranscriptKeys(isKnown: false, openAICovered: false, sarvamCovered: false, roomTranscriptModel: "",
                                        textNeedsOpenAI: true)

    static func make(isKnown: Bool, workerHasOpenAI: Bool, workerHasSarvam: Bool, room: RoomAIState?, qaModel: String) -> TranscriptKeys {
        guard isKnown, let room else { return unknown }
        return TranscriptKeys(isKnown: true, openAICovered: workerHasOpenAI || room.hasKey(TranscriptProvider.openAI),
                              sarvamCovered: workerHasSarvam || room.hasKey(TranscriptProvider.sarvam),
                              roomTranscriptModel: room.features?.transcription?.model ?? "",
                              textNeedsOpenAI: AIProviderPolicy.notesText(room: room, qaModel: qaModel).contains(AIProviderPolicy.openAI))
    }

    var roomPicksProvider: Bool { !roomTranscriptModel.isEmpty }

    func provider(picked: TranscriptProvider) -> TranscriptProvider {
        roomPicksProvider ? TranscriptConfiguration.provider(for: roomTranscriptModel) : picked
    }
}

struct TranscriptTypedKeys: Equatable {
    let openAI: String
    let sarvam: String

    static let none = TranscriptTypedKeys(openAI: "", sarvam: "")

    func key(_ provider: TranscriptProvider) -> String { provider == TranscriptProvider.sarvam ? sarvam : openAI }

    func typing(_ text: String, provider: TranscriptProvider) -> TranscriptTypedKeys {
        provider == TranscriptProvider.sarvam ? TranscriptTypedKeys(openAI: openAI, sarvam: text)
            : TranscriptTypedKeys(openAI: text, sarvam: sarvam)
    }

    func hasKey(_ provider: TranscriptProvider) -> Bool {
        !key(provider).trimmingCharacters(in: CharacterSet.whitespacesAndNewlines).isEmpty
    }
}

enum TranscriptKeyPolicy {
    static func needsProviderKey(picked: TranscriptProvider, keys: TranscriptKeys) -> Bool {
        if !keys.isKnown { return false }
        return keys.provider(picked: picked) == TranscriptProvider.sarvam ? !keys.sarvamCovered : !keys.openAICovered
    }

    static func needsAssistantKey(picked: TranscriptProvider, keys: TranscriptKeys) -> Bool {
        keys.isKnown && keys.provider(picked: picked) == TranscriptProvider.sarvam && keys.textNeedsOpenAI && !keys.openAICovered
    }

    static func coverage(picked: TranscriptProvider, keys: TranscriptKeys) -> KeyCoverage {
        if !keys.isKnown { return KeyCoverage.unknown }
        let needsProvider = needsProviderKey(picked: picked, keys: keys)
        if !needsProvider && !needsAssistantKey(picked: picked, keys: keys) { return KeyCoverage.covered }
        return needsProvider ? KeyCoverage.needsKeys : KeyCoverage.sarvamNeedsOpenAI
    }

    static func hasRequiredKeys(picked: TranscriptProvider, keys: TranscriptKeys, typed: TranscriptTypedKeys) -> Bool {
        if !keys.isKnown { return false }
        let providerOK = !needsProviderKey(picked: picked, keys: keys) || typed.hasKey(keys.provider(picked: picked))
        let assistantOK = !needsAssistantKey(picked: picked, keys: keys) || typed.hasKey(TranscriptProvider.openAI)
        return providerOK && assistantOK
    }

    static func restartProvider(last: TranscriptProvider, picked: TranscriptProvider, keys: TranscriptKeys,
                                typed: TranscriptTypedKeys) -> TranscriptProvider {
        hasRequiredKeys(picked: last, keys: keys, typed: typed) ? last : picked
    }

    static func optionsStartExpanded(_ coverage: KeyCoverage) -> Bool {
        coverage == KeyCoverage.needsKeys || coverage == KeyCoverage.sarvamNeedsOpenAI
    }

    static func options(picked: TranscriptProvider, assistantModel: String, keys: TranscriptKeys,
                        typed: TranscriptTypedKeys) -> TranscriptStartOptions {
        let provider = keys.provider(picked: picked)
        return TranscriptStartOptions(apiKey: needsProviderKey(picked: picked, keys: keys) ? typed.key(provider) : nil,
                                      assistantApiKey: needsAssistantKey(picked: picked, keys: keys) ? typed.openAI : nil,
                                      transcriptModel: provider.transcriptModel, qaModel: assistantModel)
    }
}

enum TranscriptViewPolicy {
    static func body(phase: LiveNotesPhase, relay: RelayAvailability, hasContent: Bool) -> TranscriptBody {
        switch phase {
        case .loading:
            return TranscriptBody.loading
        case .unavailable:
            return TranscriptBody.unavailable
        case .idle, .takeoverNeeded:
            return startBody(relay)
        case .ended:
            return hasContent ? TranscriptBody.content : startBody(relay)
        case .starting, .live, .paused, .stopping:
            return TranscriptBody.content
        }
    }

    private static func startBody(_ relay: RelayAvailability) -> TranscriptBody {
        relay == RelayAvailability.unavailable ? TranscriptBody.relayUnavailable : TranscriptBody.startCard
    }

    static func tabs(body: TranscriptBody, phase: LiveNotesPhase, canAsk: Bool, hasQuestions: Bool) -> [TranscriptTab] {
        if body != TranscriptBody.content { return [] }
        if canAsk && (phase != LiveNotesPhase.ended || hasQuestions) { return [TranscriptTab.transcript, TranscriptTab.ask, TranscriptTab.minutes] }
        return [TranscriptTab.transcript, TranscriptTab.minutes]
    }

    static func visibleTab(_ tab: TranscriptTab, tabs: [TranscriptTab]) -> TranscriptTab {
        if tabs.contains(tab) { return tab }
        return TranscriptTab.transcript
    }

    static func status(phase: LiveNotesPhase, link: TranscriptLink) -> TranscriptStatusKind {
        let running = phase == LiveNotesPhase.starting || phase == LiveNotesPhase.live || phase == LiveNotesPhase.paused
            || phase == LiveNotesPhase.stopping
        if running && link != TranscriptLink.connected { return TranscriptStatusKind.reconnecting }
        switch phase {
        case .starting: return TranscriptStatusKind.starting
        case .live: return TranscriptStatusKind.live
        case .paused: return TranscriptStatusKind.paused
        case .stopping: return TranscriptStatusKind.stopping
        case .ended: return TranscriptStatusKind.ended
        case .loading, .idle, .takeoverNeeded, .unavailable: return TranscriptStatusKind.none
        }
    }

    static func host(phase: LiveNotesPhase, controllerName: String, controllerUserId: String, localUserId: String) -> TranscriptHostKind {
        let running = phase == LiveNotesPhase.starting || phase == LiveNotesPhase.live || phase == LiveNotesPhase.paused
            || phase == LiveNotesPhase.stopping
        if !running { return TranscriptHostKind.none }
        if !controllerUserId.isEmpty && controllerUserId == localUserId { return TranscriptHostKind.you }
        if !controllerName.isEmpty { return TranscriptHostKind.named }
        return TranscriptHostKind.following
    }

    static func canStop(isAllowed: Bool, phase: LiveNotesPhase) -> Bool {
        let running = phase == LiveNotesPhase.starting || phase == LiveNotesPhase.live || phase == LiveNotesPhase.paused
        return running && isAllowed
    }

    static func canPause(canStop: Bool, phase: LiveNotesPhase) -> Bool {
        canStop && (phase == LiveNotesPhase.live || phase == LiveNotesPhase.paused)
    }

    static func isViewOnly(capabilitiesKnown: Bool, canStart: Bool, canTakeover: Bool, canStop: Bool) -> Bool {
        capabilitiesKnown && !canStart && !canTakeover && !canStop
    }

    static func startKind(phase: LiveNotesPhase) -> TranscriptStartKind {
        phase == LiveNotesPhase.takeoverNeeded ? TranscriptStartKind.takeover : TranscriptStartKind.start
    }

    static func blurb(kind: TranscriptStartKind, coverage: KeyCoverage, isViewOnly: Bool) -> TranscriptBlurb {
        if isViewOnly { return TranscriptBlurb.viewOnly }
        if kind == TranscriptStartKind.start { return TranscriptBlurb.turnOn }
        return coverage == KeyCoverage.covered ? TranscriptBlurb.takeoverCovered : TranscriptBlurb.takeoverBringKey
    }

    static func offersStart(phase: LiveNotesPhase, canStart: Bool, canTakeover: Bool, relay: RelayAvailability) -> Bool {
        if phase == LiveNotesPhase.takeoverNeeded {
            return canTakeover && relay != RelayAvailability.unavailable
        }
        return LiveNotesStartPolicy.offersStart(canStart: canStart, relay: relay, phase: phase)
    }

    static func controlsDisabled(status: TranscriptStatusKind, stop: StopPhase) -> Bool {
        status == TranscriptStatusKind.reconnecting || status == TranscriptStatusKind.stopping || stop == StopPhase.stopping
    }

    static func showsAskComposer(tab: TranscriptTab, canAsk: Bool, phase: LiveNotesPhase) -> Bool {
        tab == TranscriptTab.ask && canAsk && phase != LiveNotesPhase.ended
    }

    static func showsStartBar(body: TranscriptBody, offersStart: Bool) -> Bool {
        body == TranscriptBody.startCard && offersStart
    }

    static func menuEnabled(hasContent: Bool, canStop: Bool, offersRecap: Bool) -> Bool {
        hasContent || canStop || offersRecap
    }
}

enum TranscriptAnnouncementPolicy {
    static func transition(from previous: LiveNotesPhase, to next: LiveNotesPhase) -> TranscriptAnnouncementKind? {
        if previous == next { return nil }
        if next == LiveNotesPhase.live && (previous == LiveNotesPhase.starting || previous == LiveNotesPhase.idle
            || previous == LiveNotesPhase.takeoverNeeded || previous == LiveNotesPhase.ended) {
            return TranscriptAnnouncementKind.started
        }
        if next == LiveNotesPhase.paused && previous == LiveNotesPhase.live { return TranscriptAnnouncementKind.paused }
        if (next == LiveNotesPhase.ended || next == LiveNotesPhase.idle)
            && (previous == LiveNotesPhase.live || previous == LiveNotesPhase.paused || previous == LiveNotesPhase.stopping) {
            return TranscriptAnnouncementKind.stopped
        }
        return nil
    }
}

enum TranscriptStopPolicy {
    static func next(pending: Bool, current: StopPhase, phase: LiveNotesPhase, issue: TranscriptIssue) -> StopPhase {
        if !pending { return current == StopPhase.stopping ? StopPhase.idle : current }
        if phase == LiveNotesPhase.ended || phase == LiveNotesPhase.idle { return StopPhase.idle }
        if phase == LiveNotesPhase.stopping { return StopPhase.stopping }
        return StopPhase.failed
    }

}

enum AskRowPolicy {
    static let timeoutMillis = 30_000.0

    static func state(status: TranscriptQAStatus, answer: String, isUnsent: Bool, isTimedOut: Bool, settledError: Bool) -> AskRowState {
        if isUnsent { return AskRowState.notSent }
        switch status {
        case .done:
            return AskRowState.done
        case .error:
            return AskRowState.error
        case .streaming:
            if settledError { return AskRowState.error }
            if isTimedOut { return AskRowState.timedOut }
            return answer.isEmpty ? AskRowState.thinking : AskRowState.streaming
        }
    }

    static func isPending(_ state: AskRowState) -> Bool {
        state == AskRowState.thinking || state == AskRowState.streaming
    }

    static func offersRetry(_ state: AskRowState, phase: LiveNotesPhase) -> Bool {
        phase != LiveNotesPhase.ended && (state == AskRowState.error || state == AskRowState.notSent || state == AskRowState.timedOut)
    }

    static func canSend(_ draft: String, canAsk: Bool, phase: LiveNotesPhase, link: TranscriptLink) -> Bool {
        if !canAsk || phase == LiveNotesPhase.ended || link != TranscriptLink.connected { return false }
        return !draft.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines).isEmpty
    }
}

enum TranscriptFollowPolicy {
    static let latestSlop = 32.0
    static let farFromLatest = 1_000_000.0

    static func distanceFromLatest(offset: Double, viewport: Double, content: Double, leadingInset: Double,
                                   trailingInset: Double) -> Double {
        let minOffset = -leadingInset
        let maxOffset = content + trailingInset - viewport
        if maxOffset <= minOffset { return 0.0 }
        return max(0.0, maxOffset - offset)
    }

    static func isAtLatest(distanceFromLatest: Double) -> Bool {
        distanceFromLatest <= latestSlop
    }

    static func showsJumpToLatest(rowCount: Int, distanceFromLatest: Double) -> Bool {
        rowCount > 0 && !isAtLatest(distanceFromLatest: distanceFromLatest)
    }

    static func reversedListDistance(firstVisibleIndex: Int, firstVisibleOffset: Double) -> Double {
        if firstVisibleIndex > 0 { return farFromLatest }
        return max(0.0, firstVisibleOffset)
    }
}

enum MinutesAgeKind: String, CaseIterable, Equatable {
    case justNow, minutes, hours
}

struct MinutesAge: Equatable {
    let kind: MinutesAgeKind
    let count: Int
}

enum MinutesAgePolicy {
    static let tickMillis = 15_000.0

    static func age(updatedAtMillis: Double, nowMillis: Double) -> MinutesAge {
        let elapsed = max(0.0, nowMillis - updatedAtMillis)
        let minutes = Int(elapsed / 60_000.0)
        if minutes < 1 { return MinutesAge(kind: MinutesAgeKind.justNow, count: 0) }
        if minutes < 60 { return MinutesAge(kind: MinutesAgeKind.minutes, count: minutes) }
        return MinutesAge(kind: MinutesAgeKind.hours, count: minutes / 60)
    }
}

enum MinutesPolicy {
    static func emptyKind(phase: LiveNotesPhase, hasContent: Bool) -> MinutesEmptyKind {
        if hasContent { return MinutesEmptyKind.none }
        let running = phase == LiveNotesPhase.starting || phase == LiveNotesPhase.live || phase == LiveNotesPhase.paused
        return running ? MinutesEmptyKind.cooking : MinutesEmptyKind.buildAsYouTalk
    }

    static func statusKind(updating: Bool, updatedAtMillis: Double) -> MinutesStatusKind {
        if updating { return MinutesStatusKind.updating }
        return updatedAtMillis > 0 ? MinutesStatusKind.updated : MinutesStatusKind.automatic
    }

    static func showsStatusText(_ kind: MinutesStatusKind, hasContent: Bool) -> Bool {
        kind != MinutesStatusKind.automatic || hasContent
    }

    static func canRefresh(canAsk: Bool, phase: LiveNotesPhase) -> Bool {
        canAsk && (phase == LiveNotesPhase.live || phase == LiveNotesPhase.paused)
    }

    static func isUpdating(_ status: TranscriptMinutesStatus) -> Bool {
        status == TranscriptMinutesStatus.generating || status == TranscriptMinutesStatus.pending
    }

    static func sections(_ minutes: TranscriptMinutesSnapshotModel) -> [MinutesSectionModel] {
        var result: [MinutesSectionModel] = []
        append(MinutesSection.topics, minutes.topics, to: &result)
        append(MinutesSection.decisions, minutes.decisions, to: &result)
        append(MinutesSection.actionItems, minutes.actionItems, to: &result)
        append(MinutesSection.openQuestions, minutes.openQuestions, to: &result)
        append(MinutesSection.followUps, minutes.followUps, to: &result)
        return result
    }

    private static func append(_ section: MinutesSection, _ entries: [TranscriptMinutesEntryModel], to result: inout [MinutesSectionModel]) {
        if entries.isEmpty { return }
        var models: [MinutesEntryModel] = []
        for entry in entries {
            models.append(MinutesEntryModel(id: section.rawValue + ":" + entry.id, text: entry.text,
                                            owner: trimmed(entry.owner), due: trimmed(entry.due)))
        }
        result.append(MinutesSectionModel(id: section.rawValue, section: section, entries: models))
    }

    private static func trimmed(_ value: String?) -> String {
        guard let value = value else { return "" }
        return value.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
    }
}

struct TranscriptExportLabels: Equatable {

    let title: String
    let summary: String
    let topics: String
    let decisions: String
    let actionItems: String
    let openQuestions: String
    let followUps: String
    let transcript: String

    let speaker: String

    func heading(_ section: MinutesSection) -> String {
        switch section {
        case .summary: return summary
        case .topics: return topics
        case .decisions: return decisions
        case .actionItems: return actionItems
        case .openQuestions: return openQuestions
        case .followUps: return followUps
        }
    }
}

struct TranscriptExportFile: Equatable {
    let fileName: String
    let content: String
    let byteCount: Int
}

enum TranscriptExportPolicy {
    static let safeCharacters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_"

    static func fileName(roomId: String) -> String {
        var room = ""
        for character in roomId.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines) {
            let piece = String(character)
            room += safeCharacters.contains(piece) ? piece : "-"
        }
        if room.isEmpty { room = "meeting" }
        return "conclave-" + room + "-transcript.md"
    }

    static func markdown(finals: [TranscriptSegmentModel], minutes: TranscriptMinutesSnapshotModel, labels: TranscriptExportLabels,
                         timeLabel: (Double) -> String) -> String {
        var lines: [String] = ["# " + labels.title, ""]
        let summary = minutes.summary.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
        if !summary.isEmpty {
            lines.append("## " + labels.summary)
            lines.append("")
            lines.append(summary)
            lines.append("")
        }
        for section in MinutesPolicy.sections(minutes) {
            lines.append("## " + labels.heading(section.section))
            lines.append("")
            for entry in section.entries {
                var metadata: [String] = []
                if !entry.owner.isEmpty { metadata.append(entry.owner) }
                if !entry.due.isEmpty { metadata.append(entry.due) }
                let suffix = metadata.isEmpty ? "" : " (" + metadata.joined(separator: " - ") + ")"
                lines.append("- " + entry.text + suffix)
            }
            lines.append("")
        }
        lines.append("## " + labels.transcript)
        lines.append("")
        for segment in finals where segment.isFinal {
            let text = segment.text.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
            if text.isEmpty { continue }
            let trimmedName = segment.speakerDisplayName.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
            let speaker = trimmedName.isEmpty ? labels.speaker : trimmedName
            lines.append("- " + timeLabel(segment.startMs) + " " + speaker + ": " + text)
        }
        return lines.joined(separator: "\n")
    }

    static func byteCount(_ content: String) -> Int {
        content.data(using: String.Encoding.utf8)?.count ?? content.count
    }
}

struct TranscriptExportSnapshot {
    let fileName: String
    let finals: [TranscriptSegmentModel]
    let minutes: TranscriptMinutesSnapshotModel
    let labels: TranscriptExportLabels

    func file(timeLabel: (Double) -> String) -> TranscriptExportFile {
        let content = TranscriptExportPolicy.markdown(finals: finals, minutes: minutes, labels: labels, timeLabel: timeLabel)
        return TranscriptExportFile(fileName: fileName, content: content, byteCount: TranscriptExportPolicy.byteCount(content))
    }
}

#if !SKIP
extension TranscriptExportLabels: Sendable {}
extension TranscriptExportFile: Sendable {}
extension TranscriptExportSnapshot: Sendable {}
extension TranscriptExportSnapshot {
    func data(timeLabel: (Double) -> String) -> Data {
        Data(TranscriptExportPolicy.markdown(finals: finals, minutes: minutes, labels: labels, timeLabel: timeLabel).utf8)
    }
}
#endif
