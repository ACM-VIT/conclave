import Foundation
import Observation

@MainActor
@Observable
final class ActivitySession {
    @ObservationIgnored let shell: MeetingShellPresenter
    @ObservationIgnored let stage: StagePresenter
    @ObservationIgnored let activities: ActivitiesPresenter
    @ObservationIgnored let games: GameStagePresenter

    @ObservationIgnored let appHost: AppHostPresenter

    @ObservationIgnored let browser: BrowserStagePresenter

    @ObservationIgnored let browserPage: BrowserPagePresenter

    @ObservationIgnored let answersConsent: GameAnswersConsent

    private(set) var appCardPhase: ActivityCardPhase = ActivityCardPhase.opening
    private(set) var browserCardPhase: ActivityCardPhase = ActivityCardPhase.opening

    @ObservationIgnored var storeURL: String = ""

    init(shell: MeetingShellPresenter, stage: StagePresenter) {
        self.shell = shell
        self.stage = stage
        self.activities = ActivitiesPresenter()
        self.games = GameStagePresenter()
        self.appHost = AppHostPresenter()
        self.browser = BrowserStagePresenter()
        self.browserPage = BrowserPagePresenter()
        self.answersConsent = GameAnswersConsent(consent: shell.aiConsent)
        answersConsent.onListedOnlyChanged = { [weak self] listedOnly in
            self?.games.setCountsListedOnly(listedOnly)
        }
    }

    func bindStage() {
        stage.onActivityResolved = { [weak self] onStageKind in
            self?.activities.setOnStageActivityKind(onStageKind)
        }
        stage.onWatchTogetherHiddenChanged = { [weak self] hidden in
            self?.appHost.setHiddenLocally(hidden)
        }

        appHost.onOpenPage = { [weak self] appId in
            self?.stage.openActivities(destination: PanelDestination.activitiesApp, targetId: appId)
        }
    }

    func applyGame(_ inputs: GameStageInputs) {
        let shownBefore = activities.dismissSignal
        games.apply(inputs)
        activities.applyGameSummary(games.summary())
        if inputs.isActive && !inputs.isFinished { shell.aiConsent.withdraw(AIConsentKind.gameQuestions) }
        let closesPanel = activities.dismissSignal != shownBefore && shell.panels.snapshot.current?.panel == MeetingPanel.activities
        answersConsent.apply(inputs, closesPanel: closesPanel)
    }

    func gameStartWithdrawn(isRematch: Bool) {
        if isRematch { games.rematchFailed() } else { activities.startWithdrawn() }
    }

    func gameCommandFailed(_ command: ActivitiesCommandKind?, isRematch: Bool, serverText: String) {
        if isRematch { games.rematchFailed() }
        guard let command else { return }
        activities.commandFailed(command, serverText: serverText)
        if command == ActivitiesCommandKind.endGame { games.endFailed(serverText: serverText) }
    }

    func gameCommandLost(_ command: ActivitiesCommandKind?, isRematch: Bool) {
        if isRematch {
            games.rematchFailed()
            return
        }
        guard let command else { return }
        if activities.isWaiting(for: command) { activities.commandFailed(command, serverText: "") }
        if command == ActivitiesCommandKind.endGame && games.chrome.endPending { games.endFailed(serverText: "") }
    }

    func applyActivities(_ inputs: ActivitiesInputs) {
        activities.apply(inputs)
    }

    func setCardPhase(kind: String, phase: ActivityCardPhase) {
        if kind == ActivityStageKind.app {
            if appCardPhase != phase { appCardPhase = phase }
        } else if kind == ActivityStageKind.browser {
            if browserCardPhase != phase { browserCardPhase = phase }
        }
    }

    func cardPhase(kind: String) -> ActivityCardPhase {
        if kind == ActivityStageKind.app { return appCardPhase }
        if kind == ActivityStageKind.browser { return browserCardPhase }
        return ActivityCardPhase.live
    }

    func reset() {
        activities.reset()
        games.reset()
        answersConsent.reset()
        appHost.reset()
        browser.reset()
        browserPage.reset()
        if appCardPhase != ActivityCardPhase.opening { appCardPhase = ActivityCardPhase.opening }
        if browserCardPhase != ActivityCardPhase.opening { browserCardPhase = ActivityCardPhase.opening }
    }
}
