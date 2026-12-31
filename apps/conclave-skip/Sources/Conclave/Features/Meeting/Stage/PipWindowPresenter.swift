import Foundation
import Observation

struct PipArrival: Equatable {
    let focusedUserIds: Set<String>
    let visibleUserIds: Set<String>
}

@MainActor
@Observable
final class PipWindowPresenter {
    private(set) var shown = PipTargetChoice.none
    private(set) var next = PipTargetChoice.none
    private(set) var shownVideoKey = ""
    private(set) var nextVideoKey = ""
    private(set) var isGroup = false
    private(set) var isYouMuted = false
    private(set) var asking = PipAsking.none
    private(set) var page = PipPage.none
    private(set) var followsPage = false
    private(set) var isShowing = false
    private(set) var wantsSharpPicture = false

    @ObservationIgnored var onTargetsChanged: (() -> Void)? = nil
    @ObservationIgnored var sleep: (Double) async -> Void = { millis in
        try? await Task.sleep(nanoseconds: UInt64(max(0.0, millis) * 1_000_000.0))
    }

    @ObservationIgnored private var inputs = StageInputs.make()
    @ObservationIgnored private var layout = StageLayoutSnapshot.empty
    @ObservationIgnored private var speaker = PipSpeakerHold.none
    @ObservationIgnored private var handoverTask: Task<Void, Never>? = nil
    @ObservationIgnored private var arrivalTask: Task<Void, Never>? = nil
    @ObservationIgnored private(set) var arrival: PipArrival? = nil

    static let handoverLimitMillis = 1_500.0
    static let arrivalMillis = 10_000.0
    static let openingMillis = 2_500.0
    static let mediumPictureShortSide = 480.0

    var receivedUserIds: [String] {
        var ids: [String] = []
        for choice in [shown, next] {
            if choice.isEmpty || choice.isLocal || choice.isShare || choice.isPage || ids.contains(choice.userId) { continue }
            ids.append(choice.userId)
        }
        return ids
    }

    func apply(inputs nextInputs: StageInputs, layout nextLayout: StageLayoutSnapshot) {
        self.inputs = nextInputs
        self.layout = nextLayout
        var others = 0
        var isMuted = false
        for person in nextInputs.presentParticipants {
            if person.isLocal {
                isMuted = person.isMuted
            } else {
                others += 1
            }
        }
        let nextIsGroup = others > 1
        if isGroup != nextIsGroup { isGroup = nextIsGroup }
        let nextIsYouMuted = isMuted && !nextInputs.isWebinarAttendee
        if isYouMuted != nextIsYouMuted { isYouMuted = nextIsYouMuted }
        settle()
        refreshVideoKeys()
        followPage()
    }

    func apply(asking nextAsking: PipAsking) {
        if self.asking != nextAsking { self.asking = nextAsking }
    }

    func apply(page nextPage: PipPage) {
        if self.page == nextPage { return }
        self.page = nextPage
        settle()
    }

    func heard(_ loudestUserId: String, atMillis: Double) {
        let isRemote = !loudestUserId.isEmpty && loudestUserId != inputs.localUserId
        let nextSpeaker = PipSpeakerPolicy.heard(speaker, loudestUserId: isRemote ? loudestUserId : "", nowMillis: atMillis)
        let hasChanged = nextSpeaker.userId != speaker.userId
        speaker = nextSpeaker
        if hasChanged { settle() }
    }

    func setShowing(_ showing: Bool) {
        if isShowing == showing { return }
        isShowing = showing
        settle()
        followPage()
    }

    func arrive(receiving received: PipArrival) {
        arrivalTask?.cancel()
        self.arrival = received
        let wait = sleep
        arrivalTask = Task { @MainActor [weak self] in
            await wait(PipWindowPresenter.arrivalMillis)
            guard !Task.isCancelled, let self else { return }
            self.arrival = nil
            self.onTargetsChanged?()
        }
    }

    func setWindow(shortSidePixels: Double) {
        if shortSidePixels <= 0.0 { return }
        let wantsSharp = shortSidePixels > PipWindowPresenter.mediumPictureShortSide
        if wantsSharpPicture == wantsSharp { return }
        wantsSharpPicture = wantsSharp
        onTargetsChanged?()
    }

    func pictureReady(slotId: String, videoKey: String) {
        if next.isEmpty || next.slotId != slotId || nextVideoKey != videoKey { return }
        show(next)
    }

    func reset() {
        cancelHandover()
        arrivalTask?.cancel()
        arrivalTask = nil
        arrival = nil
        inputs = StageInputs.make()
        layout = StageLayoutSnapshot.empty
        speaker = PipSpeakerHold.none
        if !shown.isEmpty { shown = PipTargetChoice.none }
        if !next.isEmpty { next = PipTargetChoice.none }
        refreshVideoKeys()
        if isGroup { isGroup = false }
        if isYouMuted { isYouMuted = false }
        if asking != PipAsking.none { asking = PipAsking.none }
        if page != PipPage.none { page = PipPage.none }
        if followsPage { followsPage = false }
    }

    private func followPage() {
        let follows = isShowing && PipTargetPolicy.hasPage(layout)
        if followsPage == follows { return }
        followsPage = follows
        onTargetsChanged?()
    }

    private func settle() {
        let wanted = PipTargetPolicy.choose(inputs: inputs, layout: layout, speakerUserId: speaker.userId, page: page)
        if !isAwaited(share: wanted) {
            move(to: wanted)
            return
        }
        let person = PipTargetPolicy.choosePerson(inputs: inputs, layout: layout, speakerUserId: speaker.userId, keeping: shown)
        if person != shown {
            move(to: person)
        } else if isShowing {
            prepare(wanted)
        } else {
            clearNext()
        }
    }

    private func isAwaited(share choice: PipTargetChoice) -> Bool {
        choice.isShare && (!hasPicture(choice) || (isShowing && choice != shown))
    }

    private func move(to wanted: PipTargetChoice) {
        if wanted == shown {
            clearNext()
        } else if !isShowing || wanted.isPage || !hasPicture(wanted) || !PipTargetPolicy.isPresent(shown, inputs: inputs, page: page) {
            show(wanted)
        } else {
            prepare(wanted)
        }
    }

    private func show(_ choice: PipTargetChoice) {
        cancelHandover()
        shown = choice
        if !next.isEmpty { next = PipTargetChoice.none }
        targetsChanged()
        if isShowing { settle() }
    }

    private func prepare(_ choice: PipTargetChoice) {
        if next == choice { return }
        next = choice
        cancelHandover()
        if !choice.isShare { startHandoverLimit() }
        targetsChanged()
    }

    private func clearNext() {
        cancelHandover()
        if next.isEmpty { return }
        next = PipTargetChoice.none
        targetsChanged()
    }

    private func targetsChanged() {
        refreshVideoKeys()
        onTargetsChanged?()
    }

    private func refreshVideoKeys() {
        let shownKey = PipTargetPolicy.videoKey(shown, inputs: inputs)
        if shownVideoKey != shownKey { shownVideoKey = shownKey }
        let nextKey = PipTargetPolicy.videoKey(next, inputs: inputs)
        if nextVideoKey != nextKey { nextVideoKey = nextKey }
    }

    private func hasPicture(_ choice: PipTargetChoice) -> Bool {
        PipTargetPolicy.hasPicture(choice, inputs: inputs)
    }

    private func startHandoverLimit() {
        let awaited = next
        let wait = sleep
        handoverTask = Task { @MainActor [weak self] in
            await wait(PipWindowPresenter.handoverLimitMillis)
            guard !Task.isCancelled, let self, self.next == awaited else { return }
            self.show(awaited)
        }
    }

    private func cancelHandover() {
        handoverTask?.cancel()
        handoverTask = nil
    }
}
