#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct CaptionOrderTests {
    private final class Clock {
        var millis = 5_000_000.0
    }

    private static let firstNotes = 1_766_500_000_000.0
    private static let laterNotes = 1_766_500_900_000.0

    private let rig: AISendRig
    private let clock = Clock()

    init() async throws {
        let defaults = IsolatedDefaults.make()
        CaptionsPreference.set(true, defaults: defaults)
        rig = AISendRig(notes: ["OpenAI"], assistant: ["OpenAI"], defaults: defaults)
        let clock = clock
        rig.viewModel.stage.captions.now = { clock.millis }
        rig.viewModel.stage.captions.sleep = { _ in try? await Task.sleep(nanoseconds: 60_000_000_000) }
        try await rig.connect()
        snapshot()
        try #require(rig.viewModel.stage.captionsActive)
    }

    private var strip: [String] {
        rig.viewModel.stage.captions.flushPending()
        return rig.viewModel.stage.captions.lines.map { $0.speakerName + ": " + $0.text + ($0.isFinal ? "." : "") }
    }

    private func segment(_ sequence: Int, _ speaker: String, _ text: String, isFinal: Bool) -> [String: Any] {
        ["itemId": "line-\(sequence)", "sequence": sequence, "speakerUserId": speaker.lowercased(), "speakerDisplayName": speaker,
         "text": text, "startMs": Self.firstNotes + Double(sequence) * 1_000.0, "isFinal": isFinal]
    }

    private func says(_ sequence: Int, _ speaker: String, _ text: String) {
        clock.millis += 200
        rig.say(["type": "segment.delta", "delta": ["itemId": "line-\(sequence)", "sequence": sequence, "text": text,
                                                    "startMs": Self.firstNotes,
                                                    "speaker": ["userId": speaker.lowercased(), "displayName": speaker]]])
    }

    private func finishes(_ sequence: Int, _ speaker: String, _ text: String) {
        clock.millis += 200
        rig.say(["type": "segment.final", "segment": segment(sequence, speaker, text, isFinal: true)])
    }

    private func snapshot(finished: [[String: Any]] = [], open: [[String: Any]] = [], startedAt: Double = CaptionOrderTests.firstNotes) {
        rig.say(["type": "snapshot", "segments": finished, "partials": open,
                 "session": ["status": "live", "transcriptModel": AISendRig.openAITranscribe, "qaModel": AISendRig.gpt,
                             "controller": ["userId": "bob", "displayName": "bob"], "startedAt": startedAt]])
    }

    private func reconnects(finished: [[String: Any]] = [], open: [[String: Any]] = [],
                            startedAt: Double = CaptionOrderTests.firstNotes) async throws {
        rig.worker.onClosed?(nil)
        try await rig.connect()
        try #require(rig.viewModel.stage.captionsActive)
        snapshot(finished: finished, open: open, startedAt: startedAt)
    }

    private func isSilent(forMillis millis: Double) {
        clock.millis += millis
        rig.viewModel.stage.captions.hideIfSilent()
    }

    @Test func aNewSpeakerIsShownAfterAReconnectThatFinishedBothLines() async throws {
        says(1, "Avery", "the deck")
        says(2, "Ben", "wait")
        #expect(strip == ["Avery: the deck", "Ben: wait"])
        try await reconnects(finished: [segment(1, "Avery", "the deck is ready", isFinal: true),
                                        segment(2, "Ben", "wait a moment", isFinal: true)])
        #expect(strip == ["Avery: the deck is ready.", "Ben: wait a moment."])
        says(3, "Cai", "one question")
        #expect(strip == ["Cai: one question"])
    }

    @Test func aReconnectKeepsThePlaceOfSomebodyWhoStillTalks() async throws {
        says(1, "Avery", "the deck")
        says(2, "Ben", "wait")
        try await reconnects(finished: [segment(2, "Ben", "wait a moment", isFinal: true), segment(3, "Dee", "hello", isFinal: true)],
                             open: [segment(1, "Avery", "the deck is ready", isFinal: false)])
        #expect(strip == ["Avery: the deck is ready", "Ben: wait a moment."], "Dee's words are history")
        says(4, "Cai", "one question")
        #expect(strip == ["Avery: the deck is ready", "Cai: one question"])
    }

    @Test func wordsThatAReconnectBringsStayAsLongAsWordsJustHeard() async throws {
        says(1, "Avery", "the deck")
        says(2, "Ben", "wait")
        clock.millis += 5_000
        try await reconnects(finished: [segment(2, "Ben", "wait", isFinal: true)],
                             open: [segment(1, "Avery", "the deck is ready", isFinal: false)])
        isSilent(forMillis: 1_000)
        #expect(strip == ["Avery: the deck is ready"])
        isSilent(forMillis: 5_000)
        #expect(strip.isEmpty)
    }

    @Test func otherNotesAfterAReconnectStartWithAnEmptyStrip() async throws {
        says(7, "Avery", "the deck")
        finishes(8, "Ben", "wait a moment")
        try await reconnects(startedAt: Self.laterNotes)
        #expect(strip.isEmpty)
        finishes(1, "Cai", "a new topic")
        #expect(strip == ["Cai: a new topic."])
    }

    @Test func aLateCorrectionNeverReplacesSomebodysNewerSentence() {
        finishes(1, "Avery", "the duck is ready")
        finishes(2, "Ben", "send it over")
        finishes(1, "Avery", "the deck is ready")
        #expect(strip == ["Ben: send it over."])
        finishes(2, "Ben", "send it over today")
        #expect(strip == ["Ben: send it over today."])
        says(3, "Cai", "done")
        finishes(2, "Ben", "send it over now")
        #expect(strip == ["Cai: done"])
        isSilent(forMillis: 6_000)
        finishes(1, "Avery", "the decks are ready")
        #expect(strip.isEmpty, "an older sentence does not come back to an empty strip")
        finishes(3, "Cai", "done already")
        #expect(strip == ["Cai: done already."])
    }

    @Test func aLateCorrectionAfterAReconnectStaysBehindNewerSentences() async throws {
        finishes(1, "Avery", "the duck is ready")
        try await reconnects(finished: [segment(1, "Avery", "the duck is ready", isFinal: true),
                                        segment(2, "Ben", "send it over", isFinal: true)])
        isSilent(forMillis: 6_000)
        finishes(1, "Avery", "the deck is ready")
        #expect(strip.isEmpty)
    }

    @Test func aCorrectionStillChangesTheLineThatIsShown() {
        says(1, "Avery", "the duck")
        says(2, "Ben", "wait")
        finishes(1, "Avery", "the duck is ready")
        finishes(1, "Avery", "the deck is ready")
        #expect(strip == ["Avery: the deck is ready.", "Ben: wait"])
    }

    @Test func aShortSentenceOfAThirdPersonTakesThePlaceThatIsFree() {
        says(1, "Avery", "the deck")
        says(2, "Ben", "wait")
        says(3, "Cai", "one")
        #expect(strip == ["Avery: the deck", "Ben: wait"])
        finishes(2, "Ben", "wait a moment")
        finishes(3, "Cai", "one question")
        #expect(strip == ["Avery: the deck", "Cai: one question."])
    }
}
#endif
