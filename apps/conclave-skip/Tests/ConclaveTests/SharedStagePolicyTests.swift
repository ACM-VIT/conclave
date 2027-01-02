#if !SKIP
import Testing
@testable import Conclave

@MainActor
@Suite struct SharedStagePolicyTests {
    struct Window {
        let name: String
        let viewport: StageViewport
        let controls: StageChromeInsets
    }

    private static func iOS(_ name: String, _ width: Double, _ height: Double, top: Double, bottom: Double, sides: Double = 0,
                            regular: Bool, short: Bool = false, controlsStay: Bool = false) -> Window {
        let viewport = StageViewportPolicy.iOS(
            contentWidth: width - 2 * sides, contentHeight: height - top - bottom,
            safeArea: StageChromeInsets(top: top, bottom: bottom, leading: sides, trailing: sides), regularWidth: regular,
            compactHeight: short, topReserve: 56, barReserve: 64, trailingReserve: 64, controlsStay: controlsStay)
        return Window(name: name, viewport: viewport,
                      controls: StageChromeInsets(top: 56, bottom: short ? 12 : 64, leading: 0, trailing: short ? 64 : 0))
    }

    private static func android(_ name: String, _ width: Double, _ height: Double, top: Double = 24, trailing: Double = 0,
                                controlsStay: Bool = false) -> Window {
        let heightClass = height < 480 ? StageSizeClass.compact : StageSizeClass.medium
        let widthClass = width < 600 ? StageSizeClass.compact : (width < 840 ? StageSizeClass.medium : StageSizeClass.expanded)
        let controls = StageChromeInsets(top: 60, bottom: 76, leading: 0, trailing: 0)
        let viewport = StageViewport(
            width: width, height: height, insetTop: top + 60, insetBottom: 24 + 76, insetLeading: 0, insetTrailing: trailing,
            widthClass: widthClass, heightClass: heightClass, placement: .bottomBar,
            passingControls: StageViewportPolicy.passingControls(controls, heightClass: heightClass, controlsStay: controlsStay))
        return Window(name: name, viewport: viewport, controls: controls)
    }

    private static func windows(controlsStay: Bool = false) -> [Window] {
        [
            iOS("iPhone SE upright", 375, 667, top: 20, bottom: 0, regular: false),
            iOS("iPhone upright", 390, 844, top: 47, bottom: 34, regular: false),
            iOS("iPhone SE sideways", 667, 375, top: 0, bottom: 0, regular: false, short: true, controlsStay: controlsStay),
            iOS("iPhone sideways", 844, 390, top: 0, bottom: 21, sides: 47, regular: false, short: true, controlsStay: controlsStay),
            iOS("iPhone Pro Max sideways", 956, 440, top: 0, bottom: 21, sides: 62, regular: true, short: true, controlsStay: controlsStay),
            iOS("iPad 13 upright", 1032, 1376, top: 24, bottom: 20, regular: true),
            iOS("iPad 13 sideways", 1376, 1032, top: 24, bottom: 20, regular: true),
            iOS("iPad 13 sideways with a panel", 976, 1032, top: 24, bottom: 20, regular: true),
            iOS("iPad 11 upright", 834, 1210, top: 24, bottom: 20, regular: true),
            iOS("iPad 11 sideways", 1210, 834, top: 24, bottom: 20, regular: true),
            iOS("iPad 11 sideways with a panel", 850, 834, top: 24, bottom: 20, regular: true),
            iOS("iPad mini upright", 744, 1133, top: 24, bottom: 20, regular: true),
            iOS("iPad mini sideways", 1133, 744, top: 24, bottom: 20, regular: true),
            iOS("iPad half", 600, 834, top: 24, bottom: 20, regular: false),
            android("Android phone upright", 411, 914),
            android("Android small phone upright", 360, 800),
            android("Android phone sideways", 914, 411, controlsStay: controlsStay),
            android("Android small phone sideways", 800, 360, trailing: 48, controlsStay: controlsStay),
            android("Android small phone sideways with a camera hole", 800, 360, top: 36, controlsStay: controlsStay),
            android("Android fold open", 673, 841),
            android("Android fold open sideways", 841, 673),
            android("Android tablet upright", 800, 1280),
            android("Android tablet sideways", 1280, 800),
            android("Android small tablet sideways", 960, 600),
        ]
    }

    private static let sharedKinds: [StageKind] = [.presentation, .app, .game, .browser]

    private static func window(_ name: String, controlsStay: Bool = false) -> Window {
        windows(controlsStay: controlsStay).first { $0.name == name } ?? windows()[0]
    }

    private static func stage(_ viewport: StageViewport, kind: StageKind, people: Int) -> (main: StageFrame, people: [StageFrame]) {
        let capacity = StageLayoutPolicy.capacity(viewport: viewport, kind: kind, count: people, viewMaxTiles: 49).railSlots
        let role: StageSlotRole = kind == .presentation ? .share : .activity
        var slots = [StageSlot(id: "shared", role: role, userId: "r0", fit: .fit)]
        for index in 0..<min(people, capacity) {
            slots.append(StageSlot(id: "p" + String(index), role: .rail, userId: "r" + String(index), fit: .fill))
        }
        let frames = StageLayoutPolicy.frames(viewport: viewport, kind: kind, slots: slots, selfCorner: "bottom-right")
        return (frames[0], Array(frames.dropFirst()))
    }

    private static func pictureWidth(_ frame: StageFrame) -> Double { min(frame.width, frame.height * 16 / 9) }

    @Test func nobodyStandsOnWhatIsShared() {
        for window in Self.windows() + Self.windows(controlsStay: true) {
            let viewport = window.viewport
            for kind in Self.sharedKinds {
                for count in [1, 3, 6, 12] {
                    let (main, people) = Self.stage(viewport, kind: kind, people: count)
                    let place = "\(window.name) \(kind) \(count)"
                    #expect(!people.isEmpty && main.width > 0 && main.height > 0, "\(place)")
                    for (index, person) in people.enumerated() {
                        #expect(!StageLayoutPolicy.overlaps(person, main), "\(place)")
                        #expect(person.x >= 0 && person.maxX <= viewport.width && person.y >= 0 && person.maxY <= viewport.height, "\(place)")
                        for other in people[(index + 1)...] { #expect(!StageLayoutPolicy.overlaps(person, other), "\(place)") }
                    }
                }
            }
        }
    }

    @Test func peopleStandBesideOnAWideStageAndBelowOnATallOne() {
        let beside = ["iPhone SE sideways", "iPhone sideways", "iPhone Pro Max sideways", "iPad 11 sideways", "iPad mini sideways",
                      "Android phone sideways", "Android small phone sideways", "Android tablet sideways", "Android small tablet sideways"]
        let below = ["iPhone SE upright", "iPhone upright", "iPad 13 upright", "iPad 13 sideways", "iPad 13 sideways with a panel",
                     "iPad 11 upright", "iPad 11 sideways with a panel", "iPad mini upright", "iPad half", "Android phone upright",
                     "Android small phone upright", "Android fold open", "Android tablet upright"]
        for name in beside {
            let (main, people) = Self.stage(Self.window(name).viewport, kind: .presentation, people: 3)
            #expect(people.allSatisfy { $0.x >= main.maxX }, "\(name)")
        }
        for name in below {
            let (main, people) = Self.stage(Self.window(name).viewport, kind: .presentation, people: 3)
            #expect(people.allSatisfy { $0.y >= main.maxY }, "\(name)")
        }
    }

    @Test func theSlideIsAsLargeAsTheWindowAllows() {
        let widths: [(String, Double)] = [
            ("iPhone upright", 390), ("iPhone sideways", 606), ("iPad 13 upright", 1032), ("iPad 13 sideways", 1333),
            ("iPad 11 upright", 834), ("iPad 11 sideways", 1022), ("iPad mini sideways", 945), ("Android phone sideways", 645),
            ("Android tablet sideways", 1092),
        ]
        for (name, width) in widths {
            let (main, _) = Self.stage(Self.window(name).viewport, kind: .presentation, people: 3)
            #expect(abs(Self.pictureWidth(main) - width) < 1, "\(name) \(Self.pictureWidth(main))")
        }
    }

    @Test func theSharedAreaDoesNotChangeWithTheNumberOfPeople() {
        for window in Self.windows() {
            for kind in Self.sharedKinds {
                let one = Self.stage(window.viewport, kind: kind, people: 1).main
                #expect(Self.stage(window.viewport, kind: kind, people: 12).main == one, "\(window.name) \(kind)")
            }
        }
    }

    @Test func aShortStageKeepsNoRoomForControlsThatGoAway() {
        for name in ["iPhone SE sideways", "iPhone sideways", "iPhone Pro Max sideways", "Android phone sideways",
                     "Android small phone sideways", "Android small phone sideways with a camera hole"] {
            let passing = Self.window(name)
            let staying = Self.window(name, controlsStay: true)
            for kind in Self.sharedKinds {
                let wide = Self.stage(passing.viewport, kind: kind, people: 3).main
                let held = Self.stage(staying.viewport, kind: kind, people: 3)
                let freedTop = name.hasPrefix("Android") && kind.isActivity ? 0 : passing.controls.top
                #expect(held.people.count >= 2, "\(name) \(kind)")
                #expect(wide.height == held.main.height + freedTop + passing.controls.bottom, "\(name) \(kind)")
                for frame in [held.main] + held.people {
                    #expect(frame.y >= staying.viewport.insetTop, "\(name) \(kind)")
                    #expect(frame.maxY <= staying.viewport.height - staying.viewport.insetBottom, "\(name) \(kind)")
                    #expect(frame.maxX <= staying.viewport.width - staying.viewport.insetTrailing, "\(name) \(kind)")
                }
            }
        }
        for window in Self.windows() where !StageLayoutPolicy.isCompactHeight(window.viewport) {
            let main = Self.stage(window.viewport, kind: .presentation, people: 3).main
            #expect(main.y == window.viewport.insetTop, "\(window.name)")
            #expect(main.maxY <= window.viewport.height - window.viewport.insetBottom, "\(window.name)")
        }
    }

    @Test func aMessageLiesOnThePeopleBelowOrUnderTheSlideBesideThem() {
        for window in Self.windows() {
            let viewport = window.viewport
            let slots = [StageSlot(id: "shared", role: .share, userId: "r0", fit: .fit), StageSlot(id: "p", role: .rail, userId: "r0", fit: .fill)]
            let frames = StageLayoutPolicy.frames(viewport: viewport, kind: .presentation, slots: slots, selfCorner: "bottom-right")
            let lanes = NoticeLaneGeometryPolicy.geometry(viewport: viewport, frames: frames, slots: slots)
            let bottom = StageViewportPolicy.toastBottom(viewport: viewport, kind: .presentation, frames: frames, slots: slots)
            if frames[1].x >= frames[0].maxX {
                #expect(viewport.width - lanes.toastTrailing < frames[1].x, "\(window.name)")
                #expect(bottom == viewport.insetBottom, "\(window.name)")
            } else {
                #expect(viewport.height - bottom - StageViewportPolicy.toastMinimumHeight >= frames[0].maxY, "\(window.name)")
            }
        }
    }

    @Test func yourOwnPictureStandsWithTheOthersWhileSomethingIsShared() {
        for mode in ["auto", "floating", "minimized", "tile"] {
            let stage = StagePresenter(shell: MeetingShellPresenter(defaults: IsolatedDefaults.make()))
            stage.setViewport(Self.window("iPad 11 sideways").viewport)
            stage.apply(StageFixtureScript.copy(StageFixtureScript.inputs(for: .presentation), selfViewMode: mode))
            #expect(stage.layout.kind == .presentation)
            #expect(stage.layout.slots.first { $0.id == "p:you" }?.role == .rail, "\(mode)")
        }
    }

    @Test func controlsLeaveAnActivityOnAPhoneHeldSideways() {
        let camerasOff = StageFixtureScript.copy(StageFixtureScript.inputs(for: .audioOnly), isGameActive: true, gameName: "Trivia")
        let stage = StagePresenter(shell: MeetingShellPresenter(defaults: IsolatedDefaults.make()))
        stage.setViewport(Self.window("iPhone sideways").viewport)
        stage.apply(camerasOff)
        #expect(stage.layout.kind == .game && stage.autoHideBlocker == .none)
        stage.setViewport(Self.window("iPhone upright").viewport)
        #expect(stage.autoHideBlocker == .noRemoteVideo)
    }

    @Test func controlsStayWhileYouPresentAndWhenYouAskedForThem() {
        let stage = StagePresenter(shell: MeetingShellPresenter(defaults: IsolatedDefaults.make()))
        stage.apply(StageFixtureScript.inputs(for: .presentation))
        #expect(!stage.controlsStay)
        stage.apply(StageFixtureScript.inputs(for: .presentationLocal))
        #expect(stage.controlsStay)
        stage.apply(StageFixtureScript.inputs(for: .presentation))
        #expect(!stage.controlsStay)
    }
}
#endif
