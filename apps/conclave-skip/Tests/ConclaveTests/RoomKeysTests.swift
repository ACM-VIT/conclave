#if os(macOS) && !SKIP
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

    private func workerHidesItsKeys(_ rig: AISendRig, status: String, transcriptModel: String = "gpt-live-transcribe") {
        rig.say(["type": "snapshot", "session": ["status": status, "transcriptModel": transcriptModel, "qaModel": "gpt-5.6-terra"],
                 "globalOpenAiKeyAvailable": false,
                 "globalProviderKeysAvailable": ["openai": false, "anthropic": false, "sarvam": false]])
    }

    private func starts(_ rig: AISendRig) -> [[String: Any]] {
        rig.worker.messages.filter { $0["type"] as? String == "session.start" }
    }

    private func opened(_ name: String) async throws -> (rig: AISendRig, transcript: TranscriptPresenter, keys: RoomAIPresenter) {
        let rig = try await call(name)
        let transcript = rig.viewModel.shell.transcript
        transcript.panelDidOpen(destination: .transcriptLive)
        return (rig, transcript, rig.viewModel.shell.roomAI)
    }

    @Test func notesStartOnTheServersKeysAndAgainAfterTheyEnd() async throws {
        let (rig, transcript, keys) = try await opened("deploymentKeys")
        #expect(transcript.start() && keys.request == nil)
        workerHidesItsKeys(rig, status: "live")
        workerHidesItsKeys(rig, status: "idle")
        #expect(transcript.snapshot.phase == .ended && transcript.snapshot.offersStart)
        #expect(transcript.start() && keys.request == nil)
        let sent = starts(rig)
        try #require(sent.count == 2)
        #expect(sent.allSatisfy { $0["apiKey"] == nil && $0["assistantApiKey"] == nil })
        #expect(sent[0]["requestId"] as? String != sent[1]["requestId"] as? String)
    }

    @Test func aRoomWithoutAKeyAsksForOneUntilAHostSharesTheirs() async throws {
        let (rig, transcript, keys) = try await opened("noKeys")
        #expect(!transcript.start() && keys.request(on: .transcript)?.editor.choices == [.openai, .sarvam])
        try await rig.serverSends(try room("hostKey"))
        #expect(keys.request == nil && starts(rig).isEmpty)
        keys.requestDidClose()
        #expect(starts(rig).count == 1)
    }

    @Test func theRoomsCaptionModelDecidesWhichKeyIsNeeded() async throws {
        let (rig, transcript, keys) = try await opened("sarvamCaptions")
        #expect(!transcript.start() && keys.request?.editor.choices == [.openai, .anthropic], "only the written notes need a key")
        try await rig.serverSends(try room("captionsOnly"))
        keys.requestDidClose()
        #expect(starts(rig).map { $0["transcriptModel"] as? String } == ["saaras:v3"], "no minutes and no questions, so no text key")
    }

    @Test func aTypedKeyNeverGoesToTheOtherCompany() async throws {
        let (rig, transcript, keys) = try await opened("noKeys")
        var checked: [RoomAICommand] = []
        keys.perform = { command in
            checked.append(command)
            return RoomAIConfigureResponse.unanswered
        }
        #expect(!transcript.start())
        try #require(keys.request).editor.editKey("sk-abcdefghijklmnop")
        try await rig.serverSends(try room("sarvamCaptionsWithoutKeys"))
        #expect(keys.request?.editor.key == "sk-abcdefghijklmnop", "another host picked Sarvam while this person typed")
        await keys.addRequestedKey()
        #expect(checked.map(\.provider) == [.openai] && starts(rig).isEmpty)
        #expect(rig.worker.messages.allSatisfy { $0["apiKey"] == nil && $0["assistantApiKey"] == nil })
    }

    @Test func endedNotesStartAgainWithTheCompanyThatWroteThem() async throws {
        let (rig, transcript, _) = try await opened("deploymentKeys")
        workerHidesItsKeys(rig, status: "live", transcriptModel: "saaras:v3")
        workerHidesItsKeys(rig, status: "idle", transcriptModel: "saaras:v3")
        #expect(transcript.snapshot.phase == .ended && transcript.start())
        #expect(starts(rig).map { $0["transcriptModel"] as? String } == ["saaras:v3"])
        #expect(RoomAIPolicy.listeningModel(in: try room("hostKey"), lastNotes: .sarvam) == "gpt-live-transcribe", "Sarvam has no key now")
        #expect(RoomAIPolicy.listeningModel(in: try room("sarvamCaptions"), lastNotes: .openAI) == "saaras:v3", "the room's choice wins")
    }

    @Test func aRoomWithOnlyASarvamKeyListensWithSarvam() async throws {
        let (rig, transcript, _) = try await opened("onlySarvamKey")
        #expect(transcript.start())
        #expect(starts(rig).map { $0["transcriptModel"] as? String } == ["saaras:v3"])
    }

    @Test func aKeyTheTranscriptWorkerHoldsCountsForNotesOnly() async throws {
        let (rig, transcript, keys) = try await opened("noKeys")
        rig.say(["type": "snapshot", "session": ["status": "idle", "transcriptModel": "gpt-live-transcribe", "qaModel": "gpt-5.6-terra"],
                 "globalProviderKeysAvailable": ["openai": true, "sarvam": false]])
        #expect(keys.status(.notes) == .on && keys.status(.assistant) == .needsKey && keys.keyStatus(.openai) == .missing)
        #expect(transcript.start() && keys.request == nil)
    }

    @Test func startWaitsForTheRoomsSettingsAfterALostConnection() async throws {
        let (rig, transcript, _) = try await opened("deploymentKeys")
        rig.consent.roomConnectionLost()
        #expect(!transcript.start() && starts(rig).isEmpty)
        rig.viewModel.socketManager.onRoomAIChanged?(try room("deploymentKeys"))
        #expect(await settle { self.starts(rig).count == 1 })
    }
}
#endif
