#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct VoiceAssistantNoticeTests {
    private static let first = "person_7f3c#agent-session-1"
    private static let second = "person_7f3c#agent-session-2"

    private func call(defaults: UserDefaults = IsolatedDefaults.make(), isAttendee: Bool = false) -> MeetingViewModel {
        let viewModel = isolatedViewModel(defaults: defaults)
        viewModel.state = MeetingState(userId: "person_me", sessionId: "s")
        viewModel.state.displayName = "Me"
        viewModel.state.roomId = "room-a"
        viewModel.state.connectionState = .joined
        viewModel.state.webinarRole = isAttendee ? "attendee" : nil
        return viewModel
    }

    private func roster(_ userIds: [String], in viewModel: MeetingViewModel) throws {
        let users = userIds.map { ["userId": $0, "displayName": $0.hasPrefix("person_me") ? "Me" : "Ann"] }
        let json: [String: Any] = ["roomId": "room-a", "users": users]
        viewModel.applyDisplayNameSnapshot(try JSONDecoder().decode(DisplayNameSnapshotNotification.self,
                                                                   from: JSONSerialization.data(withJSONObject: json)))
        viewModel.stage.applyNotices(viewModel.makeStageNoticeInputs())
    }

    private func acknowledge(_ viewModel: MeetingViewModel) throws {
        let notice = try #require(viewModel.stage.assistantNotice)
        viewModel.stage.performNoticeAction(noticeId: notice.id, actionId: NoticeAction.acknowledge)
    }

    @Test func everybodyIsToldOncePerAssistantSession() throws {
        let defaults = IsolatedDefaults.make()
        let viewModel = call(defaults: defaults)
        try roster(["person_me#s", "person_ann#a1"], in: viewModel)
        #expect(viewModel.stage.assistantNotice == nil)
        try roster(["person_me#s", "person_ann#a1", Self.first], in: viewModel)
        #expect(viewModel.stage.assistantNotice?.actions.map(\.id) == [NoticeAction.acknowledge, NoticeAction.leave])
        #expect(viewModel.stage.assistantNotice?.needsAnswer == true)
        try acknowledge(viewModel)
        #expect(viewModel.stage.assistantNotice == nil)
        try roster(["person_me#s", Self.first], in: viewModel)
        #expect(viewModel.stage.assistantNotice == nil)

        let restarted = call(defaults: defaults)
        try roster(["person_me#s", Self.first], in: restarted)
        #expect(restarted.stage.assistantNotice == nil, "the same session is not told twice")
        try roster(["person_me#s", Self.second], in: restarted)
        #expect(restarted.stage.assistantNotice != nil)
    }

    @Test func theNoticeGoesWhenTheAssistantLeaves() throws {
        let viewModel = call()
        try roster(["person_me#s", Self.first], in: viewModel)
        #expect(viewModel.stage.assistantNotice != nil)
        try roster(["person_me#s"], in: viewModel)
        #expect(viewModel.stage.assistantNotice == nil)
    }

    @Test func joiningAndLeavingEventsCountTooAndAttendeesAreNotTold() async throws {
        let viewModel = call()
        let joined = try JSONDecoder().decode(UserJoinedNotification.self, from: Data(#"{"userId":"\#(Self.first)","displayName":"Voice Agent","roomId":"room-a"}"#.utf8))
        viewModel.socketManager.onUserJoined?(joined)
        #expect(await settle { viewModel.state.voiceAssistantSeats == [Self.first] })
        #expect(viewModel.makeStageNoticeInputs().untoldAssistants == "agent-session-1")
        let left = try JSONDecoder().decode(UserLeftNotification.self, from: Data(#"{"userId":"\#(Self.first)","roomId":"room-a"}"#.utf8))
        viewModel.socketManager.onUserLeft?(left)
        #expect(await settle { viewModel.state.voiceAssistantSeats.isEmpty })

        let attendee = call(isAttendee: true)
        try roster(["person_me#s", Self.first], in: attendee)
        #expect(attendee.stage.assistantNotice == nil)
    }

    @Test func somebodyWhoCopiesTheSessionAndLeavesDoesNotTakeTheNoticeAway() async throws {
        let viewModel = call()
        let copy = "person_eve#agent-session-1"
        try roster(["person_me#s", Self.first, copy], in: viewModel)
        #expect(viewModel.makeStageNoticeInputs().untoldAssistants == "agent-session-1")
        for (leaves, staying) in [(copy, [Self.first]), (Self.first, [])] {
            let left = try JSONDecoder().decode(UserLeftNotification.self, from: Data(#"{"userId":"\#(leaves)","roomId":"room-a"}"#.utf8))
            viewModel.socketManager.onUserLeft?(left)
            #expect(await settle { viewModel.state.voiceAssistantSeats == staying })
            viewModel.stage.applyNotices(viewModel.makeStageNoticeInputs())
            #expect((viewModel.stage.assistantNotice != nil) == !staying.isEmpty)
        }
    }

    @Test func itStandsNextToTheLiveNotesNotice() throws {
        let center = MeetingNoticeCenter()
        _ = center.applyState(StageNoticeInputs.make(liveNotesProviders: "Sarvam", untoldAssistants: "agent-session-1"), nowMillis: 0)
        let assistant = try #require(center.assistantNotice)
        #expect(center.aiNotice?.kind == NoticeKind.liveNotesStarted)
        center.dismiss(id: assistant.id, nowMillis: 1)
        #expect(center.assistantNotice == nil && center.aiNotice != nil)
    }

    @Test func aSeatThatSaysItIsAnAssistantHidesNobody() throws {
        let viewModel = call()
        try roster(["person_me", Self.first], in: viewModel)
        #expect(viewModel.state.sortedParticipants.map(\.id) == [Self.first])
        #expect(viewModel.state.displayName(for: Self.first) == "Ann")
        let person = PeopleParticipantInput.make(userId: Self.first, displayName: "Ann")
        let actions = PeopleActionPolicy.actions(person, role: .participant, context: .make(viewerRole: .host), pendingAction: "")
        #expect(actions.contains { $0.action == .remove && $0.isEnabled } && actions.contains { $0.action == .muteForMe })
    }

    @Test func aSeatIsFoundByItsSessionAndNotByItsNameOrAddress() {
        #expect(VoiceAssistantSeat.session(Self.first) == "agent-session-1")
        for person in ["person_7f3c", "person_7f3c#a1", "agent-session-1", "voice-agent-123@agent.conclave#s", "person_7f3c#my-agent-session-1"] {
            #expect(!VoiceAssistantSeat.isSeat(person), "\(person)")
        }
        #expect(StageParticipantInput.make(userId: Self.first).isVoiceAgent)
    }
}
#endif
