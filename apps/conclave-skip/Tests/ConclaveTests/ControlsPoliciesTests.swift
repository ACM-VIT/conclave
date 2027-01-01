#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct ControlsPoliciesTests {

    static let identity = MeetingSessionIdentity(callSession: 1, attempt: 1, attemptToken: "controls-tests")

    static func joined(isAdmin: Bool = false, isWebinarAttendee: Bool = false, isMuted: Bool = false, isCameraOff: Bool = false,
                       isAudioOnlyMode: Bool = false, hasActiveRemoteScreenShare: Bool = false, isScreenShareSupported: Bool = true,
                       unreadChatCount: Int = 0, pendingUsersCount: Int = 0, isNetworkOffline: Bool = false,
                       micToggleInFlight: Bool = false, cameraToggleInFlight: Bool = false, handToggleInFlight: Bool = false,
                       microphonePermission: MeetingMediaPermissionStatus = .granted,
                       cameraPermission: MeetingMediaPermissionStatus = .granted,
                       audioInterruption: AudioInterruptionKind = .none) -> MeetingShellInputs {
        MeetingShellInputs.make(identity: identity, connectionState: .joined, isNetworkOffline: isNetworkOffline,
                                roomId: "abc-defg-hij", displayName: "You", isAdmin: isAdmin, isWebinarAttendee: isWebinarAttendee,
                                isMuted: isMuted, isCameraOff: isCameraOff, isAudioOnlyMode: isAudioOnlyMode,
                                hasActiveRemoteScreenShare: hasActiveRemoteScreenShare, isScreenShareSupported: isScreenShareSupported,
                                unreadChatCount: unreadChatCount, pendingUsersCount: pendingUsersCount,
                                micToggleInFlight: micToggleInFlight, cameraToggleInFlight: cameraToggleInFlight,
                                handToggleInFlight: handToggleInFlight, microphonePermission: microphonePermission,
                                cameraPermission: cameraPermission, audioInterruption: audioInterruption)
    }

    static func recovering(_ base: MeetingShellInputs) -> MeetingShellInputs {
        MeetingShellInputs.make(identity: base.identity, connectionState: .reconnecting, isRecoveringConnection: true,
                                roomId: base.roomId, displayName: base.displayName, isAdmin: base.isAdmin,
                                isWebinarAttendee: base.isWebinarAttendee, isMuted: base.isMuted, isCameraOff: base.isCameraOff,
                                isScreenShareSupported: base.isScreenShareSupported, unreadChatCount: base.unreadChatCount,
                                pendingUsersCount: base.pendingUsersCount)
    }

    @MainActor
    final class Harness {
        let shell: MeetingShellPresenter
        let stage: StagePresenter
        let controls: CallControlsPresenter
        var commands: [MeetingShellCommand] = []
        var explanations: [ControlExplanation] = []
        var controlCommands: [CallControlsCommand] = []
        var refreshes = 0
        var extras: @MainActor (MeetingShellPresenter) -> CallControlsInputs = { shell in CallControlsInputs.fromShell(shell) }

        init(_ inputs: MeetingShellInputs, admitFirst: MeetingShellInputs? = nil,
             width: ControlsWindowClass = .compact, height: ControlsWindowClass = .regular, isPhone: Bool = true,
             extras: (@MainActor (MeetingShellPresenter) -> CallControlsInputs)? = nil) {
            let owner = MeetingShellPresenter(defaults: IsolatedDefaults.make())
            let stagePresenter = StagePresenter(shell: owner)
            shell = owner
            stage = stagePresenter
            controls = CallControlsPresenter(shell: owner, stage: stagePresenter)
            if let extras { self.extras = extras }
            shell.onCommand = { [weak self] command, ticket in
                self?.commands.append(command)
                if let ticket, command == .toggleHand { _ = self?.shell.finish(ticket, .completed) }
            }
            shell.panels.onSnapshotChanged = { [weak self] in self?.refresh() }
            controls.onExplain = { [weak self] explanation in self?.explanations.append(explanation) }
            controls.onCommand = { [weak self] command in self?.controlCommands.append(command) }
            controls.setWindow(width: width, height: height, isPhone: isPhone)
            if let admitFirst { shell.apply(admitFirst) }
            shell.apply(inputs)
            refresh()
        }

        func push(_ inputs: MeetingShellInputs) {
            shell.apply(inputs)
            refresh()
        }

        func refresh() {
            refreshes += 1
            controls.apply(extras(shell))
        }

        var ids: [String] { ControlBarPolicy.controlIds(controls.bar) }

        func model(_ kind: CallControlKind) -> CallControlModel? { controls.bar.control(kind) }
    }

    static func models(_ kinds: [CallControlKind]) -> [CallControlModel] {
        kinds.map { kind in
            CallControlModel(id: kind.rawValue, kind: kind, isOn: false, visual: .on, isBlocked: false, isPending: false,
                             reason: .none, reasonName: "", appliesAfterReconnect: false, badgeCount: 0, badgeMeaning: .none,
                             hasShortcut: false)
        }
    }

    static func snapshot(_ composition: ControlBarComposition, axis: ControlBarAxis = .horizontal) -> ControlBarSnapshot {
        ControlBarSnapshot(revision: 1, composition: composition, axis: axis, controls: models(ControlBarPolicy.order(composition)))
    }

    @Test func presenterApiCompilesAndMirrorsS1() {
        let h = Harness(Self.joined(isAdmin: true))
        let controls = h.controls
        let bar: ControlBarSnapshot = controls.bar
        let leaveState: LeaveSnapshot = controls.leaveState
        let explanation: ControlExplanation? = controls.explanation
        let prompt: ControlPermissionPrompt? = controls.permissionPrompt
        let shell: MeetingShellPresenter = controls.shell
        let stage: StagePresenter = controls.stage
        #expect(bar.revision > 0 && leaveState.canEndForEveryone && explanation == nil && prompt == nil)
        #expect(shell === h.shell && stage === h.stage)
        controls.apply(CallControlsInputs.fromShell(h.shell))
        controls.setWindow(width: .compact, height: .regular, isPhone: true)
        controls.setCompositionOverride(nil)
        controls.setOverflow(ids: [])
        controls.reportFit("Bar 0 of 0")
        let layout: ControlBarLayout = controls.layout
        #expect(layout.composition == .compact)
        #expect(controls.model(.hand)?.kind == .hand)
        #expect(controls.tap(.more) == .dispatched)
        controls.requestEndForEveryone(from: MeetingConfirmationInvoker.call)
        h.refresh()
        #expect(controls.leaveState.endPhase == .confirming)
        controls.cancelEnd(id: controls.leaveState.confirmationId)
        h.refresh()
        #expect(controls.leaveState.endPhase == .idle)
        #expect(controls.confirmEndForEveryone(id: 999, postRecap: false) == .ignored)
        controls.dismissPermissionPrompt(id: 0)
        let onExplain: ((ControlExplanation) -> Void)? = controls.onExplain
        let onCommand: ((CallControlsCommand) -> Void)? = controls.onCommand
        #expect(onExplain != nil && onCommand != nil)
        #expect(controls.applyCount > 0 && controls.barPublishCount > 0)
        #expect(controls.explainCount == 0 && controls.promptCount == 0 && controls.commandCount == 0)
        #expect(controls.leave() == .dispatched)
        #expect(h.commands.last == .leave)
        controls.reset()
        #expect(controls.inputs == CallControlsInputs.make() && controls.fitReadout == "none")
    }

    @Test func compositionFollowsTheWindowClasses() {
        func layout(_ width: ControlsWindowClass, _ height: ControlsWindowClass, phone: Bool, attendee: Bool = false) -> ControlBarLayout {
            ControlBarPolicy.layout(width: width, height: height, isPhone: phone, isAttendee: attendee)
        }

        #expect(layout(.compact, .regular, phone: true) == ControlBarLayout(composition: .compact, axis: .horizontal))
        #expect(layout(.compact, .regular, phone: false) == ControlBarLayout(composition: .compact, axis: .horizontal))

        #expect(layout(.compact, .compact, phone: true) == ControlBarLayout(composition: .compact, axis: .vertical))
        #expect(layout(.regular, .compact, phone: true) == ControlBarLayout(composition: .compact, axis: .vertical))

        #expect(layout(.regular, .regular, phone: false) == ControlBarLayout(composition: .wide, axis: .horizontal))

        #expect(layout(.regular, .compact, phone: false) == ControlBarLayout(composition: .compact, axis: .horizontal))

        #expect(layout(.regular, .regular, phone: false, attendee: true).composition == .attendee)
        #expect(layout(.compact, .compact, phone: true, attendee: true) == ControlBarLayout(composition: .attendee, axis: .vertical))
    }

    @Test func orderAndHiddenControlsPerComposition() {
        let compact = Harness(Self.joined())
        #expect(compact.ids == ["microphone", "camera", "chat", "more", "leave"])
        let wide = Harness(Self.joined(), width: .regular, height: .regular, isPhone: false)
        #expect(wide.ids == ["microphone", "camera", "screenShare", "hand", "chat", "participants", "more", "leave"])

        let noShare = Harness(Self.joined(isScreenShareSupported: false), width: .regular, height: .regular, isPhone: false)
        #expect(noShare.ids == ["microphone", "camera", "hand", "chat", "participants", "more", "leave"])

        let attendee = Harness(Self.joined(isWebinarAttendee: true)) { shell in
            CallControlsInputs.fromShell(shell, isWebinarQaEnabled: true, webinarQaUnseen: 2, attendeeCanRaiseHand: true)
        }
        #expect(attendee.ids == ["hand", "qa", "leave"])
        #expect(attendee.model(.qa)?.badgeCount == 2)
        let noHand = Harness(Self.joined(isWebinarAttendee: true)) { shell in
            CallControlsInputs.fromShell(shell, isWebinarQaEnabled: true)
        }
        #expect(noHand.ids == ["qa", "leave"])
        let qaOff = Harness(Self.joined(isWebinarAttendee: true))
        #expect(qaOff.ids == ["leave"])

        for composition in ControlBarComposition.allCases {
            #expect(ControlBarPolicy.order(composition).last == .leave)
        }
    }

    @Test func visualAndGestureMapping() {
        #expect(ControlBarPolicy.visual(kind: .microphone, isOn: true) == .on)
        #expect(ControlBarPolicy.visual(kind: .microphone, isOn: false) == .off)
        #expect(ControlBarPolicy.visual(kind: .camera, isOn: false) == .off)

        for kind in [CallControlKind.hand, .screenShare, .chat, .participants, .qa] {
            #expect(ControlBarPolicy.visual(kind: kind, isOn: false) == .on, "\(kind)")
            #expect(ControlBarPolicy.visual(kind: kind, isOn: true) == .engaged, "\(kind)")
        }
        #expect(ControlBarPolicy.visual(kind: .more, isOn: true) == .on && ControlBarPolicy.visual(kind: .leave, isOn: false) == .on)
        func gesture(_ kind: CallControlKind, _ isOn: Bool) -> FeedbackKind? {
            ControlBarPolicy.gestureKind(CallControlModel(id: kind.rawValue, kind: kind, isOn: isOn, visual: .on, isBlocked: false,
                                                          isPending: false, reason: .none, reasonName: "", appliesAfterReconnect: false,
                                                          badgeCount: 0, badgeMeaning: .none, hasShortcut: false))
        }
        #expect(gesture(.microphone, true) == .micOff && gesture(.microphone, false) == .micOn)
        #expect(gesture(.camera, true) == .cameraOff && gesture(.camera, false) == .cameraOn)
        #expect(gesture(.hand, true) == .handLowered && gesture(.hand, false) == .handRaised)

        for kind in [CallControlKind.screenShare, .chat, .participants, .qa, .more, .leave] {
            #expect(gesture(kind, false) == nil && gesture(kind, true) == nil, "\(kind)")
        }
    }

    @Test func recoveryAndOfflineKeepEveryPositionAndChangeOnlyReasons() {
        for admin in [false, true] {
            let normal = Harness(Self.joined(isAdmin: admin), width: .regular, height: .regular, isPhone: false)
            let base = Self.joined(isAdmin: admin)
            let recovering = Harness(Self.recovering(base), admitFirst: base, width: .regular, height: .regular, isPhone: false)
            let offline = Harness(Self.joined(isAdmin: admin, isNetworkOffline: true), width: .regular, height: .regular, isPhone: false)
            #expect(recovering.ids == normal.ids && offline.ids == normal.ids)

            for h in [recovering, offline] {
                #expect(h.model(.microphone)?.isBlocked == false && h.model(.microphone)?.appliesAfterReconnect == true)
                #expect(h.model(.camera)?.isBlocked == false && h.model(.camera)?.appliesAfterReconnect == true)
                #expect(h.model(.chat)?.isBlocked == false && h.model(.participants)?.isBlocked == false)
                #expect(h.model(.more)?.isBlocked == false && h.model(.leave)?.isBlocked == false)
            }
            #expect(recovering.model(.screenShare)?.reason == .reconnecting && recovering.model(.hand)?.reason == .reconnecting)
            #expect(offline.model(.screenShare)?.reason == .offline && offline.model(.hand)?.reason == .offline)
            #expect(recovering.model(.screenShare)?.isBlocked == true && offline.model(.hand)?.isBlocked == true)
        }
    }

    @Test func blockedBarTapsExplainWithoutDispatching() {

        let base = Self.joined()
        let h = Harness(Self.recovering(base), admitFirst: base, width: .regular, height: .regular, isPhone: false)
        #expect(h.controls.tap(.screenShare) == .explained)
        #expect(h.commands.isEmpty)
        #expect(h.explanations.map { $0.reason } == [.reconnecting])
        #expect(h.controls.explanation?.kind == .screenShare && h.controls.explainCount == 1)

        #expect(h.controls.tap(.hand) == .explained)
        #expect(h.explanations.map { $0.id } == [1, 2] && h.commands.isEmpty)

        #expect(h.controls.tap(.microphone) == .dispatched)
        #expect(h.commands == [.toggleMicrophone])

        let share = Harness(Self.joined(hasActiveRemoteScreenShare: true), width: .regular, height: .regular, isPhone: false) { shell in
            CallControlsInputs.fromShell(shell, presenterName: "Avery")
        }
        #expect(share.model(.screenShare)?.reason == .remoteShareActive && share.model(.screenShare)?.reasonName == "Avery")
        #expect(share.controls.tap(.screenShare) == .explained && share.commands.isEmpty)
        #expect(share.explanations.first?.reasonName == "Avery" && share.explanations.first?.actionId == "")

        let audioOnly = Harness(Self.joined(isCameraOff: true, isAudioOnlyMode: true))
        #expect(audioOnly.model(.camera)?.reason == .audioOnly && audioOnly.model(.camera)?.isBlocked == true)
        #expect(audioOnly.controls.tap(.camera) == .explained && audioOnly.commands.isEmpty)
        #expect(audioOnly.explanations.first?.actionId == "turnOffAudioOnly")

        let hostOff = Harness(Self.joined(isMuted: true, isCameraOff: true)) { shell in
            CallControlsInputs.fromShell(shell, isMicDisabledByHost: true, isCameraDisabledByHost: true)
        }
        #expect(hostOff.model(.microphone)?.reason == .disabledByHost && hostOff.model(.camera)?.reason == .disabledByHost)
        #expect(hostOff.controls.tap(.microphone) == .explained && hostOff.commands.isEmpty)
        let hostOffLive = Harness(Self.joined(isMuted: false)) { shell in
            CallControlsInputs.fromShell(shell, isMicDisabledByHost: true)
        }
        #expect(hostOffLive.model(.microphone)?.isBlocked == false)
        #expect(ControlBarPolicy.explains(.notJoined) == false && ControlBarPolicy.explains(.leaving) == false)
    }

    @Test func explanationsReachTheStageToastLaneAsLocalNotices() throws {
        let explanation = ControlExplanation(id: 7, kind: .screenShare, reason: .remoteShareActive, reasonName: "Avery", actionId: "")
        let notice = ControlBarPolicy.explanationNotice(explanation)
        #expect(notice.kind == NoticeKind.blockedExplanation && notice.lane == .toast && notice.expiresAtMillis == 0)
        #expect(notice.userId == "screenShare" && notice.detail == "remoteShareActive" && notice.name == "Avery" && notice.actions.isEmpty)
        let back = try #require(ControlBarPolicy.explanation(fromNotice: notice))
        #expect(back.kind == .screenShare && back.reason == .remoteShareActive && back.reasonName == "Avery" && back.actionId == "")
        let audioOnly = ControlBarPolicy.explanationNotice(ControlExplanation(id: 8, kind: .camera, reason: .audioOnly, reasonName: "",
                                                                              actionId: NoticeAction.turnOffAudioOnly))
        #expect(audioOnly.actions.map { $0.id } == [NoticeAction.turnOffAudioOnly])
        #expect(ControlBarPolicy.explanation(fromNotice: audioOnly)?.actionId == NoticeAction.turnOffAudioOnly)
        #expect(ControlBarPolicy.explanation(fromNotice: MeetingNotice.make(kind: NoticeKind.linkCopied)) == nil)
    }

    @Test func permissionsAndSystemPausedAudio() {

        let denied = Harness(Self.joined(isCameraOff: true, cameraPermission: .denied))
        #expect(denied.model(.camera)?.reason == .permissionDenied && denied.model(.camera)?.isBlocked == true)
        #expect(denied.controls.tap(.camera) == .explained)
        #expect(denied.commands.isEmpty && denied.controls.permissionPrompt?.kind == .camera && denied.controls.promptCount == 1)
        let id = denied.controls.permissionPrompt?.id ?? 0
        denied.controls.dismissPermissionPrompt(id: id + 1)
        #expect(denied.controls.permissionPrompt != nil)
        denied.controls.dismissPermissionPrompt(id: id)
        #expect(denied.controls.permissionPrompt == nil)

        let undetermined = Harness(Self.joined(isMuted: true, microphonePermission: .undetermined))
        #expect(undetermined.controls.tap(.microphone) == .explained)
        #expect(undetermined.controlCommands == [.requestMicrophonePermission] && undetermined.commands.isEmpty)

        let pausedMuted = Harness(Self.joined(isMuted: true, audioInterruption: .otherAudio))
        #expect(pausedMuted.model(.microphone)?.isBlocked == true && pausedMuted.model(.microphone)?.reason == .audioInterrupted)
        #expect(pausedMuted.controls.tap(.microphone) == .ignored && pausedMuted.explanations.isEmpty && pausedMuted.commands.isEmpty)
        let pausedLive = Harness(Self.joined(isMuted: false, audioInterruption: .otherAudio))
        #expect(pausedLive.model(.microphone)?.isBlocked == false && pausedLive.model(.microphone)?.reason == .audioInterrupted)
        #expect(pausedLive.controls.tap(.microphone) == .dispatched && pausedLive.commands == [.toggleMicrophone])
        let held = Harness(Self.joined(isMuted: true, audioInterruption: .held))
        #expect(held.model(.microphone)?.reason == .onHold && held.controls.tap(.microphone) == .ignored)
    }

    @Test func micTapTowardMutedWhilePendingStillDispatches() {

        let unmutePending = Harness(Self.joined(isMuted: false, micToggleInFlight: true))
        #expect(unmutePending.model(.microphone)?.isPending == true && unmutePending.model(.microphone)?.isBlocked == false)
        #expect(unmutePending.controls.tap(.microphone) == .dispatched)
        #expect(unmutePending.commands == [.toggleMicrophone])

        let mutePending = Harness(Self.joined(isMuted: true, micToggleInFlight: true))
        #expect(mutePending.controls.tap(.microphone) == .ignored && mutePending.commands.isEmpty)

        let cameraOnPending = Harness(Self.joined(isCameraOff: false, cameraToggleInFlight: true))
        #expect(cameraOnPending.controls.tap(.camera) == .dispatched && cameraOnPending.commands == [.toggleCamera])
        let cameraOffPending = Harness(Self.joined(isCameraOff: true, cameraToggleInFlight: true))
        #expect(cameraOffPending.controls.tap(.camera) == .ignored && cameraOffPending.commands.isEmpty)

        let hand = Harness(Self.joined(handToggleInFlight: true), width: .regular, height: .regular, isPhone: false)
        #expect(hand.model(.hand)?.isPending == true && hand.controls.tap(.hand) == .ignored && hand.commands.isEmpty)
    }

    @Test func invokersToggleTheirPanelAndDrawEngagedFromTheSnapshot() {
        let h = Harness(Self.joined(unreadChatCount: 3), width: .regular, height: .regular, isPhone: false)
        #expect(h.model(.chat)?.badgeCount == 3 && h.model(.chat)?.visual == .on)
        let before = h.refreshes
        #expect(h.controls.tap(.participants) == .dispatched)

        #expect(h.refreshes == before + 1)
        #expect(h.shell.panels.snapshot.current?.panel == .participants && h.shell.panels.snapshot.current?.invoker == .call)
        #expect(h.model(.participants)?.isOn == true && h.model(.participants)?.visual == .engaged)

        #expect(h.controls.tap(.participants) == .dispatched)
        #expect(h.refreshes == before + 2 && h.shell.panels.snapshot.isDismissing)
        if let current = h.shell.panels.snapshot.current {
            h.shell.panels.didDismiss(session: h.shell.panels.snapshot.session, presentationID: current.presentationID)
        }
        #expect(h.refreshes == before + 3 && h.model(.participants)?.visual == .on)

        _ = h.controls.tap(.chat)
        #expect(h.model(.chat)?.visual == .engaged && h.model(.chat)?.badgeCount == 0)
        #expect(h.shell.panels.currentPanelName == MeetingPanel.chat.rawValue)
    }

    @Test func badgesFollowTheRoleAndTheComposition() {

        let compactHost = Harness(Self.joined(isAdmin: true, unreadChatCount: 120, pendingUsersCount: 3))
        #expect(compactHost.model(.more)?.badgeCount == 3 && compactHost.model(.more)?.badgeMeaning == .waiting)
        #expect(compactHost.model(.chat)?.badgeCount == 120 && compactHost.model(.chat)?.badgeMeaning == .unread)
        #expect(ConclaveBadgeCount.isCapped(120))
        let wideHost = Harness(Self.joined(isAdmin: true, pendingUsersCount: 3), width: .regular, height: .regular, isPhone: false)
        #expect(wideHost.model(.participants)?.badgeCount == 3 && wideHost.model(.participants)?.badgeMeaning == .waiting)
        #expect(wideHost.model(.more)?.badgeCount == 0)

        let guest = Harness(Self.joined(pendingUsersCount: 3))
        #expect(guest.model(.more)?.badgeCount == 0 && guest.model(.more)?.badgeMeaning == CallControlBadgeMeaning.none)

        let attendee = Harness(Self.joined(isWebinarAttendee: true)) { shell in
            CallControlsInputs.fromShell(shell, isWebinarQaEnabled: true, webinarQaUnseen: 2, hasOpenVote: true, liveNotes: .needsAttention)
        }
        #expect(attendee.model(.qa)?.badgeCount == 2 && attendee.model(.qa)?.badgeMeaning == .new)
        #expect(attendee.model(.more) == nil && attendee.controls.more.sections.isEmpty)
    }

    @Test func moreAddsUpEverythingThatWaitsBehindIt() {
        let vote = Harness(Self.joined()) { shell in CallControlsInputs.fromShell(shell, hasOpenVote: true) }
        #expect(vote.model(.more)?.badgeCount == 1 && vote.model(.more)?.badgeMeaning == .new)
        let notes = Harness(Self.joined()) { shell in CallControlsInputs.fromShell(shell, liveNotes: .needsAttention) }
        #expect(notes.model(.more)?.badgeCount == 1 && notes.model(.more)?.badgeMeaning == .new)
        for quiet in [LiveNotesState.off, .live, .paused] {
            let calm = Harness(Self.joined()) { shell in CallControlsInputs.fromShell(shell, liveNotes: quiet) }
            #expect(calm.model(.more)?.badgeCount == 0)
        }

        let all = Harness(Self.joined(isAdmin: true, unreadChatCount: 4, pendingUsersCount: 3)) { shell in
            CallControlsInputs.fromShell(shell, webinarQaUnseen: 2, isWebinarEnabled: true, hasOpenVote: true, liveNotes: .needsAttention)
        }
        #expect(all.model(.more)?.badgeCount == 3 + 2 + 1 + 1 && all.model(.more)?.badgeMeaning == .new)
        #expect(all.model(.chat)?.badgeCount == 4)
        all.controls.setOverflow(ids: ["chat"])
        #expect(all.model(.more)?.badgeCount == 3 + 4 + 2 + 1 + 1)

        let guest = Harness(Self.joined(pendingUsersCount: 3)) { shell in
            CallControlsInputs.fromShell(shell, webinarQaUnseen: 2, isWebinarEnabled: true)
        }
        #expect(guest.model(.more)?.badgeCount == 0)
    }

    @Test func aWideBarCountsWaitingPeopleOnMoreOnlyAfterParticipantsMovedThere() {
        let wide = Harness(Self.joined(isAdmin: true, pendingUsersCount: 3), width: .regular, height: .regular, isPhone: false)
        #expect(wide.model(.more)?.badgeCount == 0)
        wide.controls.setOverflow(ids: ["participants"])
        #expect(wide.model(.more)?.badgeCount == 3 && wide.model(.more)?.badgeMeaning == .waiting)
    }

    @Test func leaveSnapshotFollowsS1AndLeaveStaysAvailable() {
        let confirm = ControlsFixtureSession(state: .endConfirm)
        #expect(confirm.controls.leaveState.endPhase == .confirming)
        #expect(confirm.controls.leaveState.confirmationInvoker == MeetingConfirmationInvoker.call)
        #expect(confirm.controls.leaveState.canEndForEveryone)
        let failed = ControlsFixtureSession(state: .endFailed)
        #expect(failed.controls.leaveState.endPhase == .failed && failed.controls.leaveState.endFailure == "rejectedByServer")

        #expect(failed.controls.bar.control(.leave)?.isBlocked == false)
        let leaving = ControlsFixtureSession(state: .leaving)
        #expect(leaving.controls.leaveState.leavePhase == .leaving)
        for model in leaving.controls.bar.controls {
            #expect(model.isBlocked, "\(model.id) stays enabled while leaving")
        }
        #expect(leaving.controls.bar.control(.microphone)?.reason == .leaving)
        let guest = ControlsFixtureSession(state: .guest)
        #expect(guest.controls.leaveState.canEndForEveryone == false && guest.controls.bar.control(.leave)?.hasShortcut == false)
        let host = ControlsFixtureSession(state: .host)
        #expect(host.controls.bar.control(.leave)?.hasShortcut == true)
    }

    @Test func compactBarFitIsArithmeticAtTheStatedSizes() {
        let compact = Self.snapshot(.compact)

        let at375 = ControlBarPolicy.iosPlan(bar: compact, width: 375, height: 667, scaledDiameter: 52)
        #expect(at375.targetWidth == 52 && at375.spacing == 12 && at375.moved.isEmpty && at375.requiredWidth <= 375)
        let at320 = ControlBarPolicy.iosPlan(bar: compact, width: 320, height: 568, scaledDiameter: 52)
        #expect(at320.targetWidth == 49 && at320.moved.isEmpty && at320.requiredWidth <= 320)

        let column = ControlBarPolicy.iosPlan(bar: Self.snapshot(.compact, axis: .vertical), width: 667, height: 375, scaledDiameter: 52)
        #expect(column.targetWidth == 49 && column.moved.isEmpty)

        let iPad = ControlBarPolicy.iosPlan(bar: Self.snapshot(.wide), width: 834, height: 1194, scaledDiameter: 52)
        #expect(iPad.targetWidth == 52 && iPad.moved.isEmpty)

        let android360 = ControlBarPolicy.androidPlan(bar: compact, availableWidth: 360)
        #expect(android360.targetWidth == 48 && android360.requiredWidth == 321 && android360.moved.isEmpty)
        #expect(ControlBarPolicy.fitReadout(plan: android360, available: 360, composition: .compact).hasPrefix("Bar 321 of 360 compact"))
        let android412 = ControlBarPolicy.androidPlan(bar: compact, availableWidth: 412)
        #expect(android412.targetWidth == 56 && android412.requiredWidth == 353)
        let wide600 = ControlBarPolicy.androidPlan(bar: Self.snapshot(.wide), availableWidth: 600)
        #expect(wide600.targetWidth == 56 && wide600.requiredWidth == 545 && wide600.moved.isEmpty)

        let tablet = ControlBarPolicy.androidPlan(bar: Self.snapshot(.wide), availableWidth: 1200)
        #expect(tablet.requiredWidth <= ControlBarPolicy.androidMaxToolbarWidth)

        let split = ControlBarPolicy.androidPlan(bar: compact, availableWidth: 320)
        #expect(split.moved == ["chat"] && split.targetWidth == 48 && split.fits)
        #expect(ControlBarPolicy.shownControls(compact, moved: split.moved).map { $0.id } == ["microphone", "camera", "more", "leave"])

        for composition in ControlBarComposition.allCases {
            #expect(!ControlBarPolicy.moveOrder(composition).contains(CompactBarFit.leaveControlID))
        }
    }

    @Test func openingAPanelBesideTheStageNeverMovesLeave() {
        let windows: [(Double, Double, PanelPlatform)] = [
            (1376, 1032, .iOS), (1032, 1376, .iOS), (1210, 834, .iOS), (834, 1210, .iOS), (744, 1133, .iOS),
            (1280, 800, .android), (840, 1280, .android),
        ]
        for (width, height, platform) in windows {
            let window = PanelWindow(width: width, height: height, horizontalRegular: true, verticalRegular: true)
            let place: (Double) -> (row: [String], leading: Double, trailing: Double) = { stageWidth in
                let steady = ControlBarPolicy.steadyWidth(stageWidth: stageWidth, window: window)
                let bar = Self.snapshot(.wide)
                let plan = platform == .iOS
                    ? ControlBarPolicy.iosPlan(bar: bar, width: steady, height: height, scaledDiameter: 52)
                    : ControlBarPolicy.androidPlan(bar: bar, availableWidth: steady)
                let leading = ControlBarPolicy.steadyLeading(barWidth: plan.requiredWidth, steadyWidth: steady, windowWidth: width)
                return (ControlBarPolicy.shownControls(bar, moved: plan.moved).map(\.id), leading, leading + plan.requiredWidth)
            }
            let beside = width - PanelPresentationPolicy.paneWidth - PanelPresentationPolicy.paneDividerWidth
            let closed = place(width)
            let open = place(beside)
            #expect(closed == open, "\(width)x\(height)")
            #expect(open.row.last == "leave" && open.leading >= 0 && open.trailing <= beside, "\(width)x\(height)")
        }
    }

    @Test func iPadWindowMinimumComesFromCompactBarFit() {

        #expect(CompactBarFit.fits(targets: [44, 44, 44, 44, 44], spacing: DesignTokens.space8, padding: CompactBarFit.iosPadding,
                                   available: ConclaveWindowMetrics.minimumWidth))
    }

    @Test func everyFixtureStateBuildsItsCell() {
        for state in ControlsFixtureState.allCases {
            let session = ControlsFixtureSession(state: state)
            #expect(!session.controls.bar.controls.isEmpty, "\(state.rawValue)")
            #expect(session.controls.bar.controls.last?.kind == .leave, "\(state.rawValue)")
            #expect(ControlsFixtureScript.state(named: " " + state.rawValue + "\n") == state)
        }
        #expect(ControlsFixtureScript.state(named: "grid-6") == nil)

        func ids(_ state: ControlsFixtureState) -> [String] { ControlBarPolicy.controlIds(ControlsFixtureSession(state: state).controls.bar) }
        #expect(ids(.recovering) == ids(.guest) && ids(.offline) == ids(.guest))
        #expect(ids(.hostRecovering) == ids(.host) && ids(.hostOffline) == ids(.host))
        #expect(ids(.wide) == ["microphone", "camera", "screenShare", "hand", "chat", "participants", "more", "leave"])
        #expect(ids(.wideRecovering) == ids(.wide))
        #expect(ids(.attendee) == ["hand", "qa", "leave"])
        #expect(ControlsFixtureSession(state: .attendeeQa2).controls.bar.control(.qa)?.badgeCount == 2)
        #expect(ControlsFixtureSession(state: .hostWaiting3).controls.bar.control(.more)?.badgeCount == 3)
        #expect(ControlsFixtureSession(state: .handRaising).controls.bar.control(.hand)?.isPending == true)
        #expect(ControlsFixtureSession(state: .cameraDenied).controls.bar.control(.camera)?.reason == .permissionDenied)
        #expect(ControlsFixtureSession(state: .hostDisabledMedia).controls.bar.control(.microphone)?.reason == .disabledByHost)
        #expect(ControlsFixtureSession(state: .remoteShare).controls.bar.control(.screenShare)?.reasonName == "Avery")
    }

    @Test func fixtureCountersFollowTheCells() {

        let recovering = ControlsFixtureSession(state: .recovering)
        #expect(recovering.controls.tap(.microphone) == .dispatched)
        #expect(recovering.counters.toggleMicrophone == 1)
        let wideRecovering = ControlsFixtureSession(state: .wideRecovering)
        #expect(wideRecovering.controls.tap(.screenShare) == .explained)
        #expect(wideRecovering.counters.toggleShare == 0 && wideRecovering.controls.explainCount == 1)
        #expect(wideRecovering.countersReadout().contains("explain=1"))

        let slow = ControlsFixtureSession(state: .slowAck)
        slow.sleep = { _ in }
        #expect(slow.controls.tap(.microphone) == .dispatched)
        #expect(slow.controls.bar.control(.microphone)?.isPending == true && slow.controls.bar.control(.microphone)?.isOn == true)
        #expect(slow.controls.tap(.microphone) == .dispatched)
        #expect(slow.counters.toggleMicrophone == 2 && slow.controls.bar.control(.microphone)?.isOn == false)

        if slow.controls.bar.control(.microphone)?.isPending == true {
            #expect(slow.controls.tap(.microphone) == .ignored && slow.counters.toggleMicrophone == 2)
        }

        let wide = ControlsFixtureSession(state: .wide)
        _ = wide.controls.tap(.participants)
        #expect(wide.counters.panelPresent == 1 && wide.panelReadout().hasPrefix("panel=participants invoker=call"))
    }

}

#if os(macOS)

@MainActor
@Suite(.serialized)
struct ControlsViewModelWiringTests {
    private func makeJoinedViewModel() -> MeetingViewModel {
        let viewModel = isolatedViewModel()
        viewModel.state = MeetingState(userId: "local@example.com#local-session", sessionId: "local-session")
        viewModel.state.sfuUserId = "local@example.com"
        viewModel.state.roomId = "room-a"
        viewModel.state.connectionState = ConnectionState.joined
        return viewModel
    }

    @Test func everyControlsFieldRefreshesTheControlsOnceAndHotFieldsNever() {
        let viewModel = makeJoinedViewModel()
        let state = viewModel.state
        func refreshesOnce(_ name: String, _ change: () -> Void) {
            let before = viewModel.controlsRefreshCount
            change()
            #expect(viewModel.controlsRefreshCount == before + 1, "\(name) refreshed \(viewModel.controlsRefreshCount - before) times")
            #expect(viewModel.controls.inputs == viewModel.makeCallControlsInputs(), "\(name) left stale controls inputs")
        }
        func refreshesNever(_ name: String, _ change: () -> Void) {
            let before = viewModel.controlsRefreshCount
            change()
            #expect(viewModel.controlsRefreshCount == before, "\(name) refreshed the controls")
        }

        refreshesOnce("isRoomLocked") { state.isRoomLocked = true }
        refreshesOnce("isWebinarEnabled") { state.isWebinarEnabled = true }
        refreshesOnce("isBrowserActive") { state.isBrowserActive = true }
        refreshesOnce("activeAppId") { state.activeAppId = "wheel" }
        refreshesOnce("viewMode") { state.viewMode = .tiled }

        refreshesOnce("isMuted") { state.isMuted = false }
        refreshesOnce("isCameraOff") { state.isCameraOff = false }
        refreshesOnce("isAdmin") { state.isAdmin = true }
        refreshesOnce("pendingUsers") { state.pendingUsers["p@example.com#p"] = "Pat" }
        refreshesOnce("isReactionsDisabled") { state.isReactionsDisabled = true }
        refreshesOnce("activeScreenShareUserId") { state.activeScreenShareUserId = "r@example.com#r" }
        refreshesOnce("isNetworkOffline") { state.isNetworkOffline = true }

        refreshesOnce("panel open") { viewModel.shell.panels.present(.participants, from: .call) }
        #expect(viewModel.controls.inputs.currentPanel == MeetingPanel.participants.rawValue)

        refreshesNever("activeSpeakerId") { state.activeSpeakerId = "r@example.com#r" }
        refreshesNever("activeReactions") { state.activeReactions = [] }
        refreshesNever("displayNames") { state.displayNames["r@example.com#r"] = "Rae" }
    }
}
#endif
#endif
