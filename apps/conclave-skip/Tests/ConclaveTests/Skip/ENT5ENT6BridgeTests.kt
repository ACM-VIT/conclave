package conclave.module

import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class ENT5ENT6BridgeTests {
    private val room = "lily-zoro-iris"

    private fun presenter(commands: MutableList<PremeetingCommand>? = null): PremeetingPresenter {
        val presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.slowNoticeDelayMillis = 60000.0
        if (commands != null) {
            presenter.onCommand = { command -> commands.add(command) }
        }
        return presenter
    }

    private fun inCall(presenter: PremeetingPresenter, rejoin: String = "") {
        presenter.apply(PremeetingInputs.make(callSession = 1, phase = MeetingPhaseKind.inCall, roomLabel = room,
            hasBeenAdmittedThisSession = true, currentRoomId = room, rejoinRoomId = rejoin))
    }

    @Test fun failureAndSlowNoticePoliciesMatchSwift() {
        assertEquals(LobbyIssue.failedNetwork, EntryFailurePolicy.issue(category = "offline", diagnosticCode = "", serverText = ""))
        assertEquals(LobbyIssue.failedMedia, EntryFailurePolicy.issue(category = "serverUnreachable", diagnosticCode = "media.transport", serverText = ""))
        assertEquals(LobbyIssue.failedServerBusy, EntryFailurePolicy.issue(category = "serverBusy", diagnosticCode = "http.503", serverText = ""))
        assertEquals(LobbyIssue.failedServerText, EntryFailurePolicy.issue(category = "", diagnosticCode = "", serverText = "Webinar is full."))
        assertEquals(LobbyIssue.failedUnknown, EntryFailurePolicy.issue(category = "", diagnosticCode = "", serverText = "xhr poll error"))
        assertEquals(LobbyIssue.askedTooOften, EntryFailurePolicy.issue(category = "", diagnosticCode = "",
            serverText = "You can ask again in a few minutes."))
        assertTrue(EntrySlowNoticePolicy.runs(isJoining = true, isLobbyVisible = true, alreadyShown = false))
        assertFalse(EntrySlowNoticePolicy.runs(isJoining = true, isLobbyVisible = false, alreadyShown = false))
        assertFalse(EntrySlowNoticePolicy.runs(isJoining = false, isLobbyVisible = true, alreadyShown = false))
    }

    @Test fun transitionPolicyAnchorsAndTransformFollowS10Section8() {
        assertEquals(EntryTransitionStyle.expand, EntryTransitionPolicy.style(entersCall = true, expandsIntoCall = true,
            hasCardFrame = true, prefersCrossFade = false))
        assertEquals(EntryTransitionStyle.crossFade, EntryTransitionPolicy.style(entersCall = true, expandsIntoCall = false,
            hasCardFrame = true, prefersCrossFade = false))
        assertEquals(EntryTransitionStyle.crossFade, EntryTransitionPolicy.style(entersCall = true, expandsIntoCall = true,
            hasCardFrame = true, prefersCrossFade = true))
        val anchors = EntryTransitionAnchors()
        assertNull(anchors.bounds(forRoute = 3))
        anchors.record(3, Rect(16f, 120f, 344f, 560f))
        assertEquals(Rect(16f, 120f, 344f, 560f), anchors.bounds(forRoute = 3))
        assertNull(anchors.bounds(forRoute = 4))
        anchors.clear()
        assertNull(anchors.bounds(forRoute = 3))
        assertEquals(1, anchors.recordCount)
        assertNotNull(entryRootTransform(entersCall = true, expands = true, reduceMotion = false))
        assertNotNull(entryRootTransform(entersCall = false, expands = false, reduceMotion = true))
    }

    @Test fun theTranspiledPresenterRunsTheWholeWaitOnOneCard() {
        val commands = mutableListOf<PremeetingCommand>()
        val presenter = presenter(commands)
        presenter.apply(PremeetingInputs.make(callSession = 1, phase = MeetingPhaseKind.entering, roomLabel = room,
            currentRoomId = room, accountName = "Avery", isNetworkOffline = true))
        val route = presenter.lobbyStatus?.routeId
        assertEquals(LobbyMode.connecting, presenter.lobbyStatus?.mode)
        assertEquals(EntryCardTitle.offline, presenter.lobbyStatus?.card?.title)
        assertEquals(0, presenter.liveTaskCount)
        presenter.apply(PremeetingInputs.make(callSession = 1, phase = MeetingPhaseKind.waiting, roomLabel = room,
            currentRoomId = room, accountName = "Avery", waitingFor = WaitingFor(hostPresent = true, hostName = "Samuel")))
        assertEquals(EntryCardTitle.askingToJoin, presenter.lobbyStatus?.card?.title)
        assertEquals(EntryCardDetail.hostCanLetIn, presenter.lobbyStatus?.card?.detail)
        assertEquals("Samuel", presenter.lobbyStatus?.card?.detailText)
        assertEquals(EntryCardButton.cancel, presenter.lobbyStatus?.card?.button)
        presenter.requestStopAsking()
        assertTrue(presenter.isStopAskingPresented)
        presenter.keepWaiting()
        assertTrue(commands.isEmpty())
        presenter.requestStopAsking()
        presenter.stopAsking()
        assertEquals(listOf(PremeetingCommand.leave), commands)
        presenter.apply(PremeetingInputs.make(callSession = 1, phase = MeetingPhaseKind.outcome, outcomeId = 2,
            outcomeKind = MeetingTerminalOutcomeKind.joinFailed, roomLabel = room, currentRoomId = room, accountName = "Avery",
            joinFailureCategory = "serverBusy", joinFailureCode = "http.503"))
        assertEquals(LobbyMode.failed, presenter.lobbyStatus?.mode)
        assertEquals(EntryCardDetail.serverBusy, presenter.lobbyStatus?.card?.detail)
        assertEquals(route, presenter.lobbyStatus?.routeId)
        assertFalse(presenter.isStopAskingPresented)
    }

    @Test fun aLostCallBecomesAHomeCardAndRejoinsThroughTheTranspiledPresenter() {
        val commands = mutableListOf<PremeetingCommand>()
        val presenter = presenter(commands)
        inCall(presenter, rejoin = room)
        presenter.apply(PremeetingInputs.make(callSession = 1, phase = MeetingPhaseKind.outcome, outcomeId = 7,
            outcomeKind = MeetingTerminalOutcomeKind.connectionLost, roomLabel = room, hasBeenAdmittedThisSession = true,
            currentRoomId = room, rejoinRoomId = room))
        assertEquals(PremeetingRootDecision.home, presenter.root)
        assertEquals(HomeCardKind.lostConnection, presenter.home.card?.kind)
        assertEquals(room, presenter.home.card?.roomLabel)
        assertEquals(listOf(PremeetingKey.HomeKey), PremeetingBackStack.from(presenter.path.toList()))
        presenter.rejoin()
        assertEquals(listOf(PremeetingCommand.dismissOutcome, PremeetingCommand.rejoinLastMeeting), commands)
        assertTrue(PremeetingBackStack.from(presenter.path.toList()).last() is PremeetingKey.LobbyKey)
        assertEquals(LobbyIntent.rejoin, presenter.lobbyStatus?.intent)
        assertEquals(1, presenter.rejoinCommandCount)

        assertEquals(RejoinContextDecision.clear, RejoinContextPolicy.decision(kind = MeetingTerminalOutcomeKind.removed,
            entryOrigin = MeetingEntryOrigin.recovery, hasBeenAdmittedThisSession = true))
        assertEquals(RejoinContextDecision.keep, RejoinContextPolicy.decision(kind = MeetingTerminalOutcomeKind.left,
            entryOrigin = MeetingEntryOrigin.initial, hasBeenAdmittedThisSession = false))
    }

    @Test fun entryAndHomeCardFixturesRunThroughTheTranspiledSession() {
        with(PremeetingFixtureState.waitingOffline) {
            assertEquals(EntryCardTitle.offline, it.lobbyStatus?.card?.title)
            assertEquals(EntryCardDetail.keepsPlace, it.lobbyStatus?.card?.detail)
        }
        with(PremeetingFixtureState.homeRejoin) {
            assertEquals(HomeCardKind.left, it.home.card?.kind)
            it.rejoin()
            assertEquals(EntryCardButton.joining, it.lobbyStatus?.card?.button)
            assertEquals(PremeetingFixtureScript.rejoinMicOn, it.lobbyMedia?.micIntentOn)
        }
        with(PremeetingFixtureState.outcomeRejoinFailed) {
            assertEquals(HomeCardKind.lostConnection, it.home.card?.kind)
        }
    }

    private fun with(state: PremeetingFixtureState, check: (PremeetingPresenter) -> Unit) {
        val session = PremeetingFixtureSession(state = state)
        session.start()
        try {
            check(session.premeeting)
        } finally {
            session.stop()
        }
    }
}
