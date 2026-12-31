package conclave.module

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.w3c.dom.Element

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EntryCardBridgeTests {
    private val opened = mutableListOf<ComposeTestStage>()
    private val context get() = RuntimeEnvironment.getApplication()

    @After fun close() {
        opened.forEach { it.close() }
    }

    @Test fun everyWordOfEveryCardIsInTheApp() {
        val strings = resourceNames("string")
        val plurals = resourceNames("plurals")
        val used = EntryCardTitle.allCases.toList().map { LobbyCardCopy.titleName(it) } +
            EntryCardDetail.allCases.toList().map { LobbyCardCopy.detailName(it) }.filter { it.isNotEmpty() } +
            EntryCardButton.allCases.toList().map { LobbyCardCopy.buttonName(it) } +
            WebinarCardTitle.allCases.toList().map { WebinarLandingCopy.titleName(it) } +
            WebinarCardDetail.allCases.toList().filter { it != WebinarCardDetail.opensBefore }.map { WebinarLandingCopy.detailName(it) } +
            WebinarCardButton.allCases.toList().map { WebinarLandingCopy.buttonName(it) } +
            homeWords() + spokenWords()
        assertEquals(emptyList<String>(), used.distinct().filter { it !in strings })
        assertTrue(WebinarLandingCopy.detailName(WebinarCardDetail.opensBefore) in plurals)
    }

    @Test fun aHomeCardSaysHowLongTheMeetingRan() {
        fun detail(minutes: Int) = HomeCardCopy.detail(context, card(HomeCardKind.endedByHost, minutes))
        assertEquals("rose", detail(0))
        assertEquals("rose, [pm_length_minutes]", detail(32))
        assertEquals("rose, [pm_length_hours]", detail(120))
        assertEquals("rose, [pm_length_hours_minutes]", detail(65))
        assertEquals("rose", HomeCardCopy.detail(context, card(HomeCardKind.removed, 32)))
        assertEquals("rose", HomeCardCopy.title(context, card(HomeCardKind.left, 32)))
    }

    @Test fun theCardKeepsItsPlaceAndHeightInEveryStateAtEveryTextSize() {
        for (fontScale in listOf(1f, 1.3f, 2f)) {
            val measured = lobbyStates.map { state -> state to layout(state, fontScale) }
            val first = measured.first().second
            for ((state, frame) in measured) assertEquals("${state.rawValue} at $fontScale", first, frame)
            assertTrue(first.button.height > 0f && first.heading.height > 0f)
        }
    }

    @Test fun aChangeOfStateIsSpokenAndTheButtonDoesWhatItSays() {
        val presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.slowNoticeDelayMillis = 60000.0
        val commands = mutableListOf<PremeetingCommand>()
        presenter.onCommand = { command -> commands.add(command) }
        presenter.apply(inputs(MeetingPhaseKind.entering))
        val stage = ComposeTestStage().also { opened.add(it) }
        stage.show {
            val status = presenter.lobbyStatus
            if (status != null) Column {
                EntryStatusBlock(presenter, status)
                EntryStatusAnnouncer(presenter, status)
            }
        }
        assertNull(stage.find("lobby.announcement"))
        presenter.apply(inputs(MeetingPhaseKind.waiting, WaitingFor(hostPresent = false, hostName = "")))
        stage.settle()
        assertEquals("[pm_card_nobody_here]. [pm_card_ask_when_someone_arrives]", spoken(stage))
        presenter.apply(inputs(MeetingPhaseKind.waiting, WaitingFor(hostPresent = true, hostName = "")))
        stage.settle()
        assertEquals("[pm_asking_to_join]. [pm_card_someone_can_let_in]", spoken(stage))
        stage.press(stage.tagged("lobby.cancel"))
        stage.settle()
        assertEquals(listOf(PremeetingCommand.leave), commands)
    }

    @Test fun beingLetInIsSpoken() {
        val waiting = presenterIn(inputs(MeetingPhaseKind.waiting, WaitingFor(hostPresent = true, hostName = "Samuel")))
        val before = waiting.lobbyStatus!!
        waiting.apply(inputs(MeetingPhaseKind.entering))
        assertEquals("[pm_admitted]", LobbyCardCopy.announcement(context, from = before, to = waiting.lobbyStatus!!, room = "rose"))
    }

    private data class Frame(val heading: Rect, val button: Rect)

    private val lobbyStates = listOf(
        PremeetingFixtureState.lobby, PremeetingFixtureState.lobbyNameMissing, PremeetingFixtureState.lobbyOffline,
        PremeetingFixtureState.lobbyRoomNotFound, PremeetingFixtureState.lobbySignInRequired,
        PremeetingFixtureState.lobbyUpdateRequired, PremeetingFixtureState.lobbyAppSuspended, PremeetingFixtureState.connecting,
        PremeetingFixtureState.connectingOffline, PremeetingFixtureState.failedNetwork, PremeetingFixtureState.failedServerBusy,
        PremeetingFixtureState.failedMedia, PremeetingFixtureState.waitingNoHost, PremeetingFixtureState.waitingHostAvailable,
        PremeetingFixtureState.waitingReconnecting, PremeetingFixtureState.waitingOffline, PremeetingFixtureState.waitingDenied,
        PremeetingFixtureState.askedTooOften,
    )

    private fun layout(state: PremeetingFixtureState, fontScale: Float): Frame {
        val session = PremeetingFixtureSession(state = state)
        session.start()
        val stage = ComposeTestStage().also { opened.add(it) }
        var heading by mutableStateOf(Rect.Zero)
        var button by mutableStateOf(Rect.Zero)
        try {
            val presenter = session.premeeting
            val status = presenter.lobbyStatus ?: error("${state.rawValue} has no card")
            val key = PremeetingBackStack.from(presenter.path.toList()).last() as PremeetingKey.LobbyKey
            stage.show {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                    Column {
                        Column(Modifier.onGloballyPositioned { heading = it.boundsInRoot() }) {
                            LobbyHeading(presenter, key, status.card, isGuest = true)
                        }
                        EntryStatusBlock(presenter, status, Modifier.onGloballyPositioned { button = it.boundsInRoot() })
                    }
                }
            }
        } finally {
            session.stop()
        }
        return Frame(heading, button)
    }

    private fun inputs(phase: MeetingPhaseKind, waitingFor: WaitingFor? = null) = PremeetingInputs.make(callSession = 1, phase = phase,
        roomLabel = "rose", currentRoomId = "rose", waitingFor = waitingFor)

    private fun presenterIn(inputs: PremeetingInputs): PremeetingPresenter {
        val presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        presenter.slowNoticeDelayMillis = 60000.0
        presenter.apply(inputs)
        return presenter
    }

    private fun spoken(stage: ComposeTestStage): String? =
        stage.tagged("lobby.announcement").config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString()

    private fun card(kind: HomeCardKind, minutes: Int) =
        HomeCard(kind = kind, recentId = "a", roomLabel = "rose", endedAtText = "10:02", minutes = minutes)

    private val bracketed = Regex("\\[(\\w+)]")

    private fun homeWords(): List<String> = HomeCardKind.allCases.toList().flatMap { kind ->
        listOf(0, 32, 120, 65).flatMap { minutes ->
            val card = card(kind, minutes)
            bracketed.findAll(HomeCardCopy.title(context, card) + HomeCardCopy.detail(context, card)).map { it.groupValues[1] }.toList()
        }
    }

    private fun spokenWords() = listOf("pm_announce_joining", "pm_admitted", "pm_cancel_joining", "pm_webinar_someone_getting_ready",
        "pm_webinar_today", "pm_webinar_today_alone", "pm_webinar_tomorrow", "pm_webinar_tomorrow_alone")

    private fun resourceNames(tag: String): Set<String> {
        val file = generateSequence(File(System.getProperty("user.dir")!!).canonicalFile) { it.parentFile }
            .flatMap { sequenceOf(it, File(it, "apps/conclave-skip")) }
            .map { File(it, "Android/app/src/main/res/values/strings.xml") }.first { it.isFile }
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName(tag)
        return (0 until nodes.length).map { (nodes.item(it) as Element).getAttribute("name") }.toSet()
    }
}
