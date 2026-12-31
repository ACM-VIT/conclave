#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct TRN2TranscriptPanelTests {
    final class Clock {
        var millis = 1_000_000.0
    }

    static let longSleep: (Double) async -> Void = { _ in try? await Task.sleep(nanoseconds: 60_000_000_000) }

    private func segment(_ id: String, _ sequence: Int, _ speaker: String, _ text: String, final: Bool = true,
                         at: Double) -> TranscriptSegmentModel {
        TranscriptSegmentModel(itemId: id, sequence: sequence, speakerUserId: speaker, speakerDisplayName: speaker.capitalized,
                               text: text, startMs: at, isFinal: final)
    }

    private func fixture(_ state: TranscriptFixtureState) -> TranscriptFixtureDriver {
        let driver = TranscriptFixtureDriver(fixture: state)
        driver.runsFollowUps = false
        driver.presenter.sleep = TRN2TranscriptPanelTests.longSleep
        return driver
    }

    private static let labels = TranscriptExportLabels(title: "Meeting Transcript - room", summary: "Summary", topics: "Topics",
                                                       decisions: "Decisions", actionItems: "Action Items",
                                                       openQuestions: "Open Questions", followUps: "Follow-Ups",
                                                       transcript: "Transcript", speaker: "Speaker")

    @Test func theEngineGroupsLikeTheLegacyPolicyWithoutSorting() throws {
        let engine = TranscriptFeedEngine()
        var all: [TranscriptSegmentModel] = []

        let arrivals = [
            segment("c", 3, "sam", "three", at: 3_000), segment("a", 1, "avery", "one", at: 1_000),
            segment("e", 5, "avery", "five", at: 200_000), segment("b", 2, "avery", "two", at: 2_000),
            segment("d", 4, "sam", "four", final: false, at: 4_000), segment("f", 6, "avery", "six", at: 201_000)
        ]
        for item in arrivals {
            engine.upsert(item)
            all.append(item)
            let legacy = TranscriptPresentationPolicy.groupedSegments(from: TranscriptPresentationPolicy.orderedSegments(finals: all, partials: [:]))
            #expect(engine.groups.map { $0.id } == legacy.map { $0.id })
            #expect(engine.groups.map { $0.text } == legacy.map { $0.text })
            #expect(engine.groups.map { $0.isFinal } == legacy.map { $0.isFinal })
        }
        #expect(engine.segments.map { $0.itemId } == ["a", "b", "c", "d", "e", "f"])
        #expect(engine.sortCount == 0 && engine.fullRebuildCount == 0)
        #expect(engine.hasMarker(before: 2), "a lull of at least 3 minutes puts a marker before Avery's second group")

        engine.upsert(segment("d", 4, "sam", "four done", at: 4_000))
        try #require(engine.groups.count > 1)
        #expect(engine.groups[1].text == "three four done" && engine.groups[1].isFinal)
        engine.remove(itemId: "c")
        #expect(engine.groups.map { $0.speakerUserId } == ["avery", "sam", "avery"])
    }

    @Test func aLongTurnBreaksIntoParagraphsUnderOneName() {
        let sentence = "We should line up the review, the numbers, the date and the owners before Friday."
        let state = TranscriptState()
        let feed = TranscriptFeed()
        for index in 0..<8 {
            state.feedEngine.upsert(segment("s\(index)", index + 1, "avery", sentence, at: Double(index) * 4_000))
        }
        feed.apply(state.feedEngine.drainChanges(), engine: state.feedEngine)
        let rows = feed.rowIds.map { feed.row($0) }
        #expect(rows.map { $0.isContinuation } == [false, true, true])
        #expect(rows.map { $0.text }.joined(separator: " ") == Array(repeating: sentence, count: 8).joined(separator: " "))

        let revisions = rows.map { $0.revision }
        state.feedEngine.upsert(segment("live", 9, "avery", "And then", final: false, at: 33_000))
        feed.apply(state.feedEngine.drainChanges(), engine: state.feedEngine)
        #expect(feed.row(feed.rowIds[0]).revision == revisions[0] && feed.row(feed.rowIds[1]).revision == revisions[1],
                "new words redraw only the paragraph being spoken")

        state.feedEngine.upsert(segment("reply", 10, "sam", "Yes.", at: 34_000))
        state.feedEngine.upsert(segment("back", 11, "avery", "Good.", at: 35_000))
        #expect(state.feedEngine.groups.last?.isContinuation == false, "a turn after someone else shows the name again")
    }

    @Test func liveParagraphsAlwaysMatchAFreshRebuild() {
        var seed: UInt64 = 7
        func next(_ bound: Int) -> Int {
            seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return Int((seed >> 33) % UInt64(bound))
        }
        let words = ["ship", "the numbers are ready", "yes", "we keep the twelfth as the target and revisit it next week with everyone"]
        for _ in 0..<40 {
            let live = TranscriptFeedEngine()
            var known: [String: TranscriptSegmentModel] = [:]
            for _ in 0..<120 {
                let sequence = next(50)
                let id = "s\(sequence)"
                if next(8) == 0 {
                    live.remove(itemId: id)
                    known[id] = nil
                } else {
                    let text = Array(repeating: words[next(4)], count: 1 + next(4)).joined(separator: " ")
                    let item = segment(id, sequence, sequence / 9 % 2 == 0 ? "avery" : "sam", text, final: next(2) == 0,
                                       at: Double(sequence) * 5_000)
                    live.upsert(item)
                    known[id] = item
                }
                let fresh = TranscriptFeedEngine()
                fresh.replaceAll(Array(known.values))
                #expect(live.groups == fresh.groups)
                #expect(live.starts == fresh.starts)
            }
        }
    }

    @Test func aPartialDeltaOnTwoThousandSegmentsTouchesAtMostThreeGroupsAndRebuildsNothing() {
        let driver = fixture(.long)
        let state = driver.state
        let feed = driver.presenter.feed
        #expect(state.feedEngine.segments.count == 2_001)
        let rebuilds = feed.rebuildCount
        let sorts = state.feedEngine.sortCount
        let engineRebuilds = state.feedEngine.fullRebuildCount
        let rowIds = feed.rowIds
        var revisions: [String: Int] = [:]
        for id in rowIds { revisions[id] = feed.row(id).revision }
        driver.streamPartials(10, finalize: false)
        #expect(state.feedEngine.lastTouchedGroupCount <= 3)
        #expect(feed.lastTouchedCount <= 3)
        #expect(feed.rebuildCount == rebuilds, "transcript.rebuilds stays 0 during a partial stream")
        #expect(state.feedEngine.sortCount == sorts && state.feedEngine.fullRebuildCount == engineRebuilds)
        #expect(state.legacyRebuildCount == 0, "the native route never regroups the legacy presentation")

        var changed = 0
        for id in rowIds where feed.row(id).revision != revisions[id] { changed += 1 }
        #expect(changed <= 3)
        #expect(!feed.newestId.isEmpty)
    }

    @Test func hasContentIsEdgeTriggered() {
        let state = TranscriptState()
        var flips: [Bool] = []
        var last = state.hasContent
        state.onPanelChanged = { _ in
            if state.hasContent != last {
                last = state.hasContent
                flips.append(last)
            }
        }
        state.applyPartial(segment("p", 1, "sam", "partial", final: false, at: 1_000))
        #expect(!state.hasContent, "partials alone are not export content")
        for index in 0..<50 {
            state.applyFinal(segment("f\(index)", index + 2, "sam", "line", at: Double(2_000 + index)))
        }
        #expect(state.hasContent && flips == [true])
        state.clearSegments()
        #expect(!state.hasContent && flips == [true, false])
    }

    @Test func theLegacyPresentationIsUnchangedWhileEnabled() {
        let state = TranscriptState()
        #expect(state.legacyPresentationEnabled)
        state.applyPartial(segment("p", 2, "alex", "live", final: false, at: 2_000))
        state.applyFinal(segment("f", 1, "alex", "ready", at: 1_000))
        #expect(state.orderedSegments.map { $0.itemId } == ["f", "p"])
        #expect(state.groupedSegments.map { $0.text } == ["ready live"])
        state.setLegacyPresentation(false)
        state.applyFinal(segment("g", 3, "bea", "next", at: 3_000))
        #expect(state.groupedSegments.map { $0.text } == ["ready live"], "frozen while the native route owns it")
        #expect(state.orderedSegments.map { $0.itemId } == ["f", "p", "g"], "orderedSegments always reads the engine")
        state.setLegacyPresentation(true)
        #expect(state.groupedSegments.map { $0.text } == ["ready live", "next"])
    }

    @Test func rowsCarryMarkersYouAndPerRowRevisions() {
        let driver = fixture(.liveController)
        let feed = driver.presenter.feed
        #expect(!feed.isEmpty)
        let youRows = feed.rowIds.filter { feed.row($0).isYou }
        #expect(!youRows.isEmpty, "the local user's groups read You")
        let long = fixture(.long)
        #expect(long.presenter.feed.rowIds.contains { $0.hasPrefix(TranscriptFeed.markerPrefix) })

        let before = feed.newestRevision
        let newest = feed.newestId
        driver.growNewestByFiveLines()
        #expect(feed.newestRevision != before || feed.newestId != newest)
    }

    @Test func onlyAnUnusualStatusShowsBesideTheTitle() {
        #expect(TranscriptViewPolicy.titleStatus(.live) == .none && TranscriptViewPolicy.titleStatus(.none) == .none)
        #expect(TranscriptViewPolicy.titleStatus(.paused) == .paused && TranscriptViewPolicy.titleStatus(.reconnecting) == .reconnecting)
    }

    @Test func peopleWhoCannotStartSeeWhatNotesGiveThemAndThatTheHostStartsThem() {
        #expect(TranscriptViewPolicy.aboutTabs(isViewOnly: false, canAsk: false) == [.transcript, .ask, .minutes])
        #expect(TranscriptViewPolicy.aboutTabs(isViewOnly: true, canAsk: true) == [.transcript, .ask, .minutes])
        #expect(TranscriptViewPolicy.aboutTabs(isViewOnly: true, canAsk: false) == [.transcript, .minutes])
        #expect(TranscriptViewPolicy.waitsForHost(body: .startCard, isViewOnly: true))
        #expect(!TranscriptViewPolicy.waitsForHost(body: .startCard, isViewOnly: false))
        #expect(!TranscriptViewPolicy.waitsForHost(body: .content, isViewOnly: true))
    }

    @Test func fixtureSnapshotsMatchTheStatesTable() {
        let idle = fixture(.idle).presenter.snapshot
        #expect(idle.body == .startCard && idle.offersStart && idle.startKind == .start && idle.tabs.isEmpty && !idle.isViewOnly)
        let viewOnly = fixture(.viewOnly).presenter.snapshot
        #expect(viewOnly.body == .startCard && viewOnly.isViewOnly && !viewOnly.offersStart)
        let takeover = fixture(.takeover).presenter.snapshot
        #expect(takeover.startKind == .takeover && takeover.offersStart)
        let controller = fixture(.liveController).presenter.snapshot
        #expect(controller.body == .content && controller.status == .live)
        #expect(controller.canPause && controller.canStop && controller.tabs == [.transcript, .ask, .minutes])
        let follower = fixture(.liveFollower).presenter.snapshot
        #expect(!follower.canStop && !follower.canPause)
        let paused = fixture(.paused).presenter.snapshot
        #expect(paused.status == .paused && paused.canPause)
        let reconnecting = fixture(.reconnecting).presenter.snapshot
        #expect(reconnecting.status == .reconnecting && reconnecting.controlsDisabled)
        let unavailable = fixture(.unavailable).presenter.snapshot
        #expect(unavailable.body == .unavailable && unavailable.phase == .unavailable)
        let ended = fixture(.ended).presenter.snapshot
        #expect(ended.status == .ended && ended.hasContent && ended.offersStart && !ended.canStop)
        let relay = fixture(.relayUnavailable).presenter.snapshot
        #expect(relay.body == .relayUnavailable && !relay.offersStart)
    }

    @Test func viewOnlyShowsNoAskTab() {
        let driver = fixture(.liveFollower)
        driver.state.applyCapabilities(start: false, takeover: false, stop: false, ask: false)
        #expect(driver.presenter.snapshot.tabs == [.transcript, .minutes] && !driver.presenter.snapshot.canAsk)
        driver.presenter.select(.ask)
        #expect(driver.presenter.tab == .transcript)
    }

    @Test func destinationsSelectTheirTab() {
        let driver = fixture(.liveController)
        driver.presenter.panelDidOpen(destination: .transcriptMinutes)
        #expect(driver.presenter.tab == .minutes)
        driver.presenter.panelDidOpen(destination: .transcriptAsk)
        #expect(driver.presenter.tab == .ask)
        driver.presenter.panelDidOpen(destination: .transcriptLive)
        #expect(driver.presenter.tab == .transcript)
        driver.presenter.select(.minutes)
        driver.presenter.panelDidClose()
        driver.presenter.panelDidOpen(destination: .none)
        #expect(driver.presenter.tab == .minutes, "a reopen keeps the last tab")
    }

    @Test func stopConfirmsRecordsOneCallAndEndsReadable() {
        let driver = fixture(.liveController)
        let presenter = driver.presenter
        presenter.requestStop()
        #expect(presenter.snapshot.stop == .confirming)
        presenter.cancelStop()
        #expect(presenter.snapshot.stop == .idle && presenter.callLog.isEmpty)
        presenter.requestStop()
        #expect(presenter.confirmStop())
        #expect(presenter.callLog == ["stop"] && presenter.snapshot.stop == .stopping && presenter.snapshot.status == .stopping)
        #expect(!presenter.confirmStop(), "one stop per tap")
        driver.finishStop()
        #expect(presenter.snapshot.stop == .idle && presenter.snapshot.phase == .ended && presenter.snapshot.hasContent)
        #expect(presenter.announcement?.kind == .stopped)
    }

    @Test func aScriptedStopFailureShowsTheBannerAndTryAgainStopsAgain() {
        let driver = fixture(.liveController)
        let presenter = driver.presenter
        driver.run(.stopFails)
        presenter.requestStop()
        presenter.confirmStop()
        #expect(presenter.snapshot.stop == .failed && presenter.snapshot.phase == .live)
        #expect(presenter.confirmStop())
        #expect(presenter.callLog == ["stop", "stop"] && presenter.snapshot.stop == .stopping)
    }

    @Test func askRowsSettleOnWorkerErrorReconnectAndThirtySeconds() throws {
        let driver = fixture(.liveController)
        let presenter = driver.presenter
        let clock = Clock()
        presenter.now = { clock.millis }
        driver.run(.askReject)
        #expect(presenter.askQuestion("What did we decide?"))
        try #require(presenter.ask.rowIds.count > 0)
        let rejected = presenter.ask.row(presenter.ask.rowIds[0])
        #expect(rejected.state == .error && rejected.errorText == "The assistant is busy. Try again in a moment.")
        driver.run(.askSilence)
        presenter.askQuestion("Summarize the discussion")
        try #require(presenter.ask.rowIds.count > 1)
        let silentId = presenter.ask.rowIds[1]
        #expect(presenter.ask.row(silentId).state == .thinking && presenter.hasAskTimer)
        clock.millis += 29_000
        presenter.expireAskRows()
        #expect(presenter.ask.row(silentId).state == .thinking)
        clock.millis += 1_500
        presenter.expireAskRows()
        #expect(presenter.ask.row(silentId).state == .timedOut && !presenter.hasAskTimer)

        driver.run(.askSilence)
        presenter.askQuestion("What are the action items?")
        try #require(presenter.ask.rowIds.count > 2)
        let pendingId = presenter.ask.rowIds[2]
        driver.state.connectionStatus = .connecting
        #expect(presenter.ask.row(pendingId).state == .error && presenter.ask.row(pendingId).errorText.isEmpty)

        driver.state.connectionStatus = .connected
        driver.run(.askSilence)
        presenter.askQuestion("Who owns the deck?")
        try #require(presenter.ask.rowIds.count > 3)
        let workerId = presenter.ask.rowIds[3]
        driver.state.setIssue(.server, serverText: "Worker restarted")
        #expect(presenter.ask.row(workerId).state == .error && presenter.ask.row(workerId).errorText == "Worker restarted")
    }

    @Test func rejectedAndDisconnectedRetriesKeepTheOriginalQuestionAndAnswer() {
        let driver = fixture(.ask)
        let presenter = driver.presenter
        driver.state.applyQuestionUpdate(id: "qa-error", question: "Summarize the discussion", answer: "Partial answer",
                                         status: .error, error: nil, timestamp: 2_000)
        let originalQuestion = presenter.ask.row("qa-error").question
        let originalAnswer = presenter.ask.row("qa-error").answerText
        var commands = 0
        presenter.onCommand = { _ in commands += 1; return false }
        #expect(!presenter.retryAsk(rowId: "qa-error"))
        #expect(presenter.ask.rowIds.contains("qa-error"))
        #expect(presenter.ask.row("qa-error").question == originalQuestion)
        #expect(presenter.ask.row("qa-error").answerText == originalAnswer)
        driver.state.connectionStatus = .connecting
        let before = commands
        #expect(!presenter.retryAsk(rowId: "qa-error"))
        #expect(commands == before)
        #expect(presenter.ask.rowIds.contains("qa-error"))
        driver.state.connectionStatus = .connected
        presenter.onCommand = { _ in true }
        #expect(presenter.retryAsk(rowId: "qa-error"))
        #expect(!presenter.ask.rowIds.contains("qa-error"))
    }

    @Test func retryWithANotSentReplacementStillPreservesTheOriginal() {
        let driver = fixture(.ask)
        let presenter = driver.presenter
        presenter.onCommand = { command in
            driver.state.beginQuestion(id: "retry-not-sent", question: command.text, timestamp: 9_000)
            driver.state.markQuestionNotSent(id: "retry-not-sent")
            return false
        }
        #expect(!presenter.retryAsk(rowId: "qa-error"))
        #expect(presenter.ask.rowIds.contains("qa-error"))
        #expect(presenter.ask.rowIds.contains("retry-not-sent"))
    }

    @Test func tryAgainHidesTheRowAndAsksAgainAndTheDraftSurvivesTabs() {
        let driver = fixture(.ask)
        let presenter = driver.presenter
        #expect(presenter.ask.rowIds == ["qa-done", "qa-error", "qa-unsent"])
        #expect(presenter.ask.row("qa-done").state == .done && !presenter.ask.row("qa-done").blocks.isEmpty)
        #expect(presenter.ask.row("qa-unsent").state == .notSent)
        #expect(presenter.retryAsk(rowId: "qa-error"))
        #expect(!presenter.ask.rowIds.contains("qa-error") && presenter.callLog == ["ask"])
        #expect(!presenter.retryAsk(rowId: "qa-done"), "a done row offers no Try Again")
        presenter.drafts.ask = "half a question"
        presenter.select(.minutes)
        presenter.select(.ask)
        #expect(presenter.drafts.ask == "half a question")
        presenter.panelDidClose()
        #expect(presenter.drafts.ask == "half a question")
    }

    @Test func minutesSectionsStatusAndRefresh() throws {
        let driver = fixture(.minutes)
        let presenter = driver.presenter
        #expect(presenter.minutes.sections.map { $0.section } == [.topics, .decisions, .actionItems, .openQuestions, .followUps])
        try #require(presenter.minutes.sections.count > 2)
        let action = try #require(presenter.minutes.sections[2].entries.first)
        #expect(action.owner == "Avery Lee" && action.due == "Friday")
        #expect(presenter.snapshot.canRefreshMinutes && presenter.snapshot.minutesUpdatedAtMillis > 0)
        #expect(MinutesPolicy.statusKind(updating: false, updatedAtMillis: 10) == .updated)
        #expect(MinutesPolicy.statusKind(updating: true, updatedAtMillis: 10) == .updating)
        #expect(MinutesPolicy.statusKind(updating: false, updatedAtMillis: 0) == .automatic)
        #expect(MinutesPolicy.emptyKind(phase: .live, hasContent: false) == .writing)
        #expect(MinutesPolicy.emptyKind(phase: .paused, hasContent: false) == .notYet)
        #expect(MinutesPolicy.emptyKind(phase: .live, hasContent: true) == .none)
        #expect(!MinutesPolicy.canRefresh(canAsk: false, phase: .live), "Refresh hidden without canAsk")
        #expect(presenter.refreshMinutes() && presenter.callLog == ["refreshMinutes"])
    }

    @Test func recapFromMinutesPostsOncePerTapAndAnnouncesEachState() {
        let driver = fixture(.minutes)
        let presenter = driver.presenter
        #expect(presenter.snapshot.offersRecapToChat)
        #expect(presenter.postRecapToChat())
        #expect(presenter.snapshot.recap == .posting && presenter.announcement?.kind == .recapPosting)
        #expect(!presenter.postRecapToChat(), "one recap per tap while posting")
        driver.setRecap(.failed)
        #expect(presenter.snapshot.recap == .failed && presenter.announcement?.kind == .recapFailed)
        #expect(presenter.callLog == ["postRecap"])
    }

    @Test func exportIsFinalsOnlyLocalizedAndNamedForTheRoom() {
        let driver = fixture(.liveController)
        let presenter = driver.presenter
        let file = presenter.exportFile(labels: Self.labels, timeLabel: { _ in "10:41" })
        #expect(file.fileName == "conclave-fixture-room-transcript.md")
        #expect(file.byteCount > 0 && presenter.exportBytes == file.byteCount)
        #expect(file.content.hasPrefix("# Meeting Transcript - room"))
        #expect(file.content.contains("## Transcript"))
        #expect(!file.content.contains("And then we probably need to dec"), "partial lines never export")
        #expect(file.content.contains("- 10:41 Avery Lee: So the deck is ready for review by Friday."))
        #expect(presenter.copyText(labels: Self.labels, timeLabel: { _ in "10:41" }) == file.content)
        #expect(TranscriptExportPolicy.fileName(roomId: "abc def/ghi") == "conclave-abc-def-ghi-transcript.md")
        #expect(TranscriptExportPolicy.fileName(roomId: "  ") == "conclave-meeting-transcript.md")
        let minutes = fixture(.minutes).presenter.exportFile(labels: Self.labels, timeLabel: { _ in "t" }).content
        #expect(minutes.contains("## Action Items") && minutes.contains("- Send the deck to the design group (Avery Lee - Friday)"))
    }

    @Test func startGoesOutAtOnceWhenEveryKeyIsThere() {
        let driver = fixture(.idle)
        let presenter = driver.presenter
        #expect(presenter.start())
        #expect(presenter.callLog == ["start"] && presenter.snapshot.status == .live)
        #expect(presenter.announcement?.kind == .started)
        let takeover = fixture(.takeover)
        #expect(takeover.presenter.start())
        #expect(takeover.presenter.callLog == ["takeover"])
        let relay = fixture(.relayUnavailable)
        #expect(!relay.presenter.start() && relay.presenter.callLog.isEmpty)
    }

    @Test func startSendsTheModelTheRoomWritesWith() throws {
        let host = RoomAIKey(source: "host", ownerId: nil)
        let room = RoomAIState(assistantModel: "claude-opus-5-5", anthropic: host, sarvam: host)
        let consent = AIConsentFixtures.accepted()
        let keys = RoomAIPresenter()
        consent.applyRoom(room)
        keys.applyRoom(room)
        let driver = TranscriptFixtureDriver(fixture: .idle, presenter: TranscriptPresenter(aiConsent: consent, roomAI: keys))
        driver.state.applyProviderKeyAvailability(openAI: false, sarvam: false)
        var sent: TranscriptStartOptions? = nil
        driver.presenter.onCommand = { sent = $0.options; return true }
        #expect(driver.presenter.start())
        let options = try #require(sent)
        #expect(options.transcriptModel == "saaras:v3" && options.qaModel == "claude-opus-5-5")
        #expect(AIProviderPolicy.startingLiveNotes(room: room, options: options) == ["Sarvam", "Anthropic"])
    }

    @Test func startingAgainAfterSomeoneElsesNotesAsksForAKeyAndCarriesOn() async throws {
        let keys = RoomAIPresenter()
        keys.applyRoom(RoomAIState())
        keys.perform = { _ in RoomAIConfigureResponse(state: RoomAIState(openai: RoomAIKey(source: "room", ownerId: "me")), error: nil) }
        let driver = TranscriptFixtureDriver(fixture: .liveFollower,
                                             presenter: TranscriptPresenter(aiConsent: AIConsentFixtures.accepted(), roomAI: keys))
        driver.state.applyCapabilities(start: true, takeover: true, stop: false, ask: true)
        driver.state.applyProviderKeyAvailability(openAI: false, sarvam: false)
        driver.state.sessionStatus = "ended"
        let transcript = driver.presenter
        #expect(transcript.snapshot.status == .ended && transcript.snapshot.offersStart)
        #expect(!transcript.start() && transcript.callLog.isEmpty)
        let request = try #require(keys.request(on: .transcript))
        request.editor.editKey("sk-abcdefghijklmnop")
        await keys.addRequestedKey()
        #expect(keys.request == nil && transcript.callLog.isEmpty, "the sheet closes first")
        keys.requestDidClose()
        #expect(transcript.callLog == ["start"])
    }

    @Test func liveNotesFailedPublishesOncePerSession() {
        let driver = fixture(.liveController)
        let presenter = driver.presenter
        let start = presenter.feedbackState.token.sequence
        driver.state.setIssue(.relayFailed)
        #expect(presenter.feedbackState.token.kind == .liveNotesFailed && presenter.feedbackState.token.sequence == start + 1)
        driver.state.recordFailedAttempts(TranscriptPhasePolicy.maxFailedAttempts)
        #expect(presenter.feedbackState.token.sequence == start + 1, "once per call session")
    }

    @Test func recapPolicyAndTheLeaveOverlay() {
        #expect(RecapPolicy.canPostToChat(isChatLocked: true, isHost: true, isAttendee: false, isJoined: true))
        #expect(!RecapPolicy.canPostToChat(isChatLocked: true, isHost: false, isAttendee: false, isJoined: true))
        #expect(!RecapPolicy.canPostToChat(isChatLocked: false, isHost: true, isAttendee: true, isJoined: true))
        #expect(RecapPolicy.offersRecap(canPostToChat: true, phase: .live, hasContent: true))
        #expect(!RecapPolicy.offersRecap(canPostToChat: true, phase: .live, hasContent: false))
        #expect(!RecapPolicy.offersRecap(canPostToChat: true, phase: .ended, hasContent: true))
        let guest = CTL2LeaveEndTests.Harness(CTL2LeaveEndTests.joined())
        guest.controls.applyRecap(RecapControlsState(offersRecap: true, isPostingBeforeEnd: false))
        #expect(!guest.leave.offersRecap, "only someone who can end for everyone gets the recap")
        let host = CTL2LeaveEndTests.Harness(CTL2LeaveEndTests.joined(isAdmin: true))
        host.controls.applyRecap(RecapControlsState(offersRecap: true, isPostingBeforeEnd: false))
        #expect(host.leave.offersRecap && host.leave.endPhase == .idle)
    }

    @Test func postRecapAndEndEndsOnTheAnswerAndNotAtThirtySeconds() {
        let host = CTL2LeaveEndTests.Harness(CTL2LeaveEndTests.joined(isAdmin: true))
        let recap = RecapCoordinator()
        let clock = Clock()
        recap.now = { clock.millis }
        recap.sleep = TRN2TranscriptPanelTests.longSleep
        var sent = 0
        recap.sendRecap = { _ in sent += 1; return true }
        recap.endCall = { _ = host.controls.finishRecapAndEnd() }
        recap.onChange = {
            host.controls.applyRecap(RecapControlsState(offersRecap: true, isPostingBeforeEnd: recap.isPostingBeforeEnd))
        }
        var recapCommands: [RecapCommandKind] = []
        host.controls.onRecap = { kind in
            recapCommands.append(kind)
            switch kind {
            case .postAndEnd: return recap.postAndEnd()
            case .endNow: recap.endNow(); return true
            case .postOnly: return recap.postToChat()
            }
        }
        host.controls.applyRecap(RecapControlsState(offersRecap: true, isPostingBeforeEnd: false))
        _ = host.controls.selectLeaveMenuItem(LeaveControlPolicy.endItemId)
        let id = host.leave.confirmationId
        #expect(id != 0 && host.leave.offersRecap)
        #expect(host.controls.confirmEndForEveryone(id: id, postRecap: true) == .dispatched)
        #expect(sent == 1 && recapCommands == [.postAndEnd] && host.endCommands == 0)
        #expect(host.leave.confirmationId == 0 && host.leave.endPhase == .postingRecap)
        #expect(host.controls.feedbackState.token.kind == .recapPostingStarted)

        recap.noteAssistantAnswerSettled(answerId: recap.requestedAnswerId, atMillis: clock.millis - 5_000, failed: false)
        #expect(host.endCommands == 0)
        recap.noteAssistantAnswerSettled(answerId: recap.requestedAnswerId, atMillis: clock.millis + 10, failed: false)
        #expect(host.endCommands == 1 && recap.endCount == 1 && host.leave.endPhase != .postingRecap)

        let capped = RecapCoordinator()
        let capClock = Clock()
        capped.now = { capClock.millis }
        capped.sleep = TRN2TranscriptPanelTests.longSleep
        var ended = 0
        capped.sendRecap = { _ in true }
        capped.endCall = { ended += 1 }
        #expect(capped.postAndEnd() && capped.isPostingBeforeEnd && capped.hasCapTimer)
        capClock.millis += 29_000
        capped.expireIfDue()
        #expect(ended == 0)
        capClock.millis += 1_000
        let late = capped.requestedAnswerId
        capped.expireIfDue()
        #expect(ended == 0 && !capped.isPostingBeforeEnd && capped.phase == .failed && capped.endFailure == 1)
        capped.noteAssistantAnswerSettled(answerId: late, atMillis: capClock.millis + 1, failed: false)
        #expect(ended == 0, "a recap that comes after the host was told it failed ends nothing")
        #expect(capped.postAndEnd() && capped.endFailure == 0)
        capped.noteAssistantAnswerSettled(answerId: capped.requestedAnswerId, atMillis: capClock.millis + 1, failed: true)
        #expect(ended == 0 && !capped.isPostingBeforeEnd && capped.phase == .failed && capped.endFailure == 2)
        #expect(capped.postAndEnd())
        capped.noteAssistantAnswerSettled(answerId: capped.requestedAnswerId, atMillis: capClock.millis + 1, failed: false)
        #expect(ended == 1 && capped.phase == .posted)

        let now = RecapCoordinator()
        var nowEnded = 0
        now.sleep = TRN2TranscriptPanelTests.longSleep
        now.sendRecap = { _ in true }
        now.endCall = { nowEnded += 1 }
        now.postAndEnd()
        now.endNow()
        #expect(nowEnded == 1)
        let refused = RecapCoordinator()
        refused.sendRecap = { _ in false }
        #expect(!refused.postAndEnd() && refused.phase == .failed && refused.endFailure == 1)
        #expect(!refused.postToChat() && refused.endFailure == 0, "only a recap before the end keeps a call open")
    }

    @Test func aRecapTheCoreCannotSendLeavesTheCallOpenAndEndNowNeedsPosting() throws {
        let host = CTL2LeaveEndTests.Harness(CTL2LeaveEndTests.joined(isAdmin: true))
        host.controls.onRecap = { _ in false }
        host.controls.applyRecap(RecapControlsState(offersRecap: true, isPostingBeforeEnd: false))
        _ = host.controls.selectLeaveMenuItem(LeaveControlPolicy.endItemId)
        let id = host.leave.confirmationId
        #expect(host.controls.confirmEndForEveryone(id: id, postRecap: true) == .ignored)
        #expect(host.endCommands == 0 && host.leave.endPhase == .idle && host.leave.offersRecap)
        #expect(host.controls.endNowDuringRecap() == .ignored)
        host.stage.applyNotices(StageNoticeInputs.make(callSession: 1, isHost: true, recapFailure: 1))
        let banner = try #require(host.stage.banner)
        #expect(banner.kind == NoticeKind.recapFailed && banner.isDismissible)
        host.stage.performNoticeAction(noticeId: banner.id, actionId: NoticeAction.retry)
        #expect(host.leave.confirmationId != 0 && host.leave.offersRecap, "both ways to end are offered again")
        #expect(host.controls.confirmEndForEveryone(id: host.leave.confirmationId, postRecap: false) == .dispatched)
        #expect(host.endCommands == 1 && host.leave.endPhase == .ending)

        let plain = CTL2LeaveEndTests.Harness(CTL2LeaveEndTests.joined(isAdmin: true))
        plain.controls.onRecap = { _ in Issue.record("no recap without the offer"); return true }
        _ = plain.controls.selectLeaveMenuItem(LeaveControlPolicy.endItemId)
        #expect(plain.controls.confirmEndForEveryone(id: plain.leave.confirmationId, postRecap: true) == .dispatched)
        #expect(plain.endCommands == 1)
    }

    @Test func minutesRecapCoordinatorPhases() {
        let recap = RecapCoordinator()
        let clock = Clock()
        recap.now = { clock.millis }
        recap.sleep = TRN2TranscriptPanelTests.longSleep
        var changes = 0
        recap.sendRecap = { _ in true }
        recap.onChange = { changes += 1 }
        #expect(recap.postToChat() && recap.phase == .posting)
        #expect(!recap.postToChat())
        recap.noteAssistantAnswerSettled(answerId: recap.requestedAnswerId, atMillis: clock.millis + 1, failed: false)
        #expect(recap.phase == .posted && changes == 2)
        #expect(recap.postToChat())
        clock.millis += RecapPolicy.capMillis
        recap.expireIfDue()
        #expect(recap.phase == .failed)
        recap.reset()
        #expect(recap.phase == .idle && !recap.hasCapTimer)
    }

    #if os(macOS)
    @Test func whoeverStartedTheNotesCanStopThemWithoutBeingHost() async throws {
        let rig = AISendRig(notes: ["OpenAI"])
        rig.viewModel.socketManager.testTranscriptToken = TranscriptTokenResponse(
            roomId: "room-a", workerUrl: "http://127.0.0.1:9", token: "t", expiresAt: 0,
            capabilities: TranscriptTokenCapabilities(start: true, takeover: true, stop: false, ask: true, relayAudio: false))
        rig.viewModel.applyLocalJoinIdentity(SfuJoinIdentity(userKey: "guest-ivy", userId: "guest-ivy#s"), isHostHint: false)
        try await rig.connect()
        try await rig.serverSends(AISendRig.room())
        let transcript = rig.viewModel.shell.transcript
        transcript.apply(rig.viewModel.makeTranscriptInputs())
        rig.session("live", controller: "guest-ivy#s")
        #expect(transcript.snapshot.canStop && transcript.snapshot.canPause)
        #expect(transcript.pause() && rig.worker.sent == ["session.pause"])
        rig.session("paused", controller: "guest-ivy#s")
        #expect(transcript.resume() && rig.worker.sent == ["session.pause", "session.resume"])
        rig.session("paused", controller: "guest-ivy#s")
        transcript.requestStop()
        #expect(transcript.confirmStop() && rig.worker.sent == ["session.pause", "session.resume", "session.stop"])
        rig.session("live", controller: "guest-ivy#another-tab")
        #expect(!transcript.snapshot.canStop)
    }
    #endif

    @Test func viewPolicyTables() {
        #expect(TranscriptViewPolicy.body(phase: .idle, relay: .unavailable, hasContent: false) == .relayUnavailable)
        #expect(TranscriptViewPolicy.body(phase: .takeoverNeeded, relay: .available, hasContent: true) == .startCard)
        #expect(TranscriptViewPolicy.body(phase: .ended, relay: .unavailable, hasContent: true) == .content)
        #expect(TranscriptViewPolicy.status(phase: .live, link: .reconnecting) == .reconnecting)
        #expect(TranscriptViewPolicy.status(phase: .ended, link: .reconnecting) == .ended)
        #expect(TranscriptViewPolicy.canStop(isAllowed: true, phase: .live))
        #expect(!TranscriptViewPolicy.canStop(isAllowed: true, phase: .ended))
        #expect(TranscriptAnnouncementPolicy.transition(from: .starting, to: .live) == .started)
        #expect(TranscriptAnnouncementPolicy.transition(from: .live, to: .paused) == .paused)
        #expect(TranscriptAnnouncementPolicy.transition(from: .stopping, to: .ended) == .stopped)
        #expect(TranscriptAnnouncementPolicy.transition(from: .loading, to: .idle) == nil)
        #expect(AskRowPolicy.state(status: .streaming, answer: "", isUnsent: false, isTimedOut: false, settledError: false) == .thinking)
        #expect(AskRowPolicy.state(status: .streaming, answer: "x", isUnsent: false, isTimedOut: true, settledError: false) == .timedOut)
        #expect(AskRowPolicy.state(status: .error, answer: "", isUnsent: true, isTimedOut: false, settledError: false) == .notSent)
        #expect(TranscriptTab.allCases.count == 3 && StopPhase.allCases.count == 4 && RecapPhase.allCases.count == 4
                && AskRowState.allCases.count == 6 && MinutesSection.allCases.count == 6)
    }
}
#endif
