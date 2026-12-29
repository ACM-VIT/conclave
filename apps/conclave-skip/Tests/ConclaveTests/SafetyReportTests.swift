#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct SafetyReportTests {
    private let me = "u-ishaan"
    private let priya = "u-priya"

    private final class Mail {
        var requests: [ReportSubmitRequest] = []
        var answer = ReportSubmitResponse.sent
        var isHeld = false
        private var waiting: [CheckedContinuation<Void, Never>] = []

        func submit(_ request: ReportSubmitRequest) async -> ReportSubmitResponse {
            requests.append(request)
            if isHeld { await withCheckedContinuation { waiting.append($0) } }
            return answer
        }

        func release() {
            isHeld = false
            for continuation in waiting { continuation.resume() }
            waiting = []
        }
    }

    private func report(_ mail: Mail) -> ReportPresenter {
        let presenter = ReportPresenter()
        presenter.submit = { await mail.submit($0) }
        return presenter
    }

    private func json(_ request: ReportSubmitRequest) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try #require(String(data: encoder.encode(request), encoding: .utf8))
    }

    private func people(local: String = "u-ishaan") -> PeoplePresenter {
        let shell = MeetingShellPresenter(defaults: IsolatedDefaults.make())
        let people = PeoplePresenter(shell: shell, stage: StagePresenter(shell: shell))
        people.apply(PeopleInputs.make(
            callSession: 1, attempt: 1, phase: MeetingPhaseKind.inCall.rawValue, localUserId: local,
            participants: [
                PeopleParticipantInput.make(userId: me, displayName: "Ishaan", isLocal: local == me),
                PeopleParticipantInput.make(userId: priya, displayName: "Priya N.", isLocal: local == priya, joinSerial: 1),
            ],
            isRosterLoaded: true, isAdmin: local == me, hostUserId: me, hostUserIds: [me]))
        return people
    }

    @Test func theRequestNamesOnlyTheTarget() throws {
        let person = ReportTarget.participant(userId: priya, name: "Priya N.")
        #expect(try json(ReportPolicy.request(target: person, reason: .harassment, details: "  ")) ==
            #"{"reason":"harassment","target":{"kind":"participant","userId":"u-priya"}}"#)
        let message = ReportTarget.message(messageId: "s-1", senderId: priya, senderName: "Priya N.")
        #expect(try json(ReportPolicy.request(target: message, reason: .other, details: "\n rude \n")) ==
            #"{"details":"rude","reason":"other","target":{"kind":"message","messageId":"s-1"}}"#)
        #expect(ReportReason.allCases.map(\.rawValue) == ["harassment", "hate", "sexual", "violence", "spam", "other"])
        #expect(ReportSubmitRequest.event == "report:submit")
    }

    @Test func detailsStopAtTheServerLimitWithoutSplittingACharacter() {
        let report = report(Mail())
        report.present(ReportTarget.participant(userId: priya, name: "Priya N."), host: .people)
        report.setDetails(String(repeating: "a", count: 1_200))
        #expect(report.details.utf16.count == 1_000)
        report.setDetails(String(repeating: "a", count: 999) + "😀b")
        #expect(report.details == String(repeating: "a", count: 999))
        report.setDetails(String(repeating: "a", count: 998) + "😀b")
        #expect(report.details.utf16.count == 1_000 && report.details.hasSuffix("😀"))
    }

    @Test func aReportNeedsAReasonAndOffersToHideThePersonOnceSent() async {
        let mail = Mail()
        let report = report(mail)
        var hidden: [String] = []
        report.isSenderHidden = { hidden.contains($0) }
        report.hideSender = { hidden.append($0) }
        #expect(report.present(ReportTarget.participant(userId: priya, name: "Priya N."), host: .people))
        #expect(report.isPresented(on: .people) && !report.isPresented(on: .chat))
        report.send()
        #expect(!report.canSend && mail.requests.isEmpty && report.phase == .editing)
        report.choose(.spam)
        report.setDetails("links")
        report.send()
        #expect(report.phase == .sending && !report.canDismiss)
        #expect(await settle { report.phase == .sent })
        #expect(mail.requests == [ReportSubmitRequest(target: ReportSubmitTarget(kind: "participant", userId: priya, messageId: nil),
                                                      reason: "spam", details: "links")])
        #expect(report.offersHide)
        report.hideTargetMessages()
        #expect(hidden == [priya] && report.target == nil && report.phase == .idle)

        report.present(ReportTarget.participant(userId: priya, name: "Priya N."), host: .people)
        report.choose(.hate)
        report.send()
        #expect(await settle { report.phase == .sent })
        #expect(!report.offersHide, "someone already hidden is not offered again")
    }

    @Test func aFailedReportKeepsTheFormSoItCanBeSentAgain() async {
        let mail = Mail()
        mail.answer = .failed
        let report = report(mail)
        report.present(ReportTarget.message(messageId: "s-1", senderId: priya, senderName: "Priya N."), host: .chat)
        report.choose(.violence)
        report.setDetails("threat")
        report.send()
        #expect(await settle { report.phase == .failed })
        #expect(report.reason == .violence && report.details == "threat" && report.canSend && report.canDismiss && !report.offersHide)
        #expect(report.waitMinutes == 0)
        mail.answer = ReportSubmitResponse(retryAfterMs: 90_001)
        report.send()
        #expect(await settle { report.phase == .failed && report.waitMinutes == 2 }, "the server said when to try again")
        mail.answer = .failed
        report.send()
        #expect(await settle { report.phase == .failed && report.waitMinutes == 0 })
        mail.answer = .sent
        report.send()
        #expect(await settle { report.phase == .sent })
        #expect(mail.requests.count == 4 && Set(mail.requests.map(\.details)) == ["threat"])
        #expect(ReportContact.email == "conclave@acmvit.in" && ReportContact.mailURL == "mailto:conclave@acmvit.in")
    }

    @Test func aReportWithNoConnectionToSendItOnFails() async {
        let report = ReportPresenter()
        report.present(ReportTarget.participant(userId: priya, name: "Priya N."), host: .people)
        report.choose(.other)
        report.send()
        #expect(await settle { report.phase == .failed })
    }

    @Test func theSheetHoldsWhileSendingAndALateAnswerCannotTouchTheNextReport() async {
        let mail = Mail()
        mail.isHeld = true
        let report = report(mail)
        report.present(ReportTarget.participant(userId: priya, name: "Priya N."), host: .people)
        report.choose(.hate)
        report.send()
        report.dismiss()
        report.hostDidClose(.people)
        #expect(!report.present(ReportTarget.participant(userId: "u-avery", name: "Avery"), host: .stage))
        #expect(report.phase == .sending && report.target?.userId == priya)
        #expect(await settle { mail.requests.count == 1 })

        report.reset()
        #expect(report.present(ReportTarget.participant(userId: "u-avery", name: "Avery"), host: .stage))
        mail.release()
        #expect(await !settle(floor: .milliseconds(100), turns: 200) { report.phase != .editing || report.target?.userId != "u-avery" })
    }

    @Test func everyoneCanReportAnotherPersonFromTheListAndTheTile() {
        for local in [me, priya] {
            let other = local == me ? priya : me
            let people = people(local: local)
            let actions = people.rows.entry(for: other).model.actions.map(\.action)
            #expect(actions.firstIndex(of: .report) == actions.firstIndex(of: .hideMessages).map { $0 + 1 })
            #expect(!people.rows.entry(for: local).model.actions.contains { $0.action == .report })

            #expect(people.perform(.report, rowId: other, source: PeopleActionSource.rowMenu) == .dispatched)
            #expect(people.report.isPresented(on: .people) && people.report.target?.id == other)
            #expect(people.report.target?.kind == .participant)
            people.report.dismiss()
            #expect(people.perform(.report, rowId: other, source: PeopleActionSource.tileMenu) == .dispatched)
            #expect(people.report.isPresented(on: .stage) && !people.report.isPresented(on: .people))
        }
    }

    @Test func reportingStaysOpenToAPersonWhoIsReconnecting() {
        let people = people()
        people.apply(PeopleInputs.make(
            callSession: 1, attempt: 1, phase: MeetingPhaseKind.recovering.rawValue, localUserId: me,
            participants: [PeopleParticipantInput.make(userId: me, displayName: "Ishaan", isLocal: true),
                           PeopleParticipantInput.make(userId: priya, displayName: "Priya N.", joinSerial: 1)],
            isRosterLoaded: true, isAdmin: true, hostUserId: me, hostUserIds: [me]))
        #expect(people.rows.entry(for: priya).model.actions.first { $0.action == .report }?.isEnabled == true)
    }

    @Test func aMessageReportCarriesTheMessageAndItsSender() {
        let chat = ChatPoliciesTests.presenter(ChatPoliciesTests.inputs([
            ChatPoliciesTests.peer("s-1", "hello", at: 0),
            ChatPoliciesTests.peer("s-2", "secret", at: 1_000, isDirect: true),
            ChatPoliciesTests.own("s-3", clientId: "c-3", "mine", at: 2_000),
        ]))
        chat.reportMessage(rowId: "s-3")
        #expect(chat.report.target == nil)
        chat.reportMessage(rowId: "s-1")
        #expect(chat.report.target == ReportTarget.message(messageId: "s-1", senderId: ChatPoliciesTests.avery, senderName: "Avery Lee"))
        #expect(chat.report.isPresented(on: .chat))
        chat.report.dismiss()
        chat.reportMessage(rowId: "s-2")
        #expect(chat.report.target?.id == "s-2", "a private message can be reported by the person who got it")
        chat.reset()
        #expect(chat.report.target == nil)
    }

    @Test func anAnswerFromConclaveAICanBeReportedOnceItIsFinished() async {
        func answer(_ input: ChatAssistantInput) -> ChatInputs {
            CHT7AssistantRowTests.inputs([CHT7AssistantRowTests.answer("A rude answer", input: input)])
        }
        let chat = ChatPoliciesTests.presenter(answer(ChatAssistantInput.make(isAsker: true)))
        chat.reportMessage(rowId: "ans")
        #expect(chat.report.target == nil, "the server keeps finished answers only")
        chat.apply(answer(ChatAssistantInput.make(isDone: true, isAsker: true)), change: .assistant)
        chat.report.submit = { request in
            request.target.messageId == "ans" && request.target.userId == nil ? .sent : .failed
        }
        chat.reportMessage(rowId: "ans")
        #expect(chat.report.target?.isAssistantMessage == true)
        chat.report.choose(.other)
        chat.report.send()
        #expect(await settle { chat.report.phase == .sent })
        #expect(!chat.report.offersHide, "Conclave AI is not a person to hide")
    }

    @Test func hidingFromASentMessageReportHidesTheSenderInChat() async {
        let chat = ChatPoliciesTests.presenter(ChatPoliciesTests.inputs([ChatPoliciesTests.peer("s-1", "hello", at: 0)]))
        chat.report.submit = { _ in .sent }
        chat.reportMessage(rowId: "s-1")
        chat.report.choose(.harassment)
        chat.report.send()
        #expect(await settle { chat.report.phase == .sent })
        chat.report.hideTargetMessages()
        #expect(chat.isSenderHidden(ChatPoliciesTests.avery) && !chat.timeline.rowIds.contains("s-1"))
    }

    #if os(macOS)
    @Test func aReportFromTheCallGoesOutThroughTheSocket() async {
        let viewModel = isolatedViewModel()
        viewModel.chat.report.present(ReportTarget.participant(userId: priya, name: "Priya N."), host: .stage)
        viewModel.chat.report.choose(.sexual)
        viewModel.chat.report.send()
        #expect(await settle { viewModel.chat.report.phase == .sent })
        #expect(viewModel.socketManager.testReports.map(\.target.userId) == [priya])
        viewModel.socketManager.testReportAnswer = .failed
        viewModel.chat.report.present(ReportTarget.participant(userId: priya, name: "Priya N."), host: .stage)
        viewModel.chat.report.choose(.sexual)
        viewModel.chat.report.send()
        #expect(await settle { viewModel.chat.report.phase == .failed })
    }
    #endif

    @Test func onlyAnExplicitYesFromTheServerCounts() throws {
        #expect(try SafetyWire.reportAnswer("reportSent").isSent)
        let failed = try SafetyWire.reportAnswer("reportFailed")
        #expect(!failed.isSent && failed.waitMinutes == 0)
        let limited = try SafetyWire.reportAnswer("reportLimited")
        #expect(!limited.isSent && limited.waitMinutes == 2)
        let waits = [(0.0, 1), (59_999, 1), (60_000, 1), (60_001, 2), (3_600_000, 60), (1e300, 1_440)]
        for (wait, minutes) in waits { #expect(ReportSubmitResponse(retryAfterMs: wait).waitMinutes == minutes) }
    }
}
#endif
