#if !SKIP
import Testing
@testable import Conclave

@MainActor
struct SpeakingBarsTests {
    private let stage = StagePresenter(shell: MeetingShellPresenter(defaults: IsolatedDefaults.make()))

    private func show(isRecovering: Bool) {
        stage.apply(StageInputs.make(callSession: 1, isInCall: true, localUserId: "you", participants: [
            StageParticipantInput.make(userId: "you", displayName: "You", isLocal: true),
            StageParticipantInput.make(userId: "maya", displayName: "Maya", joinSerial: 1),
            StageParticipantInput.make(userId: "leo", displayName: "Leo", joinSerial: 2),
        ], isRecovering: isRecovering))
    }

    private var speakers: [String] { ["you", "maya", "leo"].filter { stage.speaking.isSpeaking($0) } }

    @Test func nobodySpeaksOnTheStageWhileTheCallReconnects() {
        show(isRecovering: false)
        stage.speakerChanged("maya", atMillis: 1_000)
        #expect(speakers == ["maya"])
        let places = stage.layout.slots.map(\.id)

        show(isRecovering: true)
        #expect(speakers.isEmpty)
        #expect(stage.layout.slots.map(\.id) == places, "nobody changes places because of it")
        stage.speakerChanged("leo", atMillis: 2_000)
        #expect(speakers.isEmpty)

        show(isRecovering: false)
        #expect(speakers == ["leo"])
    }
}
#endif
