#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct TRN1CaptionsTests {
    final class Clock {
        var millis = 5_000_000.0
    }

    static let longSleep: (Double) async -> Void = { _ in try? await Task.sleep(nanoseconds: 60_000_000_000) }

    private func segment(_ id: String, _ sequence: Int, _ speaker: String, _ text: String, final: Bool,
                         at: Double = 1_000) -> TranscriptSegmentModel {
        TranscriptSegmentModel(itemId: id, sequence: sequence, speakerUserId: speaker.lowercased(), speakerDisplayName: speaker,
                               text: text, startMs: at, isFinal: final)
    }

    @MainActor @Test func notesThatCannotBeReachedAreOnlyNewsWhenTheyWereInUse() {
        let nobody = TranscriptState()
        nobody.recordFailedAttempts(TranscriptPhasePolicy.maxFailedAttempts)
        #expect(nobody.phase == .unavailable && nobody.liveNotes == .off)

        let ended = TranscriptState()
        ended.followNotes(roomId: "room", status: "live", startedAtMillis: 1_000)
        ended.applyServerSession(status: "live")
        ended.followNotes(roomId: "room", status: "idle", startedAtMillis: nil)
        ended.applyServerSession(status: "idle")
        ended.recordFailedAttempts(TranscriptPhasePolicy.maxFailedAttempts)
        #expect(ended.liveNotes == .off)

        let running = TranscriptState()
        running.followNotes(roomId: "room", status: "live", startedAtMillis: 1_000)
        running.applyServerSession(status: "live")
        running.recordFailedAttempts(TranscriptPhasePolicy.maxFailedAttempts)
        #expect(running.liveNotes == .needsAttention)
    }

    @Test func liveNotesPolicyTable() {
        let none = TranscriptIssue.none
        #expect(LiveNotesPolicy.stageState(phase: .loading, link: .connected, issue: none, isInUse: false) == .off)
        #expect(LiveNotesPolicy.stageState(phase: .idle, link: .connected, issue: none, isInUse: false) == .off)
        #expect(LiveNotesPolicy.stageState(phase: .ended, link: .connected, issue: none, isInUse: false) == .off)
        #expect(LiveNotesPolicy.stageState(phase: .starting, link: .connected, issue: none, isInUse: true) == .starting)
        #expect(LiveNotesPolicy.stageState(phase: .live, link: .connected, issue: none, isInUse: true) == .live)
        #expect(LiveNotesPolicy.stageState(phase: .stopping, link: .reconnecting, issue: none, isInUse: true) == .live)
        #expect(LiveNotesPolicy.stageState(phase: .paused, link: .connected, issue: none, isInUse: true) == .paused)
        #expect(LiveNotesPolicy.stageState(phase: .takeoverNeeded, link: .connected, issue: none, isInUse: true) == .needsAttention)
        #expect(LiveNotesPolicy.stageState(phase: .unavailable, link: .failed, issue: none, isInUse: true) == .needsAttention)
        #expect(LiveNotesPolicy.stageState(phase: .live, link: .failed, issue: none, isInUse: true) == .needsAttention)
        #expect(LiveNotesPolicy.stageState(phase: .unavailable, link: .failed, issue: none, isInUse: false) == .off)
        #expect(LiveNotesPolicy.stageState(phase: .live, link: .connected, issue: .relayFailed, isInUse: true) == .needsAttention)
        #expect(LiveNotesPhase.allCases.count == 9 && TranscriptIssue.allCases.count == 5 && RelayAvailability.allCases.count == 3)
    }

    @Test func phaseAndLinkFollowTheWorkerStatusAndTheAttempts() {
        #expect(TranscriptPhasePolicy.phase(sessionStatus: "live", hasSnapshot: false, failedAttempts: 0, sawSession: false) == .loading)
        #expect(TranscriptPhasePolicy.phase(sessionStatus: "idle", hasSnapshot: true, failedAttempts: 0, sawSession: false) == .idle)
        #expect(TranscriptPhasePolicy.phase(sessionStatus: "idle", hasSnapshot: true, failedAttempts: 0, sawSession: true) == .ended)
        #expect(TranscriptPhasePolicy.phase(sessionStatus: "takeover_needed", hasSnapshot: true, failedAttempts: 0, sawSession: true)
                == .takeoverNeeded)
        #expect(TranscriptPhasePolicy.phase(sessionStatus: "live", hasSnapshot: true, failedAttempts: 7, sawSession: true) == .live)
        #expect(TranscriptPhasePolicy.phase(sessionStatus: "live", hasSnapshot: true, failedAttempts: 8, sawSession: true) == .unavailable)
        #expect(TranscriptPhasePolicy.link(connectionStatus: .connected, failedAttempts: 0) == .connected)
        #expect(TranscriptPhasePolicy.link(connectionStatus: .connecting, failedAttempts: 3) == .reconnecting)
        #expect(TranscriptPhasePolicy.link(connectionStatus: .connecting, failedAttempts: 8) == .failed)

        let state = TranscriptState()
        var refreshes = 0
        state.onStageInputChanged = { refreshes += 1 }
        #expect(state.phase == .loading && state.liveNotes == .off)
        state.markSessionSnapshot()
        state.connectionStatus = .connected
        state.sessionStatus = "live"
        #expect(state.phase == .live && state.liveNotes == .live)
        state.setIssue(.relayFailed)
        #expect(state.liveNotes == .needsAttention)
        state.setIssue(.server, serverText: "Provider quota exceeded")
        #expect(state.issueServerText == "Provider quota exceeded")
        state.setIssue(.none)
        state.sessionStatus = "idle"
        #expect(state.phase == .ended)
        #expect(refreshes >= 6)
        state.resetAll()
        #expect(state.phase == .loading && state.issue == .none && state.relay == .unknown && state.sessionStartedAtMillis == 0)
    }

    @Test func catchUpIsOfferedToLateJoinersAfterTwoMinutes() {
        let start = 1_700_000_000_000.0
        #expect(CatchUpPolicy.minutes(phase: .live, sessionStartedAtMillis: start, joinedAtMillis: start + 60_000, isAttendee: false) == 0)
        #expect(CatchUpPolicy.minutes(phase: .live, sessionStartedAtMillis: start, joinedAtMillis: start + 120_000, isAttendee: false) == 2)
        #expect(CatchUpPolicy.minutes(phase: .paused, sessionStartedAtMillis: start, joinedAtMillis: start + 444_000, isAttendee: false) == 7)
        #expect(CatchUpPolicy.minutes(phase: .idle, sessionStartedAtMillis: start, joinedAtMillis: start + 444_000, isAttendee: false) == 0)
        #expect(CatchUpPolicy.minutes(phase: .live, sessionStartedAtMillis: start, joinedAtMillis: start + 444_000, isAttendee: true) == 0)
        #expect(CatchUpPolicy.minutes(phase: .live, sessionStartedAtMillis: 0, joinedAtMillis: start, isAttendee: false) == 0)

        let center = MeetingNoticeCenter()
        let offer = StageNoticeInputs.make(callSession: 1, localUserId: "you", catchUpMinutes: 2)
        _ = center.applyState(offer, nowMillis: 0)
        #expect(center.banner?.kind == NoticeKind.catchUp)
        center.dismiss(id: center.banner?.id ?? "", nowMillis: 1)
        _ = center.applyState(StageNoticeInputs.make(callSession: 1, localUserId: "you", catchUpMinutes: 3), nowMillis: 2)
        #expect(center.banner == nil)

        let fresh = MeetingNoticeCenter()
        fresh.setCurrentPanel(MeetingPanel.transcript.rawValue, nowMillis: 0)
        _ = fresh.applyState(offer, nowMillis: 0)
        #expect(fresh.banner == nil)
    }

    @Test func relayUnavailableOffersNoStartAndAttendeesNeverOpenTheStream() {
        #expect(LiveNotesStartPolicy.offersStart(canStart: true, relay: .available, phase: .idle))
        #expect(LiveNotesStartPolicy.offersStart(canStart: true, relay: .unknown, phase: .ended))
        #expect(!LiveNotesStartPolicy.offersStart(canStart: true, relay: .unavailable, phase: .idle))
        #expect(!LiveNotesStartPolicy.offersStart(canStart: false, relay: .available, phase: .idle))
        #expect(!LiveNotesStartPolicy.offersStart(canStart: true, relay: .available, phase: .live))
        #expect(LiveNotesStartPolicy.showsUnavailable(relay: .unavailable, phase: .idle))
        #expect(LiveNotesStartPolicy.showsUnavailable(relay: .available, phase: .unavailable))
        #expect(TranscriptStreamPolicy.shouldBeOpen(isInCall: true, isAttendee: false))
        #expect(!TranscriptStreamPolicy.shouldBeOpen(isInCall: true, isAttendee: true))
        #expect(!TranscriptStreamPolicy.shouldBeOpen(isInCall: false, isAttendee: false))
        #expect(TranscriptStreamPolicy.shouldProbeRelay(isInCall: true, isAttendee: false, relay: .unknown, afterRecovery: false))
        #expect(!TranscriptStreamPolicy.shouldProbeRelay(isInCall: true, isAttendee: false, relay: .available, afterRecovery: false))
        #expect(TranscriptStreamPolicy.shouldProbeRelay(isInCall: true, isAttendee: false, relay: .available, afterRecovery: true))
        #expect(!TranscriptStreamPolicy.shouldProbeRelay(isInCall: true, isAttendee: true, relay: .unknown, afterRecovery: true))
        let state = TranscriptState()
        state.setRelay(.unavailable)
        #expect(state.relay == .unavailable)
    }

    @Test func theCaptionLineKeepsTheNewestWordsOfALongMonologue() {
        var words: [String] = []
        for index in 0..<400 { words.append("word\(index)") }
        let monologue = words.joined(separator: " ")
        let tail = CaptionLinePolicy.trimmedTail(monologue)
        #expect(tail.count <= CaptionLinePolicy.maxCharacters)
        #expect(tail.hasPrefix("…") && tail.hasSuffix("word399"))
        #expect(!tail.contains(" word2 "))
        #expect(CaptionLinePolicy.trimmedTail("  short line ") == "short line")
        let longWord = String(repeating: "a", count: 300)
        #expect(CaptionLinePolicy.trimmedTail(longWord).count == CaptionLinePolicy.maxCharacters)
    }

    private func line(_ speaker: String, _ text: String, final: Bool = false, isNewest: Bool = true) -> CaptionLine {
        CaptionLinePolicy.line(from: segment(speaker + text, 1, speaker, text, final: final), isNewest: isNewest)
    }

    private func liveFeed(_ clock: Clock) -> CaptionLineFeed {
        let feed = CaptionLineFeed()
        feed.now = { clock.millis }
        feed.sleep = TRN1CaptionsTests.longSleep
        feed.begin()
        return feed
    }

    private func hear(_ feed: CaptionLineFeed, _ clock: Clock, _ line: CaptionLine) -> [String] {
        clock.millis += 200
        feed.update(line)
        return feed.lines.map { $0.speakerName + ": " + $0.text }
    }

    @Test func twoPeopleTalkingKeepOneLineEachInTheOrderTheyStarted() {
        let clock = Clock()
        let feed = liveFeed(clock)
        #expect(hear(feed, clock, line("Avery", "the deck")) == ["Avery: the deck"])
        #expect(hear(feed, clock, line("Ben", "wait")) == ["Avery: the deck", "Ben: wait"])
        #expect(hear(feed, clock, line("Avery", "the deck is")) == ["Avery: the deck is", "Ben: wait"])
        #expect(hear(feed, clock, line("Ben", "wait a moment")) == ["Avery: the deck is", "Ben: wait a moment"])
        #expect(hear(feed, clock, line("Avery", "the deck is ready", final: true)) == ["Avery: the deck is ready", "Ben: wait a moment"])
        #expect(hear(feed, clock, line("Avery", "and now")) == ["Avery: and now", "Ben: wait a moment"])
    }

    @Test func aThirdPersonGetsAPlaceOnceSomebodyFinishes() {
        let clock = Clock()
        let feed = liveFeed(clock)
        _ = hear(feed, clock, line("Avery", "one"))
        _ = hear(feed, clock, line("Ben", "two"))
        #expect(hear(feed, clock, line("Cai", "three")) == ["Avery: one", "Ben: two"])
        #expect(hear(feed, clock, line("Avery", "one.", final: true)) == ["Avery: one.", "Ben: two"])
        #expect(hear(feed, clock, line("Cai", "three four")) == ["Ben: two", "Cai: three four"])
    }

    @Test func peopleWhoTakeTurnsShareOneLine() {
        let clock = Clock()
        let feed = liveFeed(clock)
        #expect(feed.lines.map(\.isPlaceholder) == [true])
        #expect(hear(feed, clock, line("Avery", "ready?", final: true)) == ["Avery: ready?"])
        #expect(hear(feed, clock, line("Ben", "yes")) == ["Ben: yes"])
        #expect(hear(feed, clock, line("Cai", "a late correction", final: true, isNewest: false)) == ["Ben: yes"])
        #expect(hear(feed, clock, line("Ben", "")) == ["Ben: yes"])
    }

    @Test func eachLineHidesAfterItsOwnSilence() {
        let clock = Clock()
        let feed = liveFeed(clock)
        _ = hear(feed, clock, line("Avery", "one"))
        clock.millis += 3_000
        _ = hear(feed, clock, line("Ben", "two"))
        clock.millis += 2_799
        feed.hideIfSilent()
        #expect(feed.lines.map(\.speakerName) == ["Avery", "Ben"])
        clock.millis += 1
        feed.hideIfSilent()
        #expect(feed.lines.map(\.speakerName) == ["Ben"] && feed.hasLiveTimers)
        clock.millis += 3_200
        feed.hideIfSilent()
        #expect(feed.lines.isEmpty && !feed.hasLiveTimers)
    }

    @Test func twoPeopleTalkingRedrawTheStripNoMoreOftenThanOne() {
        let clock = Clock()
        let feed = liveFeed(clock)
        let start = feed.publishCount
        for index in 1...30 {
            clock.millis += 1000.0 / 60.0
            feed.update(line("Avery", "word " + String(index)))
            clock.millis += 1000.0 / 60.0
            feed.update(line("Ben", "other " + String(index)))
            if feed.hasPending && clock.millis - feed.lastPublishMillis >= CaptionLinePolicy.minimumIntervalMillis {
                feed.flushPending()
            }
        }
        #expect(feed.publishCount - start <= 10 && feed.publishCount - start >= 5)
        feed.flushPending()
        #expect(feed.lines.map(\.text) == ["word 30", "other 30"])
    }

    @Test func anOlderPieceOfSpeechNeverReplacesThePersonsNewerWords() {
        let state = TranscriptState()
        var texts: [String] = []
        state.onCaptionChanged = { line in texts.append(line.speakerId + ": " + line.text) }
        state.applyPartial(segment("a1", 1, "Avery", "first", final: false))
        state.applyPartial(segment("b1", 2, "Ben", "other", final: false))
        state.applyPartial(segment("a2", 3, "Avery", "second", final: false))
        state.applyFinal(segment("a1", 1, "Avery", "first.", final: true))
        state.applyFinal(segment("b1", 2, "Ben", "other.", final: true))
        #expect(texts == ["avery: first", "ben: other", "avery: second", "ben: other."])
        state.resetPartials()
        state.applyPartial(segment("a3", 2, "Avery", "again", final: false))
        #expect(texts.last == "avery: again")
    }

    @Test func aCorrectionOutsideTheVisibleWordsSendsNoCaption() {
        let state = TranscriptState()
        var texts: [String] = []
        state.onCaptionChanged = { line in texts.append(line.text) }
        let rest = (1...60).map { "word" + String($0) }.joined(separator: " ")
        state.applyFinal(segment("a", 1, "Avery", "their " + rest, final: true))
        state.applyFinal(segment("a", 1, "Avery", "there " + rest, final: true))
        #expect(texts.count == 1)
        #expect(state.orderedSegments.map(\.text) == ["there " + rest])
        state.applyFinal(segment("a", 1, "Avery", "there " + rest + " again", final: true))
        #expect(texts.count == 2)
        state.applyFinal(segment("b", 2, "Avery", "there " + rest + " again", final: true))
        #expect(texts.count == 3)
    }

    @Test func aChosenCaptionColorIsUsedOnlyWhereItCanBeRead() {
        let black: Int64 = 0xFF00_0000
        let yellow: Int64 = 0xFFFF_FF00
        #expect(!CaptionLinePolicy.usesChosenColor(black, isChosen: true, hasBackground: false))
        #expect(CaptionLinePolicy.usesChosenColor(yellow, isChosen: true, hasBackground: false))
        #expect(CaptionLinePolicy.usesChosenColor(black, isChosen: true, hasBackground: true))
        #expect(!CaptionLinePolicy.usesChosenColor(yellow, isChosen: false, hasBackground: true))
    }

    @Test func transcriptStateSendsCaptionsForLiveDeltasOnly() {
        let state = TranscriptState()
        var lines: [CaptionLine] = []
        state.onCaptionChanged = { line in lines.append(line) }
        state.replaceSnapshot(finals: [segment("h", 1, "Avery", "history", final: true)], partials: [])
        #expect(lines.isEmpty, "history is not a caption")
        state.applyPartial(segment("p", 2, "Sam", "and then", final: false))
        state.applyPartial(segment("p", 2, "Sam", "and then", final: false))
        state.applyPartial(segment("p", 2, "Sam", "and then we", final: false))
        state.applyFinal(segment("p", 2, "Sam", "and then we ship", final: true))
        #expect(lines.map(\.text) == ["and then", "and then we", "and then we ship"])
        #expect(lines.map(\.isFinal) == [false, false, true])

        #expect(state.orderedSegments.map(\.itemId) == ["h", "p"])
    }

    @Test func thirtyDeltasPerSecondPublishAtMostTenTimes() {
        let clock = Clock()
        let feed = CaptionLineFeed()
        feed.now = { clock.millis }
        feed.sleep = TRN1CaptionsTests.longSleep
        feed.begin()
        #expect(feed.lines.map(\.isPlaceholder) == [true])
        let start = feed.publishCount
        for index in 1...30 {
            clock.millis += 1000.0 / 30.0
            feed.update(line("Avery", "word " + String(index)))

            if feed.hasPending && clock.millis - feed.lastPublishMillis >= CaptionLinePolicy.minimumIntervalMillis {
                feed.flushPending()
            }
        }
        #expect(feed.publishCount - start <= 10)
        #expect(feed.publishCount - start >= 5)

        clock.millis += 200
        feed.flushPending()
        #expect(feed.lines.map(\.text) == ["word 30"])
    }

    @Test func partialTextIsSecondaryAndTheLineHidesAfterSixSecondsOfSilence() throws {
        let clock = Clock()
        let feed = CaptionLineFeed()
        feed.now = { clock.millis }
        feed.sleep = TRN1CaptionsTests.longSleep
        feed.begin()
        clock.millis += 500
        feed.update(line("Sam", "and then we probably need to dec"))
        #expect(feed.lines.map(\.isFinal) == [false])
        clock.millis += 5_999
        feed.hideIfSilent()
        #expect(feed.lines.count == 1)
        clock.millis += 1
        feed.hideIfSilent()
        #expect(feed.lines.isEmpty)
        feed.reset()
        #expect(feed.lines.isEmpty && !feed.hasLiveTimers)
    }

    @Test func theStripMountsOnlyForLiveCaptionsOutsideTheAudience() {
        let live = StageFixtureSession(state: .captionsLive)
        #expect(live.stage.captionsActive && live.stage.captions.lines.map(\.text) == ["so the deck is ready for review"])
        let partial = StageFixtureSession(state: .captionsPartial)
        #expect(partial.stage.captionsActive && partial.stage.captions.lines.map(\.isFinal) == [false])
        let quiet = StageFixtureSession(state: .captionsQuiet)
        #expect(quiet.stage.captionsActive && quiet.stage.captions.lines.map(\.isPlaceholder) == [true])
        let two = StageFixtureSession(state: .captionsTwo)
        #expect(two.stage.captions.lines.map(\.speakerName) == ["Sam", "Avery"])
        let attendee = StageFixtureSession(state: .captionsAttendee)
        #expect(!attendee.stage.captionsActive && attendee.stage.captions.lines.isEmpty, "attendees get no strip")
        let off = StageFixtureSession(state: .grid4)
        #expect(!off.stage.captionsActive)

        let stage = StagePresenter(shell: MeetingShellPresenter(defaults: IsolatedDefaults.make()))
        stage.captions.sleep = TRN1CaptionsTests.longSleep
        stage.apply(StageFixtureScript.copy(StageFixtureScript.base(count: 4), captionsOn: true, liveNotes: .paused))
        stage.captionChanged(line("A", "hello", final: true))
        #expect(!stage.captionsActive && stage.captions.publishCount == 0)
    }

    @Test func theCaptionsPreferenceFollowsTheSystemOnFirstUseThenPersists() throws {
        let suite = "trn1.captions." + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        #expect(CaptionsPreference.isOn(defaults: defaults, systemDefault: true))
        #expect(!CaptionsPreference.isOn(defaults: defaults, systemDefault: false))
        CaptionsPreference.set(false, defaults: defaults)
        #expect(!CaptionsPreference.isOn(defaults: defaults, systemDefault: true))
        CaptionsPreference.set(true, defaults: defaults)
        #expect(CaptionsPreference.isOn(defaults: defaults, systemDefault: false))
        #expect(CaptionsPreference.defaultsKey == "conclave.pref.captions")
    }
}
#endif
