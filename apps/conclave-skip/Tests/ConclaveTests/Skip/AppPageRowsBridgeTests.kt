package conclave.module

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class AppPageRowsBridgeTests {
    private val stage by lazy { ComposeTestStage() }
    private val host = AppHostPresenter()
    private val longTitle = "Journey - Don't Stop Believin' (Official Audio)"

    @After fun dispose() = stage.close()

    private fun watch(videoId: String = "", canControl: Boolean = true, pending: String = "", queue: List<WatchItemModel> = emptyList()) = WatchPageModel(
        revision = 1, videoId = videoId, title = "", playback = "none", queue = skip.lib.Array(queue), requests = skip.lib.Array(emptyList()),
        myRequestId = "", requestDeclined = false, canControl = canControl, canRequest = !canControl, isHost = canControl, everyoneCanControl = true,
        lockPending = false, isReady = true, pendingKinds = skip.lib.Array(emptyList()), pendingTargets = skip.lib.Array(listOf(pending)),
        searchPhase = WatchSearchPhase.idle, query = "", results = skip.lib.Array(emptyList()), trending = skip.lib.Array(emptyList()), titleSequence = 0,
    )

    private fun wheel(entries: List<WheelEntryModel>, pending: String = "") = WheelPageModel(
        revision = 1, entries = skip.lib.Array(entries), results = skip.lib.Array(emptyList()), removeWinner = false, sounds = true, spinning = false,
        canEdit = true, canSpin = true, canReorder = true, isFull = false, waitingNames = 0, isReady = true, missingNames = skip.lib.Array(emptyList()),
        pendingKinds = skip.lib.Array(emptyList()), pendingTargets = skip.lib.Array(listOf(pending)), winnerSequence = 0, winnerLabel = "",
    )

    private fun buttons(): List<String> = stage.nodes()
        .filter { it.config.getOrNull(SemanticsActions.OnClick) != null && it.config.getOrNull(SemanticsProperties.Disabled) == null }
        .map { node -> (node.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: node.config.getOrNull(SemanticsProperties.ContentDescription)).orEmpty().joinToString() }

    private fun actions(node: SemanticsNode): List<String> = node.config.getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }

    private fun bounds(tag: String): List<Rect> =
        stage.nodes().filter { it.config.getOrNull(SemanticsProperties.TestTag) == tag }.map { it.boundsInRoot }

    private fun titleLines(titles: List<String>): List<List<Int>> = titles.map { title ->
        val node = stage.nodes(merged = false).first { it.config.getOrNull(SemanticsProperties.Text)?.firstOrNull()?.text == title }
        val layouts = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action!!(layouts)
        (0 until layouts[0].lineCount).map { layouts[0].getLineEnd(it, visibleEnd = true) }
    }

    @Test fun videoRowsStayWhereTheyAreWhileTheirButtonsChange() {
        val videos = (4..longTitle.length step 4).map { WatchVideoModel(id = "v$it", title = longTitle.take(it), channel = "Journey") }
        var model by mutableStateOf(watch())
        stage.show { GroupedRowGroup { videos.forEach { AppWatchVideoRow(host, model, it) } } }
        val before = bounds("app.watch.video")
        val lines = titleLines(videos.map { it.title })
        assertTrue("no long title $lines", lines.any { it.size == 2 })
        assertEquals(videos.size, before.size)
        assertEquals(videos.map { "[app_watch_play_now]" }, buttons())
        model = watch(pending = "playNow:v4")
        stage.settle()
        assertEquals(before, bounds("app.watch.video"))
        assertEquals(lines, titleLines(videos.map { it.title }))
        assertEquals(videos.size - 1, buttons().size)
        model = watch(videoId = "playing")
        stage.settle()
        assertEquals(before, bounds("app.watch.video"))
        assertEquals(lines, titleLines(videos.map { it.title }))
        assertEquals(videos.flatMap { listOf("[app_watch_add_to_queue]", "[ds_more_options]") }, buttons())
        model = watch(videoId = "playing", pending = "enqueue:v4")
        stage.settle()
        assertEquals(before, bounds("app.watch.video"))
        assertEquals(lines, titleLines(videos.map { it.title }))
        assertEquals((videos.size - 1) * 2, buttons().size)
    }

    @Test fun aQueuedVideoIsMovedAndRemovedFromTheRowAScreenReaderReads() {
        val queue = listOf("a", "b", "c").map { WatchItemModel(id = it, videoId = it, title = "$longTitle $it", byName = "Ada") }
        var model by mutableStateOf(watch(videoId = "v", queue = queue))
        stage.show { Column { AppWatchQueueRow(host, model, queue[1]) } }
        val row = stage.tagged("app.watch.queue.item")
        assertEquals(listOf("$longTitle b", "Ada"), row.config.getOrNull(SemanticsProperties.Text)?.map { it.text })
        assertEquals(listOf("[app_move_up]", "[app_move_down]", "[app_remove]"), actions(row))
        val before = row.boundsInRoot
        model = watch(videoId = "v", queue = queue, pending = "move:b")
        stage.settle()
        val moving = stage.tagged("app.watch.queue.item")
        assertEquals(before, moving.boundsInRoot)
        assertEquals(emptyList<String>(), actions(moving))
        assertEquals(emptyList<String>(), buttons())
        model = watch(videoId = "v", queue = queue, canControl = false)
        stage.settle()
        assertEquals(emptyList<String>(), buttons())
        assertNull(stage.find("app.watch.queue.playNow"))
    }

    @Test fun aRequestKeepsItsHeightWhileItIsAnswered() {
        val request = WatchRequestModel(id = "r1", videoId = "v1", title = longTitle, byId = "u1", byName = "Ada")
        var model by mutableStateOf(watch(videoId = "v"))
        stage.show { Column { AppWatchRequestRow(host, model, request) } }
        val before = stage.tagged("app.watch.request").boundsInRoot
        assertEquals(listOf("[app_watch_add_to_queue]", "[app_watch_decline]"), buttons())
        assertTrue(stage.tagged("app.watch.request.approve").boundsInRoot.height >= 48 * stage.density)
        for (answer in listOf("approve", "decline")) {
            model = watch(videoId = "v", pending = "$answer:r1")
            stage.settle()
            assertEquals(before, stage.tagged("app.watch.request").boundsInRoot)
            assertEquals(emptyList<String>(), buttons())
        }
    }

    @Test fun aNameOnTheWheelIsRemovedFromItsOwnRow() {
        val ada = WheelEntryModel(id = "e1", label = "Ada", number = 7)
        var model by mutableStateOf(wheel(listOf(ada)))
        stage.show { Column { AppWheelEntryRow(host, model, ada) } }
        val row = stage.tagged("app.wheel.entry")
        assertEquals(listOf("7", "Ada"), row.config.getOrNull(SemanticsProperties.Text)?.map { it.text })
        assertEquals(listOf("[app_remove]"), actions(row))
        val before = row.boundsInRoot
        model = wheel(listOf(ada), pending = "removeEntry:e1")
        stage.settle()
        val removing = stage.tagged("app.wheel.entry")
        assertEquals(before, removing.boundsInRoot)
        assertEquals(emptyList<String>(), actions(removing))
    }
}
