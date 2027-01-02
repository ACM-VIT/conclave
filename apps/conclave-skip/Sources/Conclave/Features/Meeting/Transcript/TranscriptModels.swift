import Foundation
import Observation
#if os(iOS) && !SKIP
import UIKit
#endif

enum LiveNotesPhase: String, CaseIterable, Equatable {
    case loading, idle, starting, live, paused, stopping, takeoverNeeded, ended, unavailable
}

enum TranscriptLink: String, CaseIterable, Equatable {
    case connected, reconnecting, failed
}

enum TranscriptIssue: String, CaseIterable, Equatable {
    case none, noPermission, controlsReconnecting, relayFailed, server
}

enum RelayAvailability: String, CaseIterable, Equatable {
    case unknown, available, unavailable
}

struct NotesIdentity: Equatable {
    let roomId: String
    let startedAtMillis: Double
}

enum NotesOnPhone: Equatable {
    case none
    case running(NotesIdentity)
    case ended(NotesIdentity)

    var identity: NotesIdentity? {
        switch self {
        case .none: return nil
        case .running(let notes): return notes
        case .ended(let notes): return notes
        }
    }

    var isRunning: Bool {
        if case .running = self { return true }
        return false
    }

    var hasEnded: Bool {
        if case .ended = self { return true }
        return false
    }

    func areSameNotes(as earlier: NotesOnPhone) -> Bool {
        if identity != earlier.identity { return false }
        return !(isRunning && earlier.hasEnded && identity?.startedAtMillis == 0.0)
    }

    func following(roomId: String, status: String, startedAtMillis: Double?) -> NotesOnPhone {
        if status != "idle" {
            let runningSince = isRunning ? identity?.startedAtMillis : nil
            return NotesOnPhone.running(NotesIdentity(roomId: roomId, startedAtMillis: startedAtMillis ?? runningSince ?? 0.0))
        }
        guard let known = identity, known.roomId == roomId else { return NotesOnPhone.none }
        return NotesOnPhone.ended(known)
    }
}

enum LiveNotesPolicy {

    static func stageState(phase: LiveNotesPhase, link: TranscriptLink, issue: TranscriptIssue, isInUse: Bool) -> LiveNotesState {
        let isCutOff = phase == LiveNotesPhase.unavailable || link == TranscriptLink.failed
        if phase == LiveNotesPhase.takeoverNeeded || issue != TranscriptIssue.none || (isCutOff && isInUse) {
            return LiveNotesState.needsAttention
        }
        switch phase {
        case .loading, .idle, .ended, .unavailable:
            return LiveNotesState.off
        case .starting:
            return LiveNotesState.starting
        case .live, .stopping:
            return LiveNotesState.live
        case .paused:
            return LiveNotesState.paused
        case .takeoverNeeded:
            return LiveNotesState.needsAttention
        }
    }
}

enum TranscriptPhasePolicy {

    static let maxFailedAttempts = 8

    static func phase(sessionStatus: String, hasSnapshot: Bool, failedAttempts: Int, sawSession: Bool) -> LiveNotesPhase {
        if failedAttempts >= maxFailedAttempts { return LiveNotesPhase.unavailable }
        if !hasSnapshot { return LiveNotesPhase.loading }
        switch sessionStatus {
        case "starting": return LiveNotesPhase.starting
        case "live": return LiveNotesPhase.live
        case "paused": return LiveNotesPhase.paused
        case "stopping": return LiveNotesPhase.stopping
        case "takeover_needed": return LiveNotesPhase.takeoverNeeded
        default: return sawSession ? LiveNotesPhase.ended : LiveNotesPhase.idle
        }
    }

    static func link(connectionStatus: TranscriptConnectionStatus, failedAttempts: Int) -> TranscriptLink {
        if failedAttempts >= maxFailedAttempts { return TranscriptLink.failed }
        switch connectionStatus {
        case .connected: return TranscriptLink.connected
        case .error: return TranscriptLink.failed
        case .connecting, .idle: return TranscriptLink.reconnecting
        }
    }

    static func isRunning(_ sessionStatus: String) -> Bool {
        sessionStatus == "starting" || sessionStatus == "live" || sessionStatus == "paused" || sessionStatus == "stopping"
    }
}

enum CatchUpPolicy {
    static let minimumMissedMillis = 120_000.0

    static func minutes(phase: LiveNotesPhase, sessionStartedAtMillis: Double, joinedAtMillis: Double, isAttendee: Bool) -> Int {
        if isAttendee { return 0 }
        if phase != LiveNotesPhase.live && phase != LiveNotesPhase.paused { return 0 }
        if sessionStartedAtMillis <= 0 || joinedAtMillis <= 0 { return 0 }
        let missed = joinedAtMillis - sessionStartedAtMillis
        if missed < minimumMissedMillis { return 0 }
        let rounded = Int((missed / 60_000.0).rounded())
        return max(2, rounded)
    }
}

enum LiveNotesStartPolicy {
    static func offersStart(canStart: Bool, relay: RelayAvailability, phase: LiveNotesPhase) -> Bool {
        if !canStart || relay == RelayAvailability.unavailable { return false }
        return phase == LiveNotesPhase.idle || phase == LiveNotesPhase.ended
    }

    static func showsUnavailable(relay: RelayAvailability, phase: LiveNotesPhase) -> Bool {
        relay == RelayAvailability.unavailable || phase == LiveNotesPhase.unavailable
    }
}

enum TranscriptStreamPolicy {
    static func shouldBeOpen(isInCall: Bool, isAttendee: Bool) -> Bool {
        isInCall && !isAttendee
    }

    static func shouldProbeRelay(isInCall: Bool, isAttendee: Bool, relay: RelayAvailability, afterRecovery: Bool) -> Bool {
        if !isInCall || isAttendee { return false }
        return afterRecovery || relay == RelayAvailability.unknown
    }
}

struct CaptionLine: Equatable, Identifiable {
    let speakerId: String
    let speakerName: String
    let text: String
    let isFinal: Bool
    let isNewest: Bool
    let updatedAtMillis: Double

    var id: String { speakerId }

    static func placeholder(atMillis: Double) -> CaptionLine {
        CaptionLine(speakerId: "", speakerName: "", text: "", isFinal: true, isNewest: true, updatedAtMillis: atMillis)
    }

    var isPlaceholder: Bool { text.isEmpty }

    func heard(atMillis: Double) -> CaptionLine {
        CaptionLine(speakerId: speakerId, speakerName: speakerName, text: text, isFinal: isFinal, isNewest: isNewest,
                    updatedAtMillis: atMillis)
    }
}

enum CaptionLinePolicy {

    static let maxCharacters = 160

    static let maxLines = 2

    static let silenceMillis = 6_000.0

    static func usesChosenColor(_ argb: Int64, isChosen: Bool, hasBackground: Bool) -> Bool {
        guard isChosen else { return false }
        if hasBackground { return true }
        return ContrastRatio.meets(ContrastRatio.wcag(foreground: argb, background: DesignTokens.iosInCallSurface), .text)
    }

    static let minimumIntervalMillis = 100.0

    static func trimmedTail(_ raw: String, limit: Int = CaptionLinePolicy.maxCharacters) -> String {
        let text = raw.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines)
        if text.count <= limit { return text }
        let words = text.split(separator: " ")
        var kept: [String] = []
        var length = 0
        var index = words.count - 1
        while index >= 0 {
            let word = String(words[index])
            let next = length + word.count + (kept.isEmpty ? 0 : 1)
            if next > limit - 1 { break }
            kept.insert(word, at: 0)
            length = next
            index -= 1
        }
        if kept.isEmpty {
            return "…" + String(text.dropFirst(text.count - (limit - 1)))
        }
        return "…" + kept.joined(separator: " ")
    }

    static func speakerId(_ segment: TranscriptSegmentModel) -> String {
        segment.speakerUserId.isEmpty ? segment.speakerDisplayName : segment.speakerUserId
    }

    static func line(from segment: TranscriptSegmentModel, isNewest: Bool = true) -> CaptionLine {
        CaptionLine(speakerId: speakerId(segment), speakerName: segment.speakerDisplayName, text: trimmedTail(segment.text),
                    isFinal: segment.isFinal, isNewest: isNewest, updatedAtMillis: 0.0)
    }

    static func placing(_ next: CaptionLine, in lines: [CaptionLine]) -> [CaptionLine] {
        var replaced: [CaptionLine] = []
        var talking: [CaptionLine] = []
        var hasPlace = false
        for line in lines {
            if line.speakerId == next.speakerId {
                hasPlace = true
                replaced.append(next)
            } else {
                replaced.append(line)
            }
            if !line.isFinal { talking.append(line) }
        }
        if hasPlace { return replaced }
        if talking.count >= maxLines || (next.isFinal && !next.isNewest) { return lines }
        talking.append(next)
        return talking
    }

    static func refreshed(_ lines: [CaptionLine], from latest: [CaptionLine], atMillis: Double) -> [CaptionLine] {
        var kept: [CaptionLine] = []
        for line in lines {
            if line.isPlaceholder {
                kept.append(line)
                continue
            }
            for next in latest where next.speakerId == line.speakerId && !next.isPlaceholder {
                kept.append(next.heard(atMillis: next.text == line.text ? line.updatedAtMillis : atMillis))
            }
        }
        return kept
    }

    static func stillHeard(_ lines: [CaptionLine], atMillis: Double) -> [CaptionLine] {
        var kept: [CaptionLine] = []
        for line in lines {
            if atMillis - line.updatedAtMillis < silenceMillis { kept.append(line) }
        }
        return kept
    }

    static func changesVisibleText(_ current: [CaptionLine], _ next: [CaptionLine]) -> Bool {
        if current.count != next.count { return true }
        var index = 0
        while index < current.count {
            let old = current[index]
            let new = next[index]
            if old.speakerId != new.speakerId || old.speakerName != new.speakerName || old.text != new.text
                || old.isFinal != new.isFinal {
                return true
            }
            index += 1
        }
        return false
    }
}

@MainActor
@Observable
final class CaptionLineFeed {
    private(set) var lines: [CaptionLine] = []

    @ObservationIgnored var now: () -> Double = { Date().timeIntervalSince1970 * 1000.0 }
    @ObservationIgnored var sleep: (Double) async -> Void = { millis in
        try? await Task.sleep(nanoseconds: UInt64(max(0.0, millis) * 1_000_000.0))
    }

    @ObservationIgnored private(set) var publishCount = 0
    @ObservationIgnored private(set) var lastPublishMillis = -1_000_000.0
    @ObservationIgnored private var heard: [CaptionLine] = []
    @ObservationIgnored private var flushTask: Task<Void, Never>? = nil
    @ObservationIgnored private var silenceTask: Task<Void, Never>? = nil

    init() {}

    var hasLiveTimers: Bool { flushTask != nil || silenceTask != nil }

    var hasPending: Bool { CaptionLinePolicy.changesVisibleText(lines, heard) }

    func begin() {
        let at = now()
        heard = [CaptionLine.placeholder(atMillis: at)]
        publish(atMillis: at)

        lastPublishMillis = -1_000_000.0
        armSilence()
    }

    func update(_ next: CaptionLine) {
        if next.isPlaceholder { return }
        let at = now()
        heard = CaptionLinePolicy.placing(next.heard(atMillis: at), in: heard)
        armSilence()
        publishSoon(atMillis: at)
    }

    func refresh(_ latest: [CaptionLine]) {
        let at = now()
        heard = CaptionLinePolicy.refreshed(heard, from: latest, atMillis: at)
        publishSoon(atMillis: at)
    }

    private func publishSoon(atMillis at: Double) {
        if flushTask != nil || !hasPending { return }
        let wait = CaptionLinePolicy.minimumIntervalMillis - (at - lastPublishMillis)
        if wait <= 0.0 {
            publish(atMillis: at)
            return
        }
        let delay = sleep
        flushTask = Task { @MainActor [weak self] in
            await delay(wait)
            if Task.isCancelled { return }
            guard let self = self else { return }
            self.flushTask = nil
            self.flushPending()
        }
    }

    func flushPending() {
        cancelFlush()
        if hasPending { publish(atMillis: now()) }
    }

    func hideIfSilent() {
        cancelSilence()
        let at = now()
        let kept = CaptionLinePolicy.stillHeard(heard, atMillis: at)
        if kept.count != heard.count {
            heard = kept
            flushPending()
        }
        armSilence()
    }

    func reset() {
        cancelFlush()
        cancelSilence()
        heard = []
        if !lines.isEmpty {
            lines = []
            publishCount += 1
        }
    }

    private func publish(atMillis: Double) {
        lastPublishMillis = atMillis
        lines = heard
        publishCount += 1
    }

    private func armSilence() {
        if silenceTask != nil { return }
        guard let first = heard.first else { return }
        var oldest = first.updatedAtMillis
        for line in heard {
            oldest = min(oldest, line.updatedAtMillis)
        }
        let wait = max(0.0, CaptionLinePolicy.silenceMillis - (now() - oldest))
        let delay = sleep
        silenceTask = Task { @MainActor [weak self] in
            await delay(wait)
            if Task.isCancelled { return }
            guard let self = self else { return }
            self.silenceTask = nil
            self.hideIfSilent()
        }
    }

    private func cancelFlush() {
        flushTask?.cancel()
        flushTask = nil
    }

    private func cancelSilence() {
        silenceTask?.cancel()
        silenceTask = nil
    }
}

@MainActor
enum CaptionsPreference {
    static let defaultsKey = "conclave.pref.captions"

    static func isOn(defaults: UserDefaults, systemDefault: Bool? = nil) -> Bool {
        if defaults.object(forKey: defaultsKey) != nil {
            return defaults.bool(forKey: defaultsKey)
        }
        return systemDefault ?? systemCaptionsEnabled()
    }

    static func set(_ on: Bool, defaults: UserDefaults) {
        defaults.set(on, forKey: defaultsKey)
    }

    static func systemCaptionsEnabled() -> Bool {
        #if SKIP
        return NativeCaptioning.isSystemCaptioningEnabled()
        #elseif os(iOS)
        return UIAccessibility.isClosedCaptioningEnabled
        #else
        return false
        #endif
    }
}
