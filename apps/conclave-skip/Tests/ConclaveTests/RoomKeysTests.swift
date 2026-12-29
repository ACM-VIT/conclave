#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct RoomKeysTests {
    private func room(_ name: String) throws -> RoomAIState {
        let url = try #require(Bundle.module.url(forResource: "RoomAIFixtures", withExtension: "json"))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let states = try #require(json["states"] as? [String: Any])
        return try JSONDecoder().decode(RoomAIState.self, from: JSONSerialization.data(withJSONObject: try #require(states[name])))
    }

    private func call(_ name: String) async throws -> AISendRig {
        let rig = AISendRig(notes: ["OpenAI", "Sarvam"])
        try await rig.connect()
        rig.viewModel.transcriptState.setRelay(.available)
        workerHidesItsKeys(rig, status: "idle")
        try await rig.serverSends(try room(name))
        return rig
    }

    private func workerHidesItsKeys(_ rig: AISendRig, status: String) {
        rig.say(["type": "snapshot", "session": ["status": status, "transcriptModel": "gpt-live-transcribe", "qaModel": "gpt-5.6-terra"],
                 "globalOpenAiKeyAvailable": false,
                 "globalProviderKeysAvailable": ["openai": false, "anthropic": false, "sarvam": false]])
    }

    private func isReady(_ transcript: TranscriptPresenter, typed key: String = "") -> Bool {
        TranscriptKeyPolicy.hasRequiredKeys(picked: transcript.drafts.provider, keys: transcript.snapshot.keys, providerKey: key,
                                            assistantKey: "")
    }

    @Test func notesStartOnTheServersKeysAndAgainAfterTheyEnd() async throws {
        let rig = try await call("deploymentKeys")
        let transcript = rig.viewModel.shell.transcript
        transcript.panelDidOpen(destination: .transcriptLive)
        #expect(transcript.snapshot.coverage == .covered && !transcript.snapshot.needsProviderKey && !transcript.drafts.optionsExpanded)
        #expect(isReady(transcript))
        #expect(transcript.start(options: TranscriptKeyPolicy.options(picked: .openAI, assistantModel: "gpt-5.6-terra",
                                                                      keys: transcript.snapshot.keys, providerKey: "", assistantKey: "")))
        let start = try #require(rig.worker.messages.last)
        #expect(start["type"] as? String == "session.start" && start["apiKey"] == nil && start["assistantApiKey"] == nil)

        workerHidesItsKeys(rig, status: "live")
        workerHidesItsKeys(rig, status: "idle")
        #expect(transcript.snapshot.phase == .ended && transcript.snapshot.offersStart && isReady(transcript))
        #expect(transcript.start(options: TranscriptKeyPolicy.options(picked: .openAI, assistantModel: "gpt-5.6-terra",
                                                                      keys: transcript.snapshot.keys, providerKey: "", assistantKey: "")))
        #expect(rig.worker.sent.filter { $0 == "session.start" }.count == 2)
        let again = try #require(rig.worker.messages.last { $0["type"] as? String == "session.start" })
        #expect(again["apiKey"] == nil && again["assistantApiKey"] == nil && again["requestId"] as? String != start["requestId"] as? String)
    }

    @Test func aRoomWithoutAKeyAsksForOneUntilAHostSharesTheirs() async throws {
        let rig = try await call("noKeys")
        let transcript = rig.viewModel.shell.transcript
        #expect(transcript.snapshot.coverage == .needsKeys && transcript.snapshot.needsProviderKey)
        #expect(!isReady(transcript) && isReady(transcript, typed: "sk"))
        try await rig.serverSends(try room("hostKey"))
        #expect(transcript.snapshot.coverage == .covered && isReady(transcript))
    }

    @Test func theRoomsCaptionModelDecidesWhichKeyIsNeeded() async throws {
        let rig = try await call("sarvamCaptions")
        let transcript = rig.viewModel.shell.transcript
        transcript.panelDidOpen(destination: .transcriptLive)
        #expect(transcript.drafts.provider == .sarvam && transcript.snapshot.keys.roomPicksProvider)
        #expect(transcript.snapshot.keys.provider(picked: .openAI) == .sarvam, "the form shows the company that gets the audio")
        #expect(transcript.snapshot.coverage == .sarvamNeedsOpenAI && transcript.snapshot.needsAssistantKey)
        let options = TranscriptKeyPolicy.options(picked: .openAI, assistantModel: "gpt-5.6-terra", keys: transcript.snapshot.keys,
                                                  providerKey: "sk", assistantKey: "sk")
        #expect(options.transcriptModel == "saaras:v3" && options.apiKey == nil && options.assistantApiKey == "sk")
        try await rig.serverSends(try room("captionsOnly"))
        #expect(transcript.snapshot.coverage == .covered, "no minutes and no questions, so no text key")
    }

    @Test func startWaitsForTheRoomsSettingsAfterALostConnection() async throws {
        let rig = try await call("deploymentKeys")
        let transcript = rig.viewModel.shell.transcript
        rig.consent.roomConnectionLost()
        #expect(transcript.snapshot.coverage == .unknown && !transcript.snapshot.needsProviderKey && !isReady(transcript))
        rig.viewModel.socketManager.onRoomAIChanged?(try room("deploymentKeys"))
        #expect(await settle { transcript.snapshot.coverage == .covered })
    }
}
#endif
