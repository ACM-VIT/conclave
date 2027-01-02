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

    private static func kept(_ id: String, by userId: String = tara, name: String = "Tara", _ text: String,
                             sendId: String = "", reaction: String = "") -> String {
        let reactions = reaction.isEmpty ? "[]" : #"[{"emoji":"\#(reaction)","userIds":["person_ben"]}]"#
        let sent = sendId.isEmpty ? "" : #""sendId":"\#(sendId)","#
        return #"{"id":"\#(id)",\#(sent)"userId":"\#(userId)","displayName":"\#(name)","content":"\#(text)","reactions":\#(reactions)"#
    }

    private static func catchUp(_ viewModel: MeetingViewModel, _ lines: [String]) throws {
        let messages = lines.enumerated().map { index, line in line + #","timestamp":\#((index + 1) * 10_000)}"# }
        let json = #"{"roomId":"room-a","messages":[\#(messages.joined(separator: ","))]}"#
        viewModel.applyChatHistorySnapshot(try JSONDecoder().decode(ChatHistorySnapshotNotification.self, from: Data(json.utf8)))
    }

    private static func sendAndLoseTheReceipt(_ text: String, in viewModel: MeetingViewModel) async throws -> String {
        viewModel.socketManager.testSendChatError = URLError(.timedOut)
        viewModel.performChatCommand(ChatCommandRequest.make(.send, text: text, emoji: ChatRouteKind.publicText.rawValue))
        try #require(await settle { viewModel.state.chatMessages.last?.delivery == ChatMessageDelivery.failed })
        return try #require(viewModel.socketManager.testLastSendId)
    }

    @Test func whatWasWrittenDuringADropFillsTheGapWithoutABadge() throws {
        let viewModel = Self.call()
        viewModel.state.chatMessages = [
            Self.said("before", at: 10), Self.said("only for you", at: 15, to: Self.omar), Self.said("after", at: 30),
        ]
        try Self.catchUp(viewModel, [Self.kept("before", "before"), Self.kept("gate", "meet at gate 5"), Self.kept("after", "after")])
        #expect(viewModel.state.chatMessages.map(\.content) == ["before", "only for you", "meet at gate 5", "after"])
        #expect(viewModel.state.unreadChatCount == 0)
        #expect(viewModel.state.chatOverlayMessages.isEmpty)
    }

    @Test func aMessageTheServerHasIsNotShownAgainAsNotSent() async throws {
        let viewModel = Self.call()
        _ = try await Self.sendAndLoseTheReceipt("ok", in: viewModel)
        let arrived = try await Self.sendAndLoseTheReceipt("ok", in: viewModel)
        try Self.catchUp(viewModel, [Self.kept("m2", by: Self.omar, name: "Omar", "ok", sendId: arrived)])
        #expect(viewModel.state.chatMessages.map(\.content) == ["ok", "ok"])
        #expect(viewModel.state.chatMessages.first { $0.clientId == arrived }?.id == "m2")
        #expect(viewModel.state.chatMessages.filter { $0.delivery == ChatMessageDelivery.failed }.count == 1)
    }

    @Test func aClearedChatStaysClearedWhenAMessageWasStillOnItsWay() async throws {
        let viewModel = Self.call()
        let sendId = try await Self.sendAndLoseTheReceipt("I am at the station", in: viewModel)
        viewModel.performChatCommand(ChatCommandRequest.make(.send, text: "/clear", emoji: ChatRouteKind.command.rawValue))
        try #require(await settle { viewModel.state.chatMessages.isEmpty })
        try Self.catchUp(viewModel, [Self.kept("m1", by: Self.omar, name: "Omar", "I am at the station", sendId: sendId),
                                     Self.kept("m2", "see you soon")])
        #expect(viewModel.state.chatMessages.map(\.content) == ["see you soon"])
    }

    @Test func whatChangedWhileYouWereAwayIsBroughtUpToDate() throws {
        let viewModel = Self.call()
        let assistant = ConclaveAssistantChatIdentity.userId
        var hello = Self.said("hello", at: 10)
        hello.reactions = [ChatMessageReaction(emoji: "👍", userIds: [Self.tara])]
        var halfWritten = Self.said("answer", by: assistant, name: "Conclave", at: 20)
        halfWritten.content = "The launch is"
        viewModel.conclaveAssistant.applyRelay(answerId: "answer", reasoning: "", reasoningDone: false, tasks: [], done: false,
                                               errored: false)
        viewModel.state.chatMessages = [hello, halfWritten]
        try Self.catchUp(viewModel, [Self.kept("hello", "hello", reaction: "🎉"),
                                     Self.kept("answer", by: assistant, name: "Conclave", "The launch is on Friday.")])
        #expect(viewModel.state.chatMessages.map(\.content) == ["hello", "The launch is on Friday."])
        #expect(viewModel.state.chatMessages.first?.reactions == [ChatMessageReaction(emoji: "🎉", userIds: ["person_ben"])])
        #expect(viewModel.conclaveAssistant.input(forMessageId: "answer")?.isDone == true)
    }

    @Test func someoneWhoLeftKeepsTheirNameOnWhatTheyWrote() throws {
        let viewModel = Self.call()
        try Self.catchUp(viewModel, [Self.kept("m1", by: "person_mateo#web", name: "Mateo", "I will send the budget tonight")])
        let message = try #require(viewModel.state.chatMessages.first)
        #expect(viewModel.makeChatMessageInput(message).senderName == "Mateo")
    }
}
#endif
