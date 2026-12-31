#if !SKIP
import Testing
@testable import Conclave

@MainActor
struct TilePictureTests {
    private let stage = StagePresenter(shell: MeetingShellPresenter(defaults: IsolatedDefaults.make()))

    private func show(own: String? = nil, maya: String? = nil) {
        stage.apply(StageInputs.make(callSession: 1, isInCall: true, localUserId: "you", participants: [
            StageParticipantInput.make(userId: "you", displayName: "You", isLocal: true, isCameraOff: own == nil, videoKey: own ?? ""),
            StageParticipantInput.make(userId: "maya", displayName: "Maya", isCameraOff: maya == nil, joinSerial: 1, videoKey: maya ?? ""),
        ]))
    }

    private func picture(_ userId: String) -> TilePicture { stage.tileChrome.entry(for: userId).picture }

    @Test func theAvatarStaysFromTheFirstMomentUntilThePictureIsDrawn() {
        show(own: "", maya: "")
        #expect(picture("you").isWaiting && picture("maya").isWaiting)
        show(own: "camera", maya: "a")
        #expect(picture("you").isWaiting && picture("maya").isWaiting)
        picture("maya").drawn(inTurn: picture("maya").turn)
        #expect(!picture("maya").isWaiting)
        #expect(picture("you").isWaiting)
    }

    @Test func aCameraThatIsOffWaitsForNothing() {
        show()
        #expect(!picture("you").isWaiting && !picture("maya").isWaiting)
    }

    @Test func aReplacedTrackKeepsTheLastPicture() {
        show(own: "camera", maya: "a")
        picture("maya").drawn(inTurn: picture("maya").turn)
        let turn = picture("maya").turn
        show(own: "camera", maya: "b")
        #expect(!picture("maya").isWaiting)
        #expect(picture("maya").turn == turn)
    }

    @Test func aRemoteCameraThatLosesItsTrackWaitsAgain() {
        show(own: "camera", maya: "a")
        picture("maya").drawn(inTurn: picture("maya").turn)
        show(own: "camera", maya: "")
        #expect(picture("maya").isWaiting)
        show(own: "camera", maya: "b")
        #expect(picture("maya").isWaiting)
    }

    @Test func ownPictureStaysWhileTheCameraRestartsOnIphone() {
        show(own: "camera")
        picture("you").drawn(inTurn: picture("you").turn)
        show(own: "")
        show(own: "camera")
        #expect(!picture("you").isWaiting)
    }

    @Test func aCameraTurnedOnAgainIgnoresThePictureFromBefore() {
        show(own: "camera", maya: "a")
        let before = picture("maya").turn
        picture("maya").drawn(inTurn: before)
        show(own: "camera")
        show(own: "camera", maya: "a")
        picture("maya").drawn(inTurn: before)
        #expect(picture("maya").isWaiting)
        picture("maya").drawn(inTurn: picture("maya").turn)
        #expect(!picture("maya").isWaiting)
    }
}
#endif
