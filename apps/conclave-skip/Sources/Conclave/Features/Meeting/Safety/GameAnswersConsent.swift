import Foundation

struct GameAnswersQuestion: Equatable {
    let instanceId: String
    let company: AICompany
}

@MainActor
final class GameAnswersConsent {
    static let clockPhases = ["ready", "prompt", "fuse"]

    private let consent: AIConsentPresenter
    private var game = GameStageInputs.make()
    private var asking: GameAnswersQuestion? = nil
    private var waitsForPanel = false

    var isPanelMoving: () -> Bool = { false }
    var onListedOnlyChanged: ((Bool) -> Void)? = nil

    init(consent: AIConsentPresenter) {
        self.consent = consent
    }

    func apply(_ next: GameStageInputs, closesPanel: Bool = false) {
        game = next
        if closesPanel { waitsForPanel = true }
        settle()
    }

    func panelsChanged() {
        waitsForPanel = false
        settle()
    }

    func reset() {
        game = GameStageInputs.make()
        waitsForPanel = false
        settle()
    }

    private var judged: GameAnswersQuestion? {
        guard game.isActive, !game.isFinished, !game.instanceId.isEmpty, isPlaying || isJoiningNext,
              let company = AICompany(rawValue: game.answersGoTo) else { return nil }
        return GameAnswersQuestion(instanceId: game.instanceId, company: company)
    }

    private var isPlaying: Bool { game.players.contains(where: { player in player.id == game.localId }) }
    private var isJoiningNext: Bool { game.pendingJoiners.contains(where: { player in player.id == game.localId }) }

    private func isDeclined(_ question: GameAnswersQuestion) -> Bool {
        consent.playsWithout(question.company, instanceId: question.instanceId)
    }

    private func settle() {
        let open = openQuestion()
        if let asking, asking != open {
            self.asking = nil
            consent.withdraw(AIConsentKind.gameAnswers)
        }
        if let open, asking == nil, !waitsForPanel, !isPanelMoving() { ask(open) }
        onListedOnlyChanged?(judged.map { question in isDeclined(question) } ?? false)
    }

    private func openQuestion() -> GameAnswersQuestion? {
        guard let question = judged, !isDeclined(question),
              !consent.agreed(AIConsentKind.gameAnswers).contains(question.company) else { return nil }
        if !isJoiningNext && GameAnswersConsent.clockPhases.contains(game.phase) { return nil }
        return question
    }

    private func ask(_ question: GameAnswersQuestion) {
        asking = question
        consent.ask(AIConsentKind.gameAnswers, companies: [question.company], answered: { [weak self] answer in
            guard let self, self.asking == question else { return }
            self.asking = nil
            guard answer == AIConsentAnswer.no else { return }
            self.consent.playWithout(question.company, instanceId: question.instanceId)
            self.settle()
        })
    }
}
