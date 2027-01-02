#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
private final class HandoverClock {
    private var waiting: [CheckedContinuation<Void, Never>] = []
    private(set) var asked: [Double] = []

    func sleep(_ millis: Double) async {
        asked.append(millis)
        await withCheckedContinuation { waiting.append($0) }
    }

    func ring() async {
        _ = await settle { !self.waiting.isEmpty }
        finish()
        for _ in 0..<50 { await Task.yield() }
    }

    func finish() {
        for wait in waiting { wait.resume() }
        waiting = []
    }
}

private func person(_ id: String, isLocal: Bool = false, isMuted: Bool = false, hasCamera: Bool = true, isSharing: Bool = false,
                    hasShareVideo: Bool = true, serial: Int) -> StageParticipantInput {
    StageParticipantInput.make(userId: id, displayName: id.capitalized, isLocal: isLocal, isMuted: isMuted, isCameraOff: !hasCamera,
                               isScreenSharing: isSharing, joinSerial: serial, videoKey: hasCamera ? "track:" + id : "",
                               shareVideoKey: isSharing && hasShareVideo ? "track:share:" + id : "")
}

private func inputs(_ people: [StageParticipantInput], share: String = "", browser: Bool = false,
                    isCameraPaused: Bool = false) -> StageInputs {
    StageInputs.make(callSession: 1, isInCall: true, localUserId: "you", participants: people, isBrowserActive: browser,
                     screenShareUserId: share, isCameraPaused: isCameraPaused)
}

private let you = person("you", isLocal: true, serial: 0)
private let maya = person("maya", serial: 1)
private let leo = person("leo", serial: 2)

private let mayaStartsSharing = inputs([you, person("maya", isSharing: true, hasShareVideo: false, serial: 1), leo], share: "maya")
private let mayaSharesVideo = inputs([you, person("maya", isSharing: true, serial: 1), leo], share: "maya")
private let mayasShare = PipTargetChoice(slotId: "share:maya", userId: "maya", isShare: true)

private func choice(_ id: String) -> PipTargetChoice {
    PipTargetChoice(slotId: StageSlot.participantId(id), userId: id, isShare: false)
}

private final class ChangeCount: @unchecked Sendable {
    var value = 0
}

@MainActor
private func changes(of read: @escaping () -> Void, when change: () -> Void) -> Int {
    let count = ChangeCount()
    withObservationTracking(read) { count.value += 1 }
    change()
    return count.value
}

@MainActor
private final class Rig {
    let stage = StagePresenter(shell: MeetingShellPresenter(defaults: IsolatedDefaults.make()))
    let clock = HandoverClock()
    var pip: PipWindowPresenter { stage.pip }

    init(_ start: StageInputs = inputs([you, maya, leo]), isShowing: Bool = true) {
        let clock = self.clock
        stage.pip.sleep = { millis in await clock.sleep(millis) }
        stage.setViewport(StageViewport(width: 390, height: 844, insetTop: 103, insetBottom: 98, insetLeading: 0, insetTrailing: 0,
                                        widthClass: StageSizeClass.compact, heightClass: StageSizeClass.regular, placement: .bottomBar))
        stage.apply(start)
        pip.setShowing(isShowing)
    }

    func talk(_ id: String, from start: Double, for millis: Double) {
        for at in stride(from: start, through: start + millis, by: 250) { pip.heard(id, atMillis: at) }
    }
}

struct PipSpeakerTests {
    private func follow(_ sounds: [(id: String, at: Double)]) -> String {
        var hold = PipSpeakerHold.none
        for sound in sounds { hold = PipSpeakerPolicy.heard(hold, loudestUserId: sound.id, nowMillis: sound.at) }
        return hold.userId
    }

    private func talk(_ id: String, from start: Double, to end: Double) -> [(id: String, at: Double)] {
        stride(from: start, through: end, by: 250).map { (id: id, at: $0) }
    }

    @Test func aShortNoiseChangesNothingAndOneSecondOfTalkingDoes() {
        #expect(follow(talk("maya", from: 0, to: 750)).isEmpty)
        #expect(follow(talk("maya", from: 0, to: 1_000)) == "maya")
        #expect(follow([(id: "maya", at: 0), (id: "", at: 300), (id: "maya", at: 2_000)]).isEmpty)
    }

    @Test func aBreathBetweenWordsDoesNotStartTheCountAgain() {
        #expect(follow([(id: "leo", at: 0), (id: "leo", at: 400), (id: "", at: 700), (id: "leo", at: 1_050)]) == "leo")
    }

    @Test func thePersonShownStaysForAWhileAndIsKeptInSilence() {
        let shown = talk("maya", from: 0, to: 1_000)
        #expect(follow(shown + talk("leo", from: 1_250, to: 2_500)) == "maya")
        #expect(follow(shown + talk("leo", from: 1_250, to: 3_500)) == "leo")
        #expect(follow(shown + [(id: "", at: 60_000)]) == "maya")
    }

    @Test func twoPeopleTalkingInTurnsDoNotMakeTheWindowJump() {
        var sounds = talk("maya", from: 0, to: 1_000)
        for turn in 0..<12 { sounds.append((id: turn % 2 == 0 ? "leo" : "maya", at: 4_000 + Double(turn) * 400)) }
        #expect(follow(sounds) == "maya")
    }
}

struct PipShapeTests {
    private func shape(_ width: Int, _ height: Int, isGroup: Bool = false, shared: Bool = false, current: PipAspect? = nil) -> PipAspect {
        PipShapePolicy.shape(showsWholePicture: shared, isGroup: isGroup, pictureWidth: width, pictureHeight: height, current: current)
    }

    @Test func onePersonHasTheShapeOfTheirVideo() {
        #expect(shape(720, 1_280) == PipAspect(width: 9, height: 16))
        #expect(shape(1_280, 720) == PipAspect(width: 16, height: 9))
        #expect(shape(640, 480) == PipAspect(width: 4, height: 3))
        #expect(shape(1_270, 720) == shape(1_280, 720), "a few pixels more or less never resize the window")
        #expect(shape(0, 0) == PipAspect.square)
        #expect(shape(0, 0, current: PipAspect(width: 9, height: 16)) == PipAspect(width: 9, height: 16))
    }

    @Test func aGroupKeepsOneShapeWhoeverTalks() {
        #expect(shape(720, 1_280, isGroup: true) == shape(1_280, 720, isGroup: true))
    }

    @Test func aSharedPictureIsWholeWithItsLabelUnderIt() {
        let window = shape(1_920, 1_080, isGroup: true, shared: true)
        let width = 240.0
        let pictureHeight = width / window.ratio - PipShapePolicy.labelHeight * width / PipShapePolicy.wideWindowWidth
        #expect(abs(width / pictureHeight - 16.0 / 9.0) < 0.02)
        #expect(shape(1_900, 1_080, shared: true, current: window) == window)
        #expect(shape(1_080, 1_920, shared: true, current: window) != window)
        #expect(shape(6_000, 600, shared: true).ratio <= PipParamsPolicy.maxAspectRatio + 0.001)
    }

    @Test func theWindowGrowsOutOfThePartOfTheTileItWillShow() {
        let tile = PipTargetFrame(slotId: "p:maya", left: 0, top: 100, right: 400, bottom: 300, videoWidth: 1_280, videoHeight: 720)
        #expect(PipShapePolicy.sourceRect(tile, shape: .square) == PipSourceRect(left: 100, top: 100, right: 300, bottom: 300))
        let tall = PipShapePolicy.sourceRect(tile, shape: PipAspect(width: 1, height: 2))
        #expect(tall == PipSourceRect(left: 150, top: 100, right: 250, bottom: 300))
    }
}

@MainActor
struct PipWindowTests {
    @Test func theNextPersonIsPreparedFirstAndShownWithTheirFirstPicture() {
        let rig = Rig()
        #expect(rig.pip.shown == choice("maya") && rig.pip.next.isEmpty)
        rig.talk("leo", from: 1_000, for: 1_000)
        #expect(rig.pip.shown == choice("maya") && rig.pip.next == choice("leo"))
        #expect(rig.pip.receivedUserIds == ["maya", "leo"])
        #expect(rig.stage.bindings.binding(for: "p:leo").videoKey == "track:leo")

        rig.pip.pictureReady(slotId: "p:maya", videoKey: rig.pip.nextVideoKey)
        #expect(rig.pip.shown == choice("maya"))
        rig.pip.pictureReady(slotId: "p:leo", videoKey: rig.pip.nextVideoKey)
        #expect(rig.pip.shown == choice("leo") && rig.pip.next.isEmpty && rig.pip.receivedUserIds == ["leo"])
        rig.clock.finish()
    }

    @Test func aPictureThatDoesNotComeHoldsTheWindowOnlyForAMoment() async {
        let rig = Rig()
        rig.talk("leo", from: 1_000, for: 1_000)
        await rig.clock.ring()
        #expect(rig.clock.asked == [PipWindowPresenter.handoverLimitMillis])
        #expect(rig.pip.shown == choice("leo") && rig.pip.next.isEmpty)
    }

    @Test func aPersonWhoLeavesOrHasNoCameraIsNotWaitedFor() {
        let gone = Rig()
        gone.stage.apply(inputs([you, leo]))
        #expect(gone.pip.shown == choice("leo") && gone.pip.next.isEmpty)

        let quiet = Rig(inputs([you, maya, person("leo", hasCamera: false, serial: 2)]))
        quiet.talk("leo", from: 1_000, for: 1_000)
        #expect(quiet.pip.shown == choice("leo") && quiet.pip.next.isEmpty)
    }

    @Test func aScreenShareTakesTheWindowOnlyWhenItsPictureIsThere() async {
        let rig = Rig()
        rig.stage.apply(inputs([you, person("maya", isSharing: true, serial: 1), leo], share: "maya"))
        let share = PipTargetChoice(slotId: "share:maya", userId: "maya", isShare: true)
        #expect(rig.pip.shown == choice("maya") && rig.pip.next == share)
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.clock.asked.isEmpty, "a slow share leaves the person in the window and never a black one")
        rig.pip.pictureReady(slotId: "share:maya", videoKey: rig.pip.nextVideoKey)
        #expect(rig.pip.shown == share)

        rig.stage.apply(inputs([you, maya, leo]))
        #expect(!rig.pip.shown.isShare)
    }

    @Test func aCameraThatComesBackReachesAWindowThatShowsTheAvatar() {
        let rig = Rig(inputs([you, person("maya", hasCamera: false, serial: 1)]))
        #expect(rig.pip.shown == choice("maya") && rig.pip.shownVideoKey.isEmpty)
        let told = changes(of: { _ = rig.pip.shownVideoKey }) { rig.stage.apply(inputs([you, maya])) }
        #expect(told == 1 && rig.pip.shown == choice("maya") && rig.pip.shownVideoKey == "track:maya")
        rig.stage.apply(inputs([you, person("maya", hasCamera: false, serial: 1)]))
        #expect(rig.pip.shownVideoKey.isEmpty)
    }

    @Test func myOwnCameraThatThePhonePausedComesBackToo() {
        let rig = Rig(inputs([you], isCameraPaused: true))
        #expect(rig.pip.shown.isLocal && rig.pip.shownVideoKey.isEmpty)
        let told = changes(of: { _ = rig.pip.shownVideoKey }) { rig.stage.apply(inputs([you])) }
        #expect(told == 1 && rig.pip.shownVideoKey == "track:you")
    }

    @Test func aShareWithoutVideoLeavesThePersonInTheWindowUntilItsFirstPicture() async {
        let rig = Rig()
        rig.stage.apply(mayaStartsSharing)
        #expect(rig.pip.shown == choice("maya") && rig.pip.next == mayasShare && rig.pip.nextVideoKey.isEmpty)
        let told = changes(of: { _ = rig.pip.nextVideoKey }) { rig.stage.apply(mayaSharesVideo) }
        #expect(told == 1 && rig.pip.shown == choice("maya") && rig.pip.nextVideoKey == "track:share:maya")
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.clock.asked.isEmpty)
        rig.pip.pictureReady(slotId: mayasShare.slotId, videoKey: rig.pip.nextVideoKey)
        #expect(rig.pip.shown == mayasShare && rig.pip.next.isEmpty)
    }

    @Test func aPictureOfTheOldShareDoesNotOpenTheNewOne() {
        let rig = Rig()
        rig.stage.apply(mayaSharesVideo)
        let oldKey = rig.pip.nextVideoKey
        let restarted = StageParticipantInput.make(userId: "maya", displayName: "Maya", isLocal: false, isMuted: false,
                                                   isCameraOff: false, isScreenSharing: true, joinSerial: 1,
                                                   videoKey: "track:maya", shareVideoKey: "track:share:again")
        rig.stage.apply(inputs([you, restarted, leo], share: "maya"))
        rig.pip.pictureReady(slotId: mayasShare.slotId, videoKey: oldKey)
        #expect(rig.pip.shown == choice("maya") && rig.pip.next == mayasShare)
        rig.pip.pictureReady(slotId: mayasShare.slotId, videoKey: "track:share:again")
        #expect(rig.pip.shown == mayasShare)
    }

    @Test func whileAShareHasNoPictureTheWindowKeepsFollowingThePeople() async {
        let rig = Rig()
        rig.stage.apply(mayaStartsSharing)
        rig.talk("leo", from: 1_000, for: 1_000)
        #expect(rig.pip.shown == choice("maya") && rig.pip.next == choice("leo"))
        await rig.clock.ring()
        #expect(rig.pip.shown == choice("leo") && rig.pip.next == mayasShare)

        rig.stage.apply(inputs([you, person("maya", isSharing: true, hasShareVideo: false, serial: 1)], share: "maya"))
        #expect(rig.pip.shown == choice("maya") && rig.pip.next == mayasShare, "nobody who left stays in the window")
        rig.stage.apply(inputs([you, person("maya", isSharing: true, serial: 1)], share: "maya"))
        rig.pip.pictureReady(slotId: mayasShare.slotId, videoKey: rig.pip.nextVideoKey)
        #expect(rig.pip.shown == mayasShare)
        rig.clock.finish()
    }

    @Test func aShareThatEndsBeforeItsFirstPictureIsForgotten() {
        let rig = Rig()
        rig.stage.apply(mayaStartsSharing)
        rig.stage.apply(inputs([you, maya, leo]))
        #expect(rig.pip.shown == choice("maya") && rig.pip.next.isEmpty)
        rig.pip.pictureReady(slotId: mayasShare.slotId, videoKey: rig.pip.nextVideoKey)
        #expect(rig.pip.shown == choice("maya"))
    }

    @Test func aWindowThatOpensBeforeTheShareHasVideoStartsWithThePerson() {
        let rig = Rig(isShowing: false)
        rig.stage.apply(mayaStartsSharing)
        #expect(rig.pip.shown == choice("maya") && rig.pip.next.isEmpty)
        rig.pip.setShowing(true)
        #expect(rig.pip.shown == choice("maya") && rig.pip.next == mayasShare)

        let later = Rig(isShowing: false)
        later.stage.apply(mayaSharesVideo)
        #expect(later.pip.shown == mayasShare)
    }

    @Test func theWindowFollowsThePageWhileItReloads() {
        let rig = Rig(inputs([you, maya, leo], browser: true))
        let page = PipPage(isDrawn: true, isYours: false, sharerName: "Maya")
        rig.stage.pageChanged(page, size: RendererFrameSize(width: 1_280, height: 800))
        #expect(rig.pip.shown.isPage && rig.pip.followsPage)
        rig.stage.pageChanged(PipPage(isDrawn: false, isYours: false, sharerName: "Maya"), size: RendererFrameSize.zero)
        #expect(rig.pip.shown == choice("maya") && rig.pip.followsPage)

        rig.pip.setShowing(false)
        #expect(!rig.pip.followsPage)
        rig.pip.setShowing(true)
        var told = 0
        rig.pip.onTargetsChanged = { told += 1 }
        rig.stage.apply(inputs([you, maya, leo]))
        #expect(!rig.pip.followsPage && told == 1, "a page that is closed is no longer received")
    }

    @Test func outsideTheWindowTheTargetFollowsAtOnce() {
        let rig = Rig(isShowing: false)
        rig.talk("leo", from: 1_000, for: 1_000)
        #expect(rig.pip.shown == choice("leo") && rig.pip.next.isEmpty && rig.clock.asked.isEmpty)
    }

    @Test func aSharedPageIsShownWhileItIsOnTheStage() {
        let rig = Rig(inputs([you, maya, leo], browser: true))
        #expect(rig.pip.shown == choice("maya"))
        let page = PipPage(isDrawn: true, isYours: false, sharerName: "Maya")
        rig.stage.pageChanged(page, size: RendererFrameSize(width: 1_280, height: 800))
        #expect(rig.pip.shown.isPage && rig.pip.shown.showsWholePicture && rig.pip.receivedUserIds.isEmpty)
        #expect(rig.stage.frameSizes.size(slotId: rig.pip.shown.slotId) == RendererFrameSize(width: 1_280, height: 800))

        rig.stage.setShowsVideoOverActivity(true)
        #expect(rig.pip.shown.isPage && rig.pip.next == choice("maya"))
        rig.pip.pictureReady(slotId: "p:maya", videoKey: rig.pip.nextVideoKey)
        #expect(rig.pip.shown == choice("maya"))
        rig.stage.setShowsVideoOverActivity(false)
        #expect(rig.pip.shown.isPage)

        rig.stage.pageChanged(PipPage.none, size: RendererFrameSize.zero)
        #expect(rig.pip.shown == choice("maya"))
        rig.clock.finish()
    }

    @Test func aBigWindowAsksForASharperPictureOnce() {
        let rig = Rig()
        var changes = 0
        rig.pip.onTargetsChanged = { changes += 1 }
        rig.pip.setWindow(shortSidePixels: 300)
        #expect(!rig.pip.wantsSharpPicture && changes == 0)
        rig.pip.setWindow(shortSidePixels: 900)
        rig.pip.setWindow(shortSidePixels: 910)
        #expect(rig.pip.wantsSharpPicture && changes == 1)
    }

    @Test func aFinishedCallLeavesNothingBehind() {
        let rig = Rig()
        rig.talk("leo", from: 1_000, for: 1_000)
        rig.pip.apply(asking: PipAsking(name: "Ana", count: 1))
        rig.pip.reset()
        #expect(rig.pip.shown.isEmpty && rig.pip.next.isEmpty && rig.pip.asking == PipAsking.none && !rig.pip.isGroup)
        rig.clock.finish()
    }
}

struct PipLabelTests {
    private func label(_ target: PipTargetChoice, person: String = "Maya", page: PipPage = .none, hasPicture: Bool = true, isGroup: Bool = false,
                       isYouMuted: Bool = false, asking: PipAsking = .none, status: PipStatus = .none,
                       width: Double = 240) -> PipLabelModel {
        PipContentPolicy.content(choice: target, person: person, page: page, hasPicture: hasPicture, isGroup: isGroup, isYouMuted: isYouMuted,
                                 asking: asking, status: status, windowWidth: width).label
    }

    @Test func onePersonOnVideoNeedsNoWords() {
        #expect(label(choice("maya")).isEmpty)
        #expect(label(choice("maya"), hasPicture: false).title == .person)
        #expect(label(choice("maya"), isGroup: true).title == .person)
    }

    @Test func aShareNamesWhoPresentsAndAPageWhoSharesIt() {
        #expect(label(PipTargetChoice(slotId: "share:maya", userId: "maya", isShare: true)).title == .presenter)
        let page = PipTargetChoice(slotId: StageSlot.activityId, userId: "", isShare: false)
        let shared = label(page, person: "", page: PipPage(isDrawn: true, isYours: false, sharerName: "Leo"))
        #expect(shared.title == .pageSharer && shared.name == "Leo")
        #expect(label(page, person: "", page: PipPage(isDrawn: true, isYours: true, sharerName: "You")).title == .yourPage)
        #expect(label(page, person: "", page: PipPage(isDrawn: true, isYours: false, sharerName: "")).isEmpty)
    }

    @Test func beingMutedShowsAtEverySizeAndTheWordsGoFirst() {
        let wide = label(choice("maya"), isGroup: true, isYouMuted: true)
        #expect(wide.showsYouAreMuted && wide.saysYou && wide.title == .person)
        let small = label(choice("maya"), isGroup: true, isYouMuted: true, width: 130)
        #expect(small.showsYouAreMuted && !small.saysYou && small.title == .person)
        let smallest = label(choice("maya"), isGroup: true, isYouMuted: true, width: 100)
        #expect(smallest.showsYouAreMuted && !smallest.saysYou && smallest.title == .none)
        let alone = label(PipTargetChoice(slotId: "p:you", userId: "you", isShare: false, isLocal: true), isYouMuted: true)
        #expect(alone.title == .alone && alone.showsYouAreMuted && !alone.saysYou)
    }

    @Test func aCallThatIsNotRunningSaysSoAndNothingElse() {
        #expect(PipContentPolicy.status(phase: .live, interruption: .none) == .none)
        #expect(PipContentPolicy.status(phase: .onHold, interruption: .held) == .onHold)
        #expect(PipContentPolicy.status(phase: .live, interruption: .otherAudio) == .audioPaused)
        #expect(PipContentPolicy.status(phase: .recovering, interruption: .otherAudio) == .reconnecting)
        for status in [PipStatus.reconnecting, .onHold, .audioPaused] {
            let model = label(choice("maya"), isGroup: true, isYouMuted: true, asking: PipAsking(name: "Ana", count: 1), status: status)
            #expect(model.status == status && model.title == .none && !model.showsYouAreMuted)
        }
    }

    @Test func aPersonAtTheDoorIsNamedAndSeveralAreCounted() {
        let one = label(choice("maya"), isGroup: true, asking: PipAsking(name: "Ana", count: 1))
        #expect(one.title == .asking && one.name == "Ana")
        let several = label(choice("maya"), asking: PipAsking(name: "", count: 3))
        #expect(several.title == .askingMany && several.count == 3)
    }

    @Test func wordsThatDoNotFitHaveAShortFormThatKeepsTheirMeaning() {
        let waiting = label(choice("maya"), isGroup: true, asking: PipAsking(name: "Ana", count: 1))
        #expect(waiting.shortTitle == .waiting && waiting.count == 1)
        #expect(label(choice("maya"), asking: PipAsking(name: "", count: 3)).shortTitle == .waiting)
        let share = label(PipTargetChoice(slotId: "share:maya", userId: "maya", isShare: true))
        #expect(share.shortTitle == .person && share.name == "Maya")
        #expect(label(choice("maya"), isGroup: true).shortTitle == .person)
    }

    @Test func theAvatarFitsTheSmallestWindowAndStopsGrowing() {
        #expect(PipContentPolicy.avatarDiameter(windowWidth: 60, windowHeight: 100) == 28)
        #expect(PipContentPolicy.avatarDiameter(windowWidth: 160, windowHeight: 160) == 64)
        #expect(PipContentPolicy.avatarDiameter(windowWidth: 600, windowHeight: 600) == 96)
    }
}

struct PipLayoutTests {
    @Test func theShownPictureFillsTheWindowAndTheNextOneWaitsOutsideIt() {
        let frames = PipStageLayoutPolicy.frames(shown: choice("maya"), next: choice("leo"), slots: [], stageFrames: [], isGroup: true,
                                                 width: 200, height: 200)
        #expect(frames.map(\.slotId) == ["p:maya", "p:leo"])
        #expect(frames[0].x == 0 && frames[0].width == 200 && frames[0].height == 200 - PipShapePolicy.labelHeight)
        #expect(frames[1].x >= 200)
        let one = PipStageLayoutPolicy.frames(shown: choice("maya"), next: .none, slots: [], stageFrames: [], isGroup: false, width: 200, height: 112)
        #expect(one == [StageFrame(slotId: "p:maya", x: 0, y: 0, width: 200, height: 112)])
        #expect(PipStageLayoutPolicy.frames(shown: choice("maya"), next: .none, slots: [], stageFrames: [], isGroup: false, width: 0, height: 0).isEmpty)
    }

    @Test func everyTileThatIsNotInTheWindowKeepsItsOwnSizeOutsideIt() {
        let viewport = StageViewport(width: 411, height: 914, insetTop: 90, insetBottom: 100, insetLeading: 0, insetTrailing: 0,
                                     widthClass: StageSizeClass.compact, heightClass: StageSizeClass.medium,
                                     placement: StageChromePlacement.bottomBar)
        let slots = ["maya", "leo", "nina", "sam"].map { StageSlot(id: "p:" + $0, role: .grid, userId: $0, fit: .fill) }
        let onStage = StageLayoutPolicy.frames(viewport: viewport, kind: .grid, slots: slots, selfCorner: "")
        let inWindow = PipStageLayoutPolicy.frames(shown: choice("maya"), next: choice("leo"), slots: slots, stageFrames: onStage,
                                                   isGroup: true, width: 160, height: 200)
        #expect(Set(inWindow.map(\.slotId)) == Set(slots.map(\.id)) && inWindow.count == slots.count)
        for id in ["p:nina", "p:sam"] {
            guard let home = StageLayoutPolicy.find(id, in: onStage), let away = StageLayoutPolicy.find(id, in: inWindow) else {
                Issue.record("no place for \(id)")
                continue
            }
            #expect(away.width == home.width && away.height == home.height && away.y == home.y && away.x >= 160)
        }
    }

    @Test func aTileTheStageHasNoPlaceForStillGetsASizeOutsideTheWindow() {
        let late = [StageSlot(id: "p:nina", role: .grid, userId: "nina", fit: .fill)]
        let frames = PipStageLayoutPolicy.frames(shown: choice("maya"), next: .none, slots: late, stageFrames: [], isGroup: true,
                                                 width: 160, height: 200)
        #expect(StageLayoutPolicy.find("p:nina", in: frames) == StageFrame(slotId: "p:nina", x: 160, y: 0, width: 160, height: 200))
    }

    @Test func aSharedPictureTouchesTheTopAndTheLabelTakesWhatIsLeft() {
        let share = PipTargetChoice(slotId: "share:leo", userId: "leo", isShare: true)
        let wide = 16.0 / 9.0
        let big = PipStageLayoutPolicy.frames(shown: share, next: .none, slots: [], stageFrames: [], isGroup: true, shownRatio: wide,
                                               width: 320, height: 220)
        #expect(big[0].y == 0 && big[0].height == 180)
        #expect(PipStageLayoutPolicy.labelHeight(share, pictureRatio: wide, width: 320, height: 220) == 40)

        let small = PipStageLayoutPolicy.frames(shown: share, next: .none, slots: [], stageFrames: [], isGroup: true, shownRatio: wide,
                                               width: 160, height: 100)
        #expect(small[0].height == 100 - PipShapePolicy.labelHeight)
        #expect(PipStageLayoutPolicy.labelHeight(share, pictureRatio: wide, width: 160, height: 100) == PipShapePolicy.labelHeight)
        #expect(PipStageLayoutPolicy.labelHeight(choice("leo"), pictureRatio: wide, width: 320, height: 320) == PipShapePolicy.labelHeight)
    }

    @Test func aPersonWithoutATileOnTheStageStillGetsOne() {
        let onStage = [StageSlot(id: "p:maya", role: .grid, userId: "maya", fit: .fill)]
        let slots = PipStageLayoutPolicy.slots(onStage, shown: choice("leo"), next: choice("maya"))
        #expect(slots.map(\.id) == ["p:maya", "p:leo"] && slots[1].userId == "leo")
        let share = PipStageLayoutPolicy.slots([], shown: PipTargetChoice(slotId: "share:leo", userId: "leo", isShare: true), next: .none)
        #expect(share.first?.fit == .fit)
    }

    @Test func theCameraButtonGivesWayBeforeMuteAndLeave() {
        let all = PipParamsPolicy.actions(isMuted: false, isCameraOn: true, canUseCamera: true, isAttendee: false)
        #expect(all == [.mute, .cameraOff, .leave])
        #expect(PipParamsPolicy.shown(all, limit: 3) == all)
        #expect(PipParamsPolicy.shown(all, limit: 2) == [.mute, .leave])
        #expect(PipParamsPolicy.shown(all, limit: 1) == [.leave])
        #expect(PipParamsPolicy.actions(isMuted: true, isCameraOn: false, canUseCamera: true, isAttendee: true) == [.leave])
    }
}
#endif

#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct PipReceiveTests {
    private func call() -> MeetingViewModel {
        let viewModel = isolatedViewModel()
        for name in ["maya", "leo"] {
            viewModel.state.participants[name] = Participant(id: name, isCameraOff: false)
        }
        viewModel.state.connectionState = .joined
        return viewModel
    }

    @Test func onlyThePersonInTheWindowIsDownloaded() async {
        let viewModel = call()
        let client = viewModel.webRTCClient
        viewModel.callPresence.adapters = CallPresenceAdapters([viewModel.makePictureInPictureStageAdapter()])
        viewModel.callPresence.apply(CallPresenceInputs.make(callSession: 1, sessionPhase: .entering, roomLabel: "room"))
        viewModel.callPresence.apply(CallPresenceInputs.make(callSession: 1, sessionPhase: .inCall, roomLabel: "room"))
        let clock = HandoverClock()
        let pip = viewModel.stage.pip
        pip.sleep = { millis in await clock.sleep(millis) }
        viewModel.setPipStashed(true)
        viewModel.setPipStashed(false)
        #expect(await settle { !pip.shown.isEmpty && client.testLastReceiveVideo && client.testLastVisibleUserIds == ["maya", "leo"] })

        let calls = client.testBandwidthPolicyCalls
        viewModel.callPresence.reportPictureInPicture(active: true, availability: .active)
        #expect(await settle { client.testBandwidthPolicyCalls > calls })
        #expect(client.testLastVisibleUserIds == ["maya", "leo"] && !client.testLastPausesUnseen)

        await clock.ring()
        #expect(await settle { client.testLastPausesUnseen })
        #expect(client.testLastReceiveVideo && client.testLastVisibleUserIds == [pip.shown.userId] && client.testLastFocusedUserIds.isEmpty)

        viewModel.setPipStashed(true)
        #expect(await settle { !client.testLastReceiveVideo })
        viewModel.setPipStashed(false)
        #expect(await settle { client.testLastReceiveVideo })

        viewModel.callPresence.reportPictureInPicture(active: false, availability: .eligible)
        #expect(await settle { !client.testLastPausesUnseen })
        clock.finish()
    }

    @Test func comingBackReceivesEveryoneBeforeTheWindowHasClosed() async {
        let viewModel = call()
        let client = viewModel.webRTCClient
        viewModel.callPresence.adapters = CallPresenceAdapters([viewModel.makePictureInPictureStageAdapter()])
        viewModel.callPresence.apply(CallPresenceInputs.make(callSession: 1, sessionPhase: .entering, roomLabel: "room"))
        viewModel.callPresence.apply(CallPresenceInputs.make(callSession: 1, sessionPhase: .inCall, roomLabel: "room"))
        let clock = HandoverClock()
        let pip = viewModel.stage.pip
        pip.sleep = { millis in await clock.sleep(millis) }
        viewModel.setPipStashed(true)
        viewModel.setPipStashed(false)
        #expect(await settle { !pip.shown.isEmpty && client.testLastVisibleUserIds == ["maya", "leo"] })
        viewModel.callPresence.reportPictureInPicture(active: true, availability: .active)
        viewModel.stage.reportVisibility(StageVisibilityReport(visibleUserIds: [pip.shown.userId], visibleShareUserId: "",
                                                               coverage: StageVisibilityPolicy.coverageNone, isInPip: true,
                                                               pipTarget: nil))
        await clock.ring()
        #expect(await settle { client.testLastPausesUnseen && client.testLastVisibleUserIds == [pip.shown.userId] })

        let session = viewModel.callPresence.snapshot.presenceSession
        let pictureChecks = client.testPictureChecks
        #expect(viewModel.callPresence.handle(.returnToCall, source: .pictureInPicture, presenceSession: session) == .dispatched)
        #expect(await settle { !client.testLastPausesUnseen && client.testLastVisibleUserIds == ["maya", "leo"] })
        #expect(await settle { client.testPictureChecks > pictureChecks })
        #expect(pip.isShowing)

        viewModel.handleAppEnteredBackground()
        #expect(await settle { client.testLastPausesUnseen && client.testLastVisibleUserIds == [pip.shown.userId] })

        viewModel.setPipStashed(true)
        #expect(await settle { !client.testLastReceiveVideo && client.testLastVisibleUserIds.isEmpty })

        viewModel.handleAppBecameActive()
        #expect(viewModel.callPresence.handle(.returnToCall, source: .pictureInPicture, presenceSession: session) == .dispatched)
        #expect(await settle { client.testLastReceiveVideo && client.testLastVisibleUserIds == ["maya", "leo"] })
        #expect(viewModel.isPipStashed && !client.testLastPausesUnseen)
        viewModel.setPipStashed(false)
        let calls = client.testBandwidthPolicyCalls
        viewModel.callPresence.reportPictureInPicture(active: false, availability: .eligible)
        #expect(await settle { !pip.isShowing && client.testBandwidthPolicyCalls > calls })
        #expect(viewModel.stage.visibility.isInPip && client.testLastVisibleUserIds == ["maya", "leo"])
        clock.finish()
    }

    @Test func aCallThatEndsWhileTheWindowIsOpeningLeavesNothingForTheNextCall() async {
        let viewModel = call()
        let client = viewModel.webRTCClient
        viewModel.callPresence.apply(CallPresenceInputs.make(callSession: 1, sessionPhase: .entering, roomLabel: "room"))
        viewModel.callPresence.apply(CallPresenceInputs.make(callSession: 1, sessionPhase: .inCall, roomLabel: "room"))
        let clock = HandoverClock()
        viewModel.stage.pip.sleep = { millis in
            if millis != PipWindowPresenter.arrivalMillis { await clock.sleep(millis) }
        }
        viewModel.callPresence.reportPictureInPicture(active: false, availability: .eligible)
        viewModel.handleAppEnteredBackground()
        #expect(await settle { clock.asked == [PipWindowPresenter.openingMillis] && viewModel.stage.pip.arrival == nil })
        viewModel.setPipStashed(true)
        viewModel.setPipStashed(false)
        #expect(await settle { client.testLastPausesUnseen })

        let calls = client.testBandwidthPolicyCalls
        viewModel.deactivateCallPresence()
        viewModel.setPipStashed(true)
        viewModel.setPipStashed(false)
        #expect(await settle { client.testBandwidthPolicyCalls > calls })
        #expect(!client.testLastPausesUnseen)
        clock.finish()
    }

    @Test func aSharedPageThatDiesInTheWindowIsReceivedUntilItIsBack() async {
        let viewModel = call()
        viewModel.state.isBrowserActive = true
        viewModel.state.browserPage = SharedBrowserPageState(status: .live, title: "Docs", loading: false, canGoBack: false,
                                                             canGoForward: false, access: .everyone,
                                                             renderer: String(repeating: "a", count: 64))
        let page = viewModel.activitySession.browserPage
        let pip = viewModel.stage.pip
        #expect(await settle { page.model.isActive })
        let clock = HandoverClock()
        page.sleep = { millis in await clock.sleep(Double(millis)) }
        var watched: [BrowserPageCommand] = []
        page.onCommand = { watched.append($0) }
        page.setOnScreen(true)
        page.heard(#"{"type":"shown","width":1280,"height":800}"#, key: page.model.pageKey)
        viewModel.callPresence.adapters = CallPresenceAdapters([viewModel.makePictureInPictureStageAdapter()])
        viewModel.callPresence.apply(CallPresenceInputs.make(callSession: 1, sessionPhase: .inCall, roomLabel: "room"))
        viewModel.callPresence.reportPictureInPicture(active: true, availability: .active)
        #expect(await settle { pip.isShowing && pip.shown.isPage })
        page.setOnScreen(false)
        await clock.ring()
        #expect(watched == [.watch(1)])

        page.pageEnded(key: page.model.pageKey)
        #expect(!pip.shown.isPage && watched == [.watch(1), .unwatch, .watch(2)])
        page.heard(#"{"type":"shown","width":1280,"height":800}"#, key: page.model.pageKey)
        #expect(pip.shown.isPage && watched.last == .watch(2))

        viewModel.setPipStashed(true)
        #expect(watched.last == .unwatch)
        clock.finish()
    }
}
#endif
