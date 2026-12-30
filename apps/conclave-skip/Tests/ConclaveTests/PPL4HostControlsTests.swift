#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct PPL4HostControlsTests {
    private let me = "u-ishaan"

    private final class CommandLog {
        var commands: [PeopleCommand] = []
        var tickets: [HostActionTicket] = []
    }

    private func makeHost(sharing: Bool = false, hand: Bool = false, phase: String = MeetingPhaseKind.inCall.rawValue,
                          host: HostControlsInputs = HostControlsInputs.make(callSession: 1)) -> (PeoplePresenter, CommandLog) {
        let shell = MeetingShellPresenter(defaults: IsolatedDefaults.make())
        let people = PeoplePresenter(shell: shell, stage: StagePresenter(shell: shell))
        let log = CommandLog()
        people.onCommand = { command, ticket in
            log.commands.append(command)
            log.tickets.append(ticket)
        }
        people.platform = NoticePlatform.ios
        people.apply(PeopleInputs.make(
            callSession: 1, attempt: 1, phase: phase, localUserId: me,
            participants: [
                PeopleParticipantInput.make(userId: me, displayName: "Ishaan", isLocal: true),
                PeopleParticipantInput.make(userId: "u-lee", displayName: "Lee Park", isMuted: false, isHandRaised: hand,
                                            isScreenSharing: sharing, joinSerial: 1),
            ],
            isRosterLoaded: true, isAdmin: true, hostUserId: me, hostUserIds: [me]))
        people.host.apply(host)
        return (people, log)
    }

    @Test func aPendingPolicyShowsItsIntentAndReturnsOnceOnFailure() throws {
        let (people, log) = makeHost()
        let host = people.host
        #expect(host.snapshot.isAvailable)
        #expect(host.snapshot.policy(.lockMeeting)?.shownOn == false)
        #expect(host.setPolicy(.lockMeeting, on: true) == .dispatched)
        let pending = host.snapshot.policy(.lockMeeting)
        #expect(pending?.isPending == true)
        #expect(pending?.shownOn == true)
        #expect(pending?.isOn == false)
        #expect(pending?.isEnabled == false)
        #expect(log.commands.first?.kind == .setPolicy)
        #expect(log.commands.first?.text == HostPolicyID.lockMeeting.rawValue)
        #expect(log.commands.first?.flag == true)

        #expect(host.setPolicy(.lockMeeting, on: false) == .ignored)
        #expect(host.setPolicy(.blockGuests, on: false) == .ignored)
        people.finish(try #require(log.tickets.first), HostActionResult.failed(.rejectedByServer))
        let failed = host.snapshot.policy(.lockMeeting)
        #expect(failed?.isPending == false)
        #expect(failed?.shownOn == false)
        #expect(people.lastFailure?.sourceKey == HostPolicyID.lockMeeting.rawValue)
        #expect(people.lastFailure?.placement == HostFailurePlacement.panelInline.rawValue)

        #expect(PeopleFailureCopy.kind(action: people.lastFailure?.action ?? "", failure: people.lastFailure?.failure ?? "",
                                       sourceKey: people.lastFailure?.sourceKey ?? "") == PeopleFailureCopy.lockMeeting)
    }

    @Test func theAcknowledgedServerStateIsWhatTheSwitchShowsAfterwards() throws {
        let (people, log) = makeHost()
        let host = people.host
        host.setPolicy(.photos, on: false)
        people.finish(try #require(log.tickets.first), HostActionResult.completed)

        #expect(host.snapshot.policy(.photos)?.shownOn == true)
        host.apply(HostControlsInputs.make(callSession: 1, isImageAttachmentsEnabled: false))
        #expect(host.snapshot.policy(.photos)?.shownOn == false)
    }

    @Test func recoveringDisablesEveryRowWithTheReason() {
        let (people, _) = makeHost(phase: MeetingPhaseKind.recovering.rawValue)
        let host = people.host
        #expect(host.snapshot.policy(.allowChat)?.isEnabled == false)
        #expect(host.snapshot.policy(.allowChat)?.reason == MeetingBlockedReason.reconnecting.rawValue)
        #expect(host.snapshot.bulkRow(.muteAll)?.isEnabled == false)
        #expect(host.setPolicy(.allowChat, on: false) == .ignored)
    }

    @Test func policyIdsAndPositivePhrasingStayStable() {

        let inputs = HostControlsInputs.make(isChatLocked: true, isTtsDisabled: true, isReactionsDisabled: false)
        #expect(!HostControlsPolicy.isOn(.allowChat, inputs: inputs))
        #expect(!HostControlsPolicy.isOn(.readAloud, inputs: inputs))
        #expect(HostControlsPolicy.isOn(.reactions, inputs: inputs))
    }

    @Test func bulkRowsFollowSharesAndHandsAndMediaBulkConfirms() {
        let (quiet, _) = makeHost()
        #expect(quiet.host.snapshot.visibleBulk().map { $0.bulk } == [.muteAll, .camerasOff])
        let (people, log) = makeHost(sharing: true, hand: true)
        let host = people.host
        #expect(host.snapshot.visibleBulk().map { $0.bulk } == [.muteAll, .camerasOff, .stopAllShares, .lowerAllHands])
        host.requestBulk(.muteAll)
        #expect(people.confirmation?.kind == .muteAll)
        #expect(people.confirmation?.source == PeopleActionSource.hostControls)
        #expect(log.commands.isEmpty)
        people.confirm(id: people.confirmation?.id ?? 0, block: false)
        #expect(log.commands.last?.kind == .bulk)
        #expect(log.commands.last?.text == HostBulkID.muteAll.rawValue)
        #expect(host.snapshot.bulkRow(.muteAll)?.isPending == true)

        host.requestBulk(.lowerAllHands)
        #expect(log.commands.last?.text == HostBulkID.lowerAllHands.rawValue)
        #expect(people.confirmation == nil)
    }

    @Test func theInviteCodeDraftClearsOnlyAfterTheAcknowledgement() throws {
        let (people, log) = makeHost()
        let host = people.host
        host.drafts.meetingCode = "4821"
        host.setMeetingInviteCode("4821")
        #expect(host.snapshot.inviteCodePhase == HostFieldPhase.sending)
        people.finish(try #require(log.tickets.first), HostActionResult.failed(.ackTimedOut))
        #expect(host.drafts.meetingCode == "4821")
        #expect(host.snapshot.inviteCodePhase == HostFieldPhase.failed)
        #expect(people.lastFailure?.sourceKey == HostFieldID.inviteCode)
        host.setMeetingInviteCode("4821")
        try #require(log.tickets.count > 1)
        people.finish(log.tickets[1], HostActionResult.completed)
        #expect(host.drafts.meetingCode.isEmpty)
        #expect(host.snapshot.inviteCodeSavedSerial == 1)
    }

    @Test func theSavedInviteCodeStaysKnownUntilTheCodeIsTurnedOff() throws {
        let (people, log) = makeHost()
        let host = people.host
        host.setMeetingInviteCode(" K7P2QX ")
        people.finish(try #require(log.tickets.first), HostActionResult.failed(.ackTimedOut))
        #expect(host.knownInviteCode.isEmpty)
        host.setMeetingInviteCode(" K7P2QX ")
        try #require(log.tickets.count == 2)
        people.finish(log.tickets[1], HostActionResult.completed)
        #expect(host.knownInviteCode == "K7P2QX")
        host.apply(HostControlsInputs.make(callSession: 1, meetingRequiresInviteCode: true))
        #expect(host.knownInviteCode == "K7P2QX")
        #expect(HostInviteCodePolicy.status(requiresCode: host.snapshot.access.requiresCode,
                                            knownCode: host.knownInviteCode) == .onKnown)
        host.apply(HostControlsInputs.make(callSession: 1, meetingRequiresInviteCode: false))
        #expect(host.knownInviteCode.isEmpty)
        #expect(HostInviteCodePolicy.status(requiresCode: false, knownCode: host.knownInviteCode) == .off)
    }

    @Test func clearingTheInviteCodeForgetsTheKnownCode() throws {
        let (people, log) = makeHost(host: HostControlsInputs.make(callSession: 1, meetingRequiresInviteCode: true))
        let host = people.host
        #expect(HostInviteCodePolicy.status(requiresCode: host.snapshot.access.requiresCode,
                                            knownCode: host.knownInviteCode) == .onUnknown)
        host.setMeetingInviteCode("ROOM42")
        people.finish(try #require(log.tickets.last), HostActionResult.completed)
        #expect(host.knownInviteCode == "ROOM42")
        #expect(host.dispatchClearMeetingInviteCode() == .dispatched)
        people.finish(try #require(log.tickets.last), HostActionResult.completed)
        #expect(host.knownInviteCode.isEmpty)
    }

    @Test func theSavedAttendeeCodeStaysKnownUntilTheWebinarCodeIsTurnedOff() throws {
        let (people, log) = makeHost(host: HostControlsInputs.make(callSession: 1, isWebinarEnabled: true))
        let host = people.host
        #expect(host.setAttendeeCode(" WATCH7 ") == .dispatched)
        people.finish(try #require(log.tickets.last), HostActionResult.completed)
        #expect(host.knownAttendeeCode == "WATCH7")
        #expect(host.knownInviteCode.isEmpty)
        host.apply(HostControlsInputs.make(callSession: 1, isWebinarEnabled: true, webinarRequiresCode: true))
        #expect(host.knownAttendeeCode == "WATCH7")
        host.apply(HostControlsInputs.make(callSession: 1, isWebinarEnabled: true, webinarRequiresCode: false))
        #expect(host.knownAttendeeCode.isEmpty)
    }

    @Test func aCodeIsShownAsCurrentOnlyWhileTheServerVersionMatches() throws {
        func inputs(meeting: String, webinar: String, locked: Bool = false) -> HostControlsInputs {
            HostControlsInputs.make(callSession: 1, meetingRequiresInviteCode: true, meetingInviteCodeVersion: meeting,
                                    isWebinarEnabled: true, isWebinarLocked: locked, webinarRequiresCode: true,
                                    webinarInviteCodeVersion: webinar)
        }
        let (people, log) = makeHost(host: inputs(meeting: "m0", webinar: "w0"))
        let host = people.host
        host.setMeetingInviteCode("ROOM42")
        host.apply(inputs(meeting: "m1", webinar: "w0"))
        people.finish(try #require(log.tickets.last), HostActionResult.completed)
        #expect(host.knownInviteCode == "ROOM42")
        host.setAttendeeCode("WATCH7")
        host.apply(inputs(meeting: "m1", webinar: "w1"))
        people.finish(try #require(log.tickets.last), HostActionResult.completed)
        #expect(host.knownAttendeeCode == "WATCH7")

        host.apply(inputs(meeting: "m1", webinar: "w1", locked: true))
        #expect(host.knownInviteCode == "ROOM42" && host.knownAttendeeCode == "WATCH7",
                "another host changing other settings leaves both codes current")
        host.apply(inputs(meeting: "m2", webinar: "w1", locked: true))
        #expect(host.knownInviteCode.isEmpty)
        #expect(HostInviteCodePolicy.status(requiresCode: host.snapshot.access.requiresCode,
                                            knownCode: host.knownInviteCode) == .onUnknown)
        #expect(host.knownAttendeeCode == "WATCH7")
        host.apply(inputs(meeting: "m2", webinar: "w2", locked: true))
        #expect(host.knownAttendeeCode.isEmpty)
    }

    @Test func generatedInviteCodesAvoidLookalikeCharacters() {
        #expect(HostInviteCodePolicy.code(indices: [0, 1, 2]) == "ABC")
        #expect(HostInviteCodePolicy.code(indices: [-1, HostInviteCodePolicy.alphabet.count]) == "9A")
        for _ in 0..<50 {
            let code = HostInviteCodePolicy.generate()
            #expect(code.count == HostInviteCodePolicy.generatedLength)
            #expect(!code.contains { "01OIL".contains($0) })
        }
        #expect(HostInviteCodePolicy.isUnchanged(" ROOM42 ", knownCode: "ROOM42"))
        #expect(!HostInviteCodePolicy.isUnchanged("ROOM42", knownCode: ""))
        #expect(!HostInviteCodePolicy.isUnchanged("ROOM43", knownCode: "ROOM42"))
    }

    @Test func theNoticeCarriesItsLevelAndClearsItsDraftOnSuccess() throws {
        let (people, log) = makeHost()
        let host = people.host
        host.drafts.noticeText = "We start the Q&A in five minutes."
        host.drafts.noticeLevel = HostNoticeLevel.warning
        #expect(host.sendNotice("   ", level: HostNoticeLevel.info) == .ignored)
        #expect(host.sendNotice(host.drafts.noticeText, level: host.drafts.noticeLevel) == .dispatched)
        #expect(log.commands.last?.kind == .sendNotice)
        #expect(log.commands.last?.targetId == HostNoticeLevel.warning)
        #expect(host.snapshot.noticePhase == HostFieldPhase.sending)
        people.finish(try #require(log.tickets.first), HostActionResult.completed)
        #expect(host.drafts.noticeText.isEmpty)
        #expect(host.snapshot.noticeSentSerial == 1)
        #expect(host.snapshot.noticePhase == HostFieldPhase.sent)
    }

    @Test func noticeAndAccessRulesMatchTheServerLimits() {
        #expect(!HostControlsPolicy.showsNoticeCounter(1799))
        #expect(HostControlsPolicy.showsNoticeCounter(1800))
        #expect(HostControlsPolicy.isNoticeTooLong(2001))
        #expect(!HostControlsPolicy.canSendNotice(String(repeating: "a", count: 2001), isPending: false, isBlocked: false))
        #expect(HostControlsPolicy.canSendNotice("Hi", isPending: false, isBlocked: false))
        #expect(!HostControlsPolicy.canSendNotice("Hi", isPending: true, isBlocked: false))
        #expect(HostControlsPolicy.normalizedLevel("loud") == HostNoticeLevel.info)
        #expect(HostControlsPolicy.normalizedAccessKey("  ana@example.org ") == "ana@example.org")
        #expect(HostControlsPolicy.normalizedAccessKey("bad\tkey") == nil)
        #expect(HostControlsPolicy.normalizedAccessKey(String(repeating: "k", count: 257)) == nil)
        #expect(HostControlsPolicy.showsInvalidAccessKey("bad\nkey"))
        #expect(!HostControlsPolicy.showsInvalidAccessKey("   "))
        #expect(HostControlsPolicy.isValidSlug("team-sync"))
        #expect(!HostControlsPolicy.isValidSlug("ab"))
        #expect(HostControlsPolicy.capacity("5000") == 5000)
        #expect(HostControlsPolicy.capacity("5001") == nil)
    }

    @Test func accessListsSortAtApplyTimeAndKeysShowTheirOwnPending() {
        let (people, log) = makeHost(host: HostControlsInputs.make(callSession: 1, allowedKeys: ["zoe@x.org", "ana@x.org"],
                                                                    lockedAllowedKeys: ["ana@x.org"], blockedKeys: ["spam@x.org"]))
        let host = people.host
        #expect(host.snapshot.access.allowed == ["ana@x.org", "zoe@x.org"])
        #expect(host.snapshot.access.allowedCount == 2)
        #expect(host.snapshot.access.blockedCount == 1)
        host.revoke("zoe@x.org")
        #expect(host.snapshot.pendingAccessKeys == ["zoe@x.org"])
        #expect(log.commands.last?.kind == .revokeKey)
        host.requestBlock("new@x.org")
        #expect(people.confirmation?.kind == .block)
        people.confirm(id: people.confirmation?.id ?? 0, block: false)
        #expect(log.commands.last?.kind == .blockKey)
        #expect(log.commands.last?.targetId == "new@x.org")
    }

    @Test func accessListsNamePeopleWithoutTheirKeys() {
        let title = { (key: String) in
            HostControlsPolicy.accessTitle(key, names: ["person_1": "Ana Lee"], account: "Signed-in person", guest: "Guest")
        }
        #expect(title("person_1") == "Ana Lee")
        #expect(title("person_2") == "Signed-in person")
        #expect(title("guest-71a2") == "Guest")
        #expect(title("u-priya") == "u-priya")
        let (people, _) = makeHost(host: HostControlsInputs.make(callSession: 1, allowedKeys: ["person_1"],
                                                                 accessNames: ["person_1": "Ana Lee"]))
        #expect(people.host.snapshot.access.names == ["person_1": "Ana Lee"])
    }

    @MainActor
    private final class LinkGate {
        var calls = 0

        var continuations: [CheckedContinuation<Void, Never>] = []
        var isReleased = false

        func release() {
            isReleased = true
            let parked = continuations
            continuations = []
            for continuation in parked {
                continuation.resume()
            }
        }
    }

    @Test func concurrentLinkRequestsShareOneGeneration() async throws {
        let (people, _) = makeHost()
        let host = people.host
        let gate = LinkGate()
        defer { gate.release() }
        host.linkProvider = { @MainActor in
            gate.calls += 1
            if !gate.isReleased {
                await withCheckedContinuation { continuation in gate.continuations.append(continuation) }
            }
            return "https://conclave.example/w/abc"
        }
        let first = Task { await host.ensureWebinarLink() }
        var spins = 0
        while gate.continuations.isEmpty && spins < 1000 {
            await Task.yield()
            spins += 1
        }

        try #require(!gate.continuations.isEmpty)
        #expect(host.snapshot.webinar.linkPhase == WebinarLinkPhase.generating)
        let second = Task { await host.ensureWebinarLink() }
        for _ in 0..<20 { await Task.yield() }
        gate.release()
        let a = await first.value
        let b = await second.value
        #expect(gate.calls == 1)
        #expect(a == "https://conclave.example/w/abc")
        #expect(b == "https://conclave.example/w/abc")

        host.apply(HostControlsInputs.make(callSession: 1, isWebinarEnabled: true, webinarLinkURL: "https://conclave.example/w/abc"))
        #expect(await host.ensureWebinarLink() == "https://conclave.example/w/abc")
        #expect(gate.calls == 1)
    }

    @Test func losingHostMakesHostControlsUnavailableAndResetClearsDrafts() {
        let (people, _) = makeHost()
        let host = people.host
        host.drafts.noticeText = "draft"
        people.apply(PeopleInputs.make(callSession: 1, attempt: 1, phase: MeetingPhaseKind.inCall.rawValue, localUserId: me,
                                       participants: [PeopleParticipantInput.make(userId: me, displayName: "Ishaan", isLocal: true)],
                                       isRosterLoaded: true, isAdmin: false, hostUserId: "u-lee", hostUserIds: ["u-lee"]))
        #expect(!host.snapshot.isAvailable)
        #expect(host.setPolicy(.lockMeeting, on: true) == .ignored)

        #expect(host.drafts.noticeText == "draft")
        people.reset()
        #expect(host.drafts.noticeText.isEmpty)
        #expect(host.snapshot == HostControlsSnapshot.empty.withRevision(host.snapshot.revision))
    }

}
#endif
