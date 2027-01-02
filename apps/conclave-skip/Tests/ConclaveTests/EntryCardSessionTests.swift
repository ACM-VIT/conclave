#if os(macOS) && !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
@Suite(.serialized)
struct EntryCardSessionTests {
    private enum Answer {
        case status(String)
        case refusal(String)
    }

    @MainActor
    private final class Rig {
        let call = RejoinHarness()
        let links = LinkRig()
        var answers: [Answer]
        var asks = 0
        var viewModel: MeetingViewModel { call.viewModel }
        var card: EntryCard? { viewModel.premeeting.lobbyStatus?.card }

        @MainActor init(_ answers: [Answer]) {
            self.answers = answers
            call.calls.releaseAll()
            call.media.isConfigured = false
            links.answers["usual"] = .success(())
            let links = links
            viewModel.askToJoin = { _ in SfuJoinInfo(token: "token", sfuUrl: "https://usual.test", iceServers: nil) }
            viewModel.makeOpening = { _ in links.opening() }
            viewModel.socketManager.testJoinRoom = { [weak self] _, _ in
                guard let self, !self.answers.isEmpty else { throw SfuConnectionError(message: "No answer", isRefusal: false) }
                self.asks += 1
                switch self.answers.removeFirst() {
                case .refusal(let message):
                    throw SfuConnectionError(message: message, isRefusal: false)
                case .status(let status):
                    return JoinRoomResponse(rtpCapabilities: RtpCapabilities(codecs: nil, headerExtensions: nil),
                                            existingProducers: [], status: status, roomId: "room-a")
                }
            }
            viewModel.premeeting.handleIncomingURL("https://conclave.acmvit.in/room-a")
            viewModel.premeeting.setGuestName("Ana")
        }

        @MainActor func join() {
            viewModel.joinRoom(roomId: "room-a", displayName: "Ana", clientId: "test-client")
        }

        @MainActor func reaches(_ state: ConnectionState) async -> Bool {
            await settle { self.viewModel.state.connectionState == state }
        }

        @MainActor func choose(mic: Bool, camera: Bool) {
            viewModel.setEntryMediaIntent(mic: mic, camera: camera)
        }

        @MainActor func holdTheCleanup() {
            call.calls.holdEvery("cleanup(notifyLocalState: false)")
        }

        @MainActor func isCleaningUp() async -> Bool {
            await settle { self.call.calls.isHolding("cleanup(notifyLocalState: false)") }
        }

        @MainActor var media: [Bool] { [!viewModel.state.isMuted, !viewModel.state.isCameraOff] }
    }

    @Test func aPersonLetInGoesFromTheCardStraightIntoTheCall() async {
        let rig = Rig([.status("waiting"), .status("joined")])
        rig.join()
        #expect(await rig.reaches(.waiting))
        rig.viewModel.socketManager.onWaitingRoomStatus?(WaitingRoomStatusNotification(
            message: "", roomId: "room-a", hostPresent: true, hostName: "Samuel"))
        #expect(await settle { rig.card?.detailText == "Samuel" })
        let page = rig.viewModel.premeeting.path
        let asking = rig.card
        rig.viewModel.socketManager.onJoinApproved?(JoinDecisionNotification(roomId: "room-a"))
        var cards: [EntryCard?] = []
        #expect(await settle {
            if rig.viewModel.premeeting.root.root == .premeeting { cards.append(rig.card) }
            return rig.viewModel.state.connectionState == .joined
        })
        #expect(cards.allSatisfy { $0 == asking }, "no other words on the way in")
        #expect(rig.viewModel.premeeting.root == PremeetingRootDecision.call)
        #expect(!page.isEmpty && rig.asks == 2)
        await rig.call.finish()
    }

    @Test func lettingInAfterCancelDoesNothing() async {
        let rig = Rig([.status("waiting"), .status("joined")])
        rig.join()
        #expect(await rig.reaches(.waiting))
        rig.holdTheCleanup()
        rig.viewModel.premeeting.cancelJoin()
        #expect(await rig.isCleaningUp())
        rig.viewModel.socketManager.onJoinApproved?(JoinDecisionNotification(roomId: "room-a"))
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.asks == 1)
        rig.call.calls.releaseAll()
        #expect(await rig.reaches(.disconnected))
        rig.viewModel.socketManager.onJoinApproved?(JoinDecisionNotification(roomId: "room-a"))
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.asks == 1)
        #expect(rig.viewModel.state.connectionState == .disconnected)
        #expect(rig.viewModel.premeeting.root == PremeetingRootDecision.home)
        #expect(rig.card?.title == .readyToJoin && rig.card?.button == .join)
        await rig.call.finish()
    }

    @Test func aRefusalAfterCancelIsNotShown() async {
        let rig = Rig([.status("waiting")])
        rig.join()
        #expect(await rig.reaches(.waiting))
        rig.holdTheCleanup()
        rig.viewModel.premeeting.cancelJoin()
        #expect(await rig.isCleaningUp())
        rig.viewModel.socketManager.onJoinRejected?(JoinDecisionNotification(roomId: "room-a", hostName: "Samuel"))
        for _ in 0..<50 { await Task.yield() }
        #expect(rig.viewModel.state.terminalOutcome?.kind == .left)
        rig.call.calls.releaseAll()
        #expect(await rig.reaches(.disconnected))
        #expect(rig.card?.title == .readyToJoin)
        await rig.call.finish()
    }

    @Test func aRefusalStaysOnTheCardWithTheHostsNameAndAskingAgainWorks() async {
        let rig = Rig([.status("waiting"), .refusal("You can ask again in a few minutes.")])
        rig.join()
        #expect(await rig.reaches(.waiting))
        let page = rig.viewModel.premeeting.path
        rig.viewModel.socketManager.onJoinRejected?(JoinDecisionNotification(roomId: "room-a", hostName: "Samuel"))
        #expect(await settle { rig.card?.title == .notLetIn })
        #expect(rig.card?.detail == .hostDeclined && rig.card?.detailText == "Samuel")
        #expect(await settle { rig.viewModel.lastJoinContext == nil })
        #expect(rig.card?.detailText == "Samuel", "the name outlives the cleanup")
        #expect(rig.viewModel.premeeting.path == page)
        rig.join()
        #expect(await settle { rig.card?.detail == .askAgainLater })
        #expect(rig.card?.button == .askAgain)
        await rig.call.finish()
    }

    @Test func theMicAndCameraChosenWhileJoiningSurviveEveryWayBackToTheCard() async {
        let cancelled = Rig([.status("waiting")])
        cancelled.join()
        cancelled.choose(mic: true, camera: true)
        #expect(cancelled.viewModel.state.pendingEntryMediaIntent != nil, "chosen while the join was on its way")
        cancelled.viewModel.leaveRoom()
        #expect(await cancelled.reaches(.disconnected))
        #expect(cancelled.media == [true, true])
        await cancelled.call.finish()

        let denied = Rig([.status("waiting")])
        denied.join()
        #expect(await denied.reaches(.waiting))
        denied.choose(mic: true, camera: true)
        denied.viewModel.socketManager.onJoinRejected?(JoinDecisionNotification(roomId: "room-a"))
        #expect(await settle { denied.viewModel.lastJoinContext == nil })
        #expect(denied.media == [true, true])
        await denied.call.finish()

        let failed = Rig([.refusal("Timed out waiting for the SFU")])
        failed.choose(mic: false, camera: true)
        failed.join()
        #expect(await failed.reaches(.error))
        #expect(await settle { failed.viewModel.lastJoinContext == nil })
        #expect(failed.media == [false, true])
        await failed.call.finish()
    }

    @Test func everyEndingTheServerSendsToSomeoneWhoWaitsKeepsTheirMicAndCamera() async {
        let endings: [(String, EntryCardTitle, (SocketIOManager) -> Void)] = [
            ("ended", .couldNotJoin, { $0.onRoomEnded?(RoomEndedNotification(roomId: "room-a", message: nil, endedBy: "host")) }),
            ("closed", .couldNotJoin, { $0.onRoomClosed?(RoomClosedNotification(roomId: "room-a", reason: nil)) }),
            ("kicked", .notLetIn, { $0.onKicked?(KickedNotification(reason: nil, roomId: "room-a")) }),
            ("dropped", .couldNotJoin, { $0.onDisconnected?("io server disconnect") }),
        ]
        for (name, title, end) in endings {
            let rig = Rig([.status("waiting")])
            rig.join()
            #expect(await rig.reaches(.waiting), "\(name)")
            rig.choose(mic: true, camera: true)
            end(rig.viewModel.socketManager)
            #expect(await settle { rig.viewModel.lastJoinContext == nil }, "\(name)")
            #expect(rig.media == [true, true], "\(name)")
            #expect(rig.card?.title == title, "\(name)")
            await rig.call.finish()
        }
    }

    @Test func someoneSentToAnotherRoomWhileWaitingArrivesWithTheMicAndCameraTheyChose() async {
        let rig = Rig([.status("waiting"), .status("waiting")])
        rig.join()
        rig.choose(mic: true, camera: true)
        #expect(await rig.reaches(.waiting))
        #expect(rig.viewModel.state.pendingEntryMediaIntent != nil, "chosen while the join was on its way")
        rig.viewModel.socketManager.onRedirect?(RedirectNotification(roomId: "room-a", userId: nil, newRoomId: "room-b"))
        #expect(await settle { rig.asks == 2 && rig.viewModel.state.connectionState == .waiting })
        #expect(rig.viewModel.lastJoinContext?.roomId == "room-b")
        #expect(rig.media == [true, true])
        await rig.call.finish()
    }

    @Test func aCallThatEndsTurnsTheMicAndCameraOff() async {
        let endings: [(HomeCardKind, (MeetingViewModel) -> Void)] = [
            (.left, { $0.leaveRoom() }),
            (.endedByHost, { $0.socketManager.onRoomEnded?(RoomEndedNotification(roomId: "room-a", message: nil, endedBy: "host")) }),
        ]
        for (kind, end) in endings {
            let rig = Rig([.status("joined")])
            rig.choose(mic: true, camera: false)
            rig.join()
            #expect(await rig.reaches(.joined), "\(kind)")
            end(rig.viewModel)
            #expect(await rig.reaches(.disconnected), "\(kind)")
            #expect(await settle { rig.viewModel.lastJoinContext == nil }, "\(kind)")
            #expect(rig.media == [false, false], "\(kind)")
            #expect(rig.viewModel.premeeting.home.card?.kind == kind)
            await rig.call.finish()
        }
    }

    @Test func aSeatTakenByAnotherDeviceSaysTheCallMovedAndDoesNotComeBackByItself() async {
        let rig = Rig([.status("joined")])
        rig.join()
        #expect(await rig.reaches(.joined))
        rig.viewModel.socketManager.onSeatMoved?(SeatMovedNotification(roomId: "room-b"))
        rig.viewModel.socketManager.onSeatMoved?(SeatMovedNotification(roomId: "room-a"))
        rig.viewModel.socketManager.onDisconnected?("io server disconnect")
        #expect(await rig.reaches(.disconnected))
        #expect(await settle { rig.viewModel.lastJoinContext == nil })
        #expect(rig.viewModel.state.terminalOutcome?.kind == .moved)
        #expect(rig.viewModel.premeeting.home.card?.kind == .moved)
        #expect(rig.viewModel.state.errorMessage == nil && !rig.viewModel.recovery.isActive && rig.asks == 1)
        #expect(rig.viewModel.rejoinContext == nil, "Rejoin leads to the join card, as on the website")
        await rig.call.finish()
    }

    @Test func aChoiceMadeOnTheWayIntoTheQueueIsTheOneTheCallStartsWith() async {
        let rig = Rig([.status("waiting"), .status("joined")])
        rig.join()
        rig.choose(mic: true, camera: false)
        #expect(await rig.reaches(.waiting))
        rig.viewModel.socketManager.onJoinApproved?(JoinDecisionNotification(roomId: "room-a"))
        #expect(await rig.reaches(.joined))
        #expect(rig.media == [true, false])
        await rig.call.finish()
    }

    @Test func aCallThatCannotBeRejoinedSaysTheConnectionWasLost() async {
        let rig = Rig([.status("joined"), .refusal("No room found.")])
        rig.join()
        #expect(await rig.reaches(.joined))
        rig.viewModel.recoverLostLine()
        #expect(await rig.reaches(.disconnected))
        #expect(await settle { rig.viewModel.lastJoinContext == nil })
        #expect(rig.viewModel.premeeting.root == PremeetingRootDecision.home)
        #expect(rig.viewModel.premeeting.home.card?.kind == .lostConnection)
        #expect(rig.viewModel.rejoinContext?.roomId == "room-a")
        await rig.call.finish()
    }
}

struct WaitingForWireTests {
    private func status(_ json: String) throws -> WaitingFor {
        try JSONDecoder().decode(WaitingRoomStatusNotification.self, from: Data(json.utf8)).waitingFor
    }

    @Test func theHostsNameComesFromTheServerAndAnAddressNeverShows() throws {
        #expect(try status(#"{"message":"","roomId":"room-a","hostPresent":true,"hostName":" Samuel "}"#)
                == WaitingFor(hostPresent: true, hostName: "Samuel"))
        #expect(try status(#"{"message":"","roomId":"room-a","hostPresent":true,"hostName":"samuel@example.com"}"#)
                == WaitingFor(hostPresent: true, hostName: ""))
        #expect(try status(#"{"message":"","roomId":"room-a","hostPresent":false}"#) == WaitingFor(hostPresent: false, hostName: ""))
        #expect(try status(#"{"message":"","roomId":"room-a"}"#) == WaitingFor.notToldYet)
        let declined = try JSONDecoder().decode(JoinDecisionNotification.self,
                                                from: Data(#"{"roomId":"room-a","hostName":"samuel@example.com"}"#.utf8))
        #expect(declined.decidedBy.hostName == "")
    }
}
#endif
