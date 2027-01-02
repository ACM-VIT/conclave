package conclave.module

import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Recomposer
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.AndroidUiFrameClock
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import java.time.Duration
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class NoticeBannerPlacementTests {
    private lateinit var session: StageFixtureSession
    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    private val banner = "stage.banner.${NoticeKind.audioOnly}"
    private var stop: () -> Unit = {}

    @After
    fun close() {
        activity.finish()
        stop()
    }

    @Test
    @Config(qualifiers = "w411dp-h914dp")
    fun aBannerInPortraitLeavesTheActivityFree() {
        openCall()
        val card = bounds("stage.activity.game")

        showBanner()

        assertApart(card, bounds(banner))
        assertEquals(card, bounds("stage.activity.game"))
    }

    @Test
    @Config(qualifiers = "w411dp-h914dp")
    fun aToastDoesNotMoveOrCoverTheBanner() {
        openCall()
        showBanner()
        val before = bounds(banner)

        session.stage.post(StageEvent.make(kind = StageEventKind.hostMutedYou))
        settle()

        assertEquals(before, bounds(banner))
        assertApart(before, bounds("stage.toast"))
    }

    @Test
    @Config(qualifiers = "w914dp-h411dp-land")
    fun aBannerInLandscapeLeavesTheControlsFree() {
        openCall()
        val card = bounds("stage.activity.game")

        showBanner()

        assertApart(card, bounds(banner))
        for (control in listOf("stage.minimize", "stage.capsule", "stage.route")) assertApart(bounds(control), bounds(banner))
        assertEquals(card, bounds("stage.activity.game"))
    }

    @Test
    @Config(qualifiers = "w780dp-h360dp-land")
    fun aBannerInLandscapeLeavesTheButtonOfAnotherActivityFree() {
        openCall(StageFixtureState.appAndGame) { it.showHiddenActivity() }

        showBanner()

        assertApart(bounds("stage.activity.game"), bounds(banner))
        assertApart(bounds("stage.activity"), bounds(banner))
    }

    @Test
    @Config(qualifiers = "w673dp-h841dp")
    fun aBannerNextToALongMeetingNameHasRoomForItsWords() {
        openCall(roomLabel = "The very long name of the weekly planning meeting for everyone")
        val card = bounds("stage.activity.game")
        assertTrue("short name ${bounds("stage.capsule")}", bounds("stage.capsule").width > 300f)

        showBanner()

        assertTrue("narrow banner ${bounds(banner)}", bounds(banner).width >= 320f)
        assertApart(card, bounds(banner))
        for (control in listOf("stage.minimize", "stage.route")) assertApart(bounds(control), bounds(banner))
    }

    @Test
    @Config(qualifiers = "w840dp-h1280dp")
    fun aPanelBesideTheStageEndsAboveTheControlsAndMovesNoneOfThem() {
        val call = ControlsFixtureSession(state = ControlsFixtureState.guest)
        activity.setContent(runtime()) {
            CompositionLocalProvider(LocalCallControls provides call.controls) {
                CallRoot(shell = call.shell, stage = call.stage, renderers = StageRenderers.probes(call.renderers, RendererProbePattern.staticPattern),
                    onMinimize = {})
            }
        }
        settle()
        val row = bounds("control.bar")
        val leave = bounds("control.leave")
        val density = activity.resources.displayMetrics.density
        assertEquals(840f * density / 2f, row.center.x, 1f)

        call.shell.panels.present(MeetingPanel.chat, from = PanelInvoker.call)
        settle()

        assertEquals(row, bounds("control.bar"))
        assertEquals(leave, bounds("control.leave"))
        assertApart(row, bounds("panel.sidePane"))
        assertTrue("${bounds("panel.sidePane")} beside ${row}", bounds("panel.sidePane").left < row.right)
    }

    private fun openCall(
        state: StageFixtureState = StageFixtureState.gameTrivia6, roomLabel: String = StageFixtureScript.roomLabel,
        prepare: (StagePresenter) -> Unit = {},
    ) {
        session = StageFixtureSession(state = state,
            initialInputs = StageFixtureScript.copy(StageFixtureScript.inputs(state), roomLabel = roomLabel))
        prepare(session.stage)
        activity.setContent(runtime()) {
            CallRoot(shell = session.shell, stage = session.stage, renderers = StageRenderers.probes(session.renderers, session.pattern),
                activitySession = session.activity, onMinimize = {})
        }
        settle()
    }

    private fun showBanner() {
        session.stage.applyNotices(StageFixtureScript.noticeBase(isAudioOnly = true))
        settle()
    }

    private fun assertApart(one: Rect, other: Rect) {
        assertFalse("empty $one or $other", one.isEmpty || other.isEmpty)
        assertFalse("$one overlaps $other", one.overlaps(other))
    }

    private fun runtime(): Recomposer {
        val context = Dispatchers.Main + AndroidUiFrameClock(Choreographer.getInstance())
        val recomposer = Recomposer(context)
        val scope = CoroutineScope(context)
        scope.launch(start = CoroutineStart.UNDISPATCHED) { recomposer.runRecomposeAndApplyChanges() }
        val handler = Handler(Looper.getMainLooper())
        val observer = Snapshot.registerGlobalWriteObserver { handler.post { Snapshot.sendApplyNotifications() } }
        stop = { observer.dispose(); recomposer.cancel(); scope.cancel() }
        return recomposer
    }

    private fun settle() {
        repeat(16) {
            Snapshot.sendApplyNotifications()
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
            roots(activity.window.decorView).forEach { if (it.hasPendingMeasureOrLayout) it.measureAndLayoutForTest() }
        }
    }

    private fun roots(view: View): List<ViewRootForTest> {
        val found = mutableListOf<ViewRootForTest>()
        if (view is ViewRootForTest) found.add(view)
        if (view is ViewGroup) for (index in 0 until view.childCount) found.addAll(roots(view.getChildAt(index)))
        return found
    }

    private fun bounds(tag: String): Rect {
        fun descend(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap { descend(it) }
        val nodes = roots(activity.window.decorView).flatMap { descend(it.semanticsOwner.unmergedRootSemanticsNode) }
        return nodes.firstOrNull { it.config.getOrNull(SemanticsProperties.TestTag) == tag }?.boundsInRoot ?: error("no $tag")
    }
}
