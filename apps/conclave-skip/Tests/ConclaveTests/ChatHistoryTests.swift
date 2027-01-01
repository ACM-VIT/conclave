#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct ChatHistoryTests {
    private static let omar = "person_omar#phone"
    private static let tara = "person_tara#web"

    private static func call() -> MeetingViewModel {
        let viewModel = isolatedViewModel()
        viewModel.state = MeetingState(userId: omar, sessionId: "phone")
        viewModel.state.sfuUserId = "person_omar"
        viewModel.state.displayName = "Omar"
        viewModel.state.roomId = "room-a"
        viewModel.state.connectionState = ConnectionState.joined
        viewModel.state.displayNames = [omar: "Omar", tara: "Tara"]
        return viewModel
    }

    private static func said(_ text: String, by userId: String = tara, name: String = "Tara", at second: Double,
                             to reader: String? = nil) -> ChatMessage {
        ChatMessage(id: text, userId: userId, displayName: name, content: text, timestamp: Date(timeIntervalSince1970: second),
                    isDirect: reader != nil, dmTargetUserId: reader, roomId: "room-a")
    }

    private static func catchUp(_ viewModel: MeetingViewModel, _ lines: [(id: String, user: String, name: String, text: String)]) throws {
        let messages = lines.enumerated().map { index, line in
            #"{"id":"\#(line.id)","userId":"\#(line.user)","displayName":"\#(line.name)","content":"\#(line.text)","timestamp":\#((index + 1) * 10_000)}"#
        }
        let json = #"{"roomId":"room-a","messages":[\#(messages.joined(separator: ","))]}"#
        viewModel.applyChatHistorySnapshot(try JSONDecoder().decode(ChatHistorySnapshotNotification.self, from: Data(json.utf8)))
    }

    @Test func whatWasWrittenDuringADropFillsTheGapWithoutABadge() throws {
        let viewModel = Self.call()
        viewModel.state.chatMessages = [
            Self.said("before", at: 10), Self.said("only for you", at: 15, to: Self.omar), Self.said("after", at: 30),
        ]
        try Self.catchUp(viewModel, [("before", Self.tara, "Tara", "before"), ("gate", Self.tara, "Tara", "meet at gate 5"),
                                     ("after", Self.tara, "Tara", "after")])
        #expect(viewModel.state.chatMessages.map(\.content) == ["before", "only for you", "meet at gate 5", "after"])
        #expect(viewModel.state.unreadChatCount == 0)
        #expect(viewModel.state.chatOverlayMessages.isEmpty)
    }

    @Test func aMessageTheServerHasIsNotShownAgainAsNotSent() throws {
        let viewModel = Self.call()
        var unconfirmed = Self.said("I am at the station", by: Self.omar, name: "Omar", at: 12)
        unconfirmed.clientId = unconfirmed.id
        unconfirmed.sendStatus = ChatSendStatus(delivery: .failed, failure: "timeout", serverText: "", isRetryable: true)
        viewModel.state.chatMessages = [unconfirmed]
        try Self.catchUp(viewModel, [("m1", Self.omar, "Omar", "I am at the station")])
        #expect(viewModel.state.chatMessages.map(\.id) == ["m1"])
        #expect(viewModel.state.chatMessages.first?.delivery == ChatMessageDelivery.delivered)
    }

    @Test func someoneWhoLeftKeepsTheirNameOnWhatTheyWrote() throws {
        let viewModel = Self.call()
        try Self.catchUp(viewModel, [("m1", "person_mateo#web", "Mateo", "I will send the budget tonight")])
        let message = try #require(viewModel.state.chatMessages.first)
        #expect(viewModel.makeChatMessageInput(message).senderName == "Mateo")
    }
}
#endif
