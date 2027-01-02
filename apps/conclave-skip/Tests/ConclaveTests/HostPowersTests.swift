#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct HostPowersTests {
    private let me = "me@example.com#mine"
    private let helper = "helper@example.com#theirs"

    private func makeHostCall() -> MeetingViewModel {
        let viewModel = isolatedViewModel()
        viewModel.state = MeetingState(userId: me, sessionId: "mine")
        viewModel.state.sfuUserId = "me@example.com"
        viewModel.state.roomId = "room-a"
        viewModel.state.connectionState = .joined
        viewModel.state.isAdmin = true
        viewModel.state.hostUserId = me
        viewModel.state.hostUserIds = [me]
        viewModel.state.participants[helper] = Participant(id: helper)
        return viewModel
    }

    @Test func theScreenShareSwitchAsksTheServerAndShowsItsAnswer() async {
        let viewModel = makeHostCall()
        let host = viewModel.people.host
        #expect(host.snapshot.policy(.allowScreenShare)?.isOn == true)

        #expect(host.setPolicy(.allowScreenShare, on: false) == .dispatched)
        for _ in 0..<200 where viewModel.state.isParticipantScreenShareAllowed { await Task.yield() }

        #expect(!viewModel.state.isParticipantScreenShareAllowed)
        #expect(host.snapshot.policy(.allowScreenShare)?.isOn == false)
        #expect(viewModel.state.isParticipantUnmuteAllowed && viewModel.state.isParticipantVideoAllowed)
    }

    @Test func takeHostAwayNamesThePersonAndNotWhoeverIsInCharge() async throws {
        let viewModel = makeHostCall()
        let people = viewModel.people
        func offers() -> Bool {
            people.rows.entry(for: helper).model.actions.contains { $0.action == .takeHostAway }
        }
        func hosts(inCharge: String) async {
            viewModel.socketManager.onAdminUsersChanged?(AdminUsersChangedNotification(roomId: "room-a", hostUserIds: [me, helper],
                                                                                       ownerUserIds: [inCharge]))
            for _ in 0..<50 { await Task.yield() }
        }
        #expect(!offers())
        await hosts(inCharge: helper)
        #expect(!offers())
        #expect(!people.rows.entry(for: helper).model.actions.contains { $0.action == .remove })

        await hosts(inCharge: me)
        #expect(offers())
        people.perform(.takeHostAway, rowId: helper, source: PeopleActionSource.rowMenu)
        people.confirm(id: try #require(people.confirmation).id, block: false)
        for _ in 0..<200 where viewModel.socketManager.demotedUserIds.isEmpty { await Task.yield() }
        #expect(viewModel.socketManager.demotedUserIds == [helper])
    }

    @Test func aHostWhoArrivesLaterReadsTheSwitchFromTheRoom() async throws {
        let viewModel = makeHostCall()
        let room = try JSONDecoder().decode(AdminRoomStateChangedNotification.self, from: Data("""
        {"roomId":"room-a","snapshot":{"id":"room-a","hostUserId":"\(me)","adminUserIds":["\(me)"],
         "policies":{"participantScreenShareAllowed":false}}}
        """.utf8))

        viewModel.socketManager.onAdminRoomStateChanged?(room)
        for _ in 0..<200 where viewModel.state.isParticipantScreenShareAllowed { await Task.yield() }

        #expect(viewModel.people.host.snapshot.policy(.allowScreenShare)?.isOn == false)
    }
}
#endif
