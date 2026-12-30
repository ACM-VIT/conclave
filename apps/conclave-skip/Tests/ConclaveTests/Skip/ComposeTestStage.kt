package conclave.module

import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Recomposer
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.AndroidUiFrameClock
import androidx.compose.ui.platform.InfiniteAnimationPolicy
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.dp
import java.time.Duration
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf

private object StillSpinners : InfiniteAnimationPolicy {
    override suspend fun <R> onInfiniteOperation(block: suspend () -> R): R = awaitCancellation()
}

internal class ComposeTestStage {
    private val stops = mutableListOf<() -> Unit>()
    val activity: ComponentActivity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    val density: Float = activity.resources.displayMetrics.density

    fun show(content: @Composable () -> Unit) {
        activity.setContent(runtime()) { MaterialTheme { Box(Modifier.requiredSize(360.dp, 640.dp)) { content() } } }
        settle()
    }

    fun close() {
        activity.finish()
        stops.forEach { it() }
    }

    fun settle() {
        repeat(8) {
            Snapshot.sendApplyNotifications()
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
            roots(activity.window.decorView).forEach { if (it.hasPendingMeasureOrLayout) it.measureAndLayoutForTest() }
        }
    }

    fun nodes(merged: Boolean = true): List<SemanticsNode> {
        fun descend(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap { descend(it) }
        return roots(activity.window.decorView).flatMap {
            descend(if (merged) it.semanticsOwner.rootSemanticsNode else it.semanticsOwner.unmergedRootSemanticsNode)
        }
    }

    fun find(tag: String): SemanticsNode? = nodes().firstOrNull { it.config.getOrNull(SemanticsProperties.TestTag) == tag }

    fun tagged(tag: String): SemanticsNode = find(tag) ?: error("Missing semantics tag: $tag")

    fun press(node: SemanticsNode) {
        node.config.getOrNull(SemanticsActions.OnClick)!!.action!!.invoke()
    }

    private fun runtime(): Recomposer {
        val context = Dispatchers.Main + AndroidUiFrameClock(Choreographer.getInstance()) + StillSpinners
        val recomposer = Recomposer(context)
        val scope = CoroutineScope(context)
        scope.launch(start = CoroutineStart.UNDISPATCHED) { recomposer.runRecomposeAndApplyChanges() }
        val handler = Handler(Looper.getMainLooper())
        var pending = false
        val observer = Snapshot.registerGlobalWriteObserver {
            if (!pending) {
                pending = true
                handler.post { pending = false; Snapshot.sendApplyNotifications() }
            }
        }
        stops.add { observer.dispose(); recomposer.cancel(); scope.cancel() }
        return recomposer
    }

    private fun roots(view: View): List<ViewRootForTest> {
        val found = mutableListOf<ViewRootForTest>()
        if (view is ViewRootForTest) found.add(view)
        if (view is ViewGroup) for (index in 0 until view.childCount) found.addAll(roots(view.getChildAt(index)))
        return found
    }
}
