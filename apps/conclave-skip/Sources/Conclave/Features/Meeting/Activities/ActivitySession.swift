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
        self.answersConsent = GameAnswersConsent(consent: shell.aiConsent)
        answersConsent.isPanelMoving = { [weak shell] in shell?.panels.snapshot.isDismissing ?? false }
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
        if appCardPhase != ActivityCardPhase.opening { appCardPhase = ActivityCardPhase.opening }
        if browserCardPhase != ActivityCardPhase.opening { browserCardPhase = ActivityCardPhase.opening }
    }
}
