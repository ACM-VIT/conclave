import Foundation
import Observation

@MainActor
@Observable
final class ReportPresenter {
    private(set) var target: ReportTarget? = nil
    private(set) var presentedOn = ReportHost.chat
    private(set) var phase = ReportPhase.idle
    private(set) var reason: ReportReason? = nil
    private(set) var details = ""
    private(set) var offersHide = false
    private(set) var waitMinutes = 0

    @ObservationIgnored var submit: ((ReportSubmitRequest) async -> ReportSubmitResponse)? = nil
    @ObservationIgnored var isSenderHidden: ((String) -> Bool)? = nil
    @ObservationIgnored var hideSender: ((String) -> Void)? = nil
    @ObservationIgnored private var generation = 0

    var canSend: Bool { reason != nil && (phase == ReportPhase.editing || phase == ReportPhase.failed) }

    var canDismiss: Bool { phase != ReportPhase.sending }

    func isPresented(on surface: ReportHost) -> Bool {
        target != nil && presentedOn == surface
    }

    @discardableResult
    func present(_ next: ReportTarget, host surface: ReportHost) -> Bool {
        guard canDismiss, !next.id.isEmpty else { return false }
        generation += 1
        target = next
        presentedOn = surface
        phase = ReportPhase.editing
        reason = nil
        details = ""
        offersHide = false
        return true
    }

    func choose(_ next: ReportReason) {
        guard canEdit else { return }
        reason = next
    }

    func setDetails(_ text: String) {
        guard canEdit else { return }
        let next = ReportPolicy.clampedDetails(text)
        if details != next { details = next }
    }

    func send() {
        guard canSend, let target, let reason else { return }
        phase = ReportPhase.sending
        let request = ReportPolicy.request(target: target, reason: reason, details: details)
        let current = generation
        let deliver = submit
        Task { @MainActor [weak self] in
            let answer = await deliver?(request) ?? ReportSubmitResponse.failed
            self?.finish(generation: current, answer: answer)
        }
    }

    func hideTargetMessages() {
        guard offersHide, let target else { return }
        hideSender?(target.userId)
        close()
    }

    func dismiss() {
        guard canDismiss else { return }
        close()
    }

    func hostDidClose(_ surface: ReportHost) {
        if isPresented(on: surface) { dismiss() }
    }

    func reset() {
        close()
    }

    private var canEdit: Bool { phase == ReportPhase.editing || phase == ReportPhase.failed }

    private func finish(generation finished: Int, answer: ReportSubmitResponse) {
        guard finished == generation, phase == ReportPhase.sending, let target else { return }
        offersHide = answer.isSent && !target.userId.isEmpty && !(isSenderHidden?(target.userId) ?? false)
        waitMinutes = answer.waitMinutes
        phase = answer.isSent ? ReportPhase.sent : ReportPhase.failed
    }

    private func close() {
        generation += 1
        target = nil
        phase = ReportPhase.idle
        reason = nil
        details = ""
        offersHide = false
    }
}
