package conclave.module

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.roundToInt

internal object StageCanvasMetrics {

    const val TOP_RESERVE_DP = 60.0

    const val BAR_RESERVE_DP = 76.0

    const val PANEL_FOOT_DP = BAR_RESERVE_DP + 12.0

    const val MEDIUM_WIDTH_DP = 600.0
    const val EXPANDED_WIDTH_DP = 840.0
    const val MEDIUM_HEIGHT_DP = 480.0
}

internal fun stageViewportFrom(
    width: Double, height: Double, top: Double, bottom: Double, leading: Double, trailing: Double, controlsStay: Boolean = true,
): StageViewport {
    val widthClass = when {
        width < StageCanvasMetrics.MEDIUM_WIDTH_DP -> StageSizeClass.compact
        width < StageCanvasMetrics.EXPANDED_WIDTH_DP -> StageSizeClass.medium
        else -> StageSizeClass.expanded
    }
    val heightClass = if (height < StageCanvasMetrics.MEDIUM_HEIGHT_DP) StageSizeClass.compact else StageSizeClass.medium
    return StageViewport(
        width = width,
        height = height,
        insetTop = top + StageCanvasMetrics.TOP_RESERVE_DP,
        insetBottom = bottom + StageCanvasMetrics.BAR_RESERVE_DP,
        insetLeading = leading,
        insetTrailing = trailing,
        widthClass = widthClass,
        heightClass = heightClass,

        placement = StageChromePlacement.bottomBar,
        passingControls = StageViewportPolicy.passingControls(
            StageChromeInsets(top = StageCanvasMetrics.TOP_RESERVE_DP, bottom = StageCanvasMetrics.BAR_RESERVE_DP, leading = 0.0, trailing = 0.0),
            heightClass = heightClass, controlsStay = controlsStay),
    )
}

private class FloatedSize {
    var width = 0.0
    var height = 0.0
}

@Composable
internal fun StageCanvas(stage: StagePresenter, renderers: StageRenderers, chrome: StageChromeVisibilityState, modifier: Modifier = Modifier) {
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val showsBrowserPage = stage.layout.activityKind == ActivityKind.browser.rawValue &&
        LocalActivitySession.current?.browserPage?.model?.isActive == true
    val insets = if (showsBrowserPage) WindowInsets.safeDrawing.exclude(WindowInsets.ime) else WindowInsets.safeDrawing
    val accessibility = rememberSystemAccessibility().state()
    BoxWithConstraints(modifier.fillMaxSize()) {
        val scale = density.density.toDouble()
        val left = insets.getLeft(density, direction) / scale
        val right = insets.getRight(density, direction) / scale
        val viewport = stageViewportFrom(
            width = maxWidth.value.toDouble(),
            height = maxHeight.value.toDouble(),
            top = insets.getTop(density) / scale,
            bottom = insets.getBottom(density) / scale,
            leading = if (direction == LayoutDirection.Ltr) left else right,
            trailing = if (direction == LayoutDirection.Ltr) right else left,
            controlsStay = stage.controlsStay || accessibility.isScreenReaderRunning,
        )

        val inPip = PipController.inPipMode
        val shown = stage.pip.shown
        val next = stage.pip.next
        val isGroup = stage.pip.isGroup
        val shownRatio = if (inPip) { stage.frameSizes.revision; stage.frameSizes.size(shown.slotId).ratio } else 0.0

        val floated = remember { FloatedSize() }
        SideEffect {
            if (inPip) {
                floated.width = viewport.width
                floated.height = viewport.height
            } else if (viewport.width != floated.width || viewport.height != floated.height) {
                stage.setViewport(viewport)
            }
        }
        val snapshot = stage.layout
        val slots = remember(snapshot, inPip, shown, next) {
            if (inPip) PipStageLayoutPolicy.slots(snapshot.slots, shown = shown, next = next) else snapshot.slots
        }
        val stageViewport = if (inPip) stage.viewport else viewport
        val frames = remember(snapshot, viewport, stageViewport, inPip, shown, next, isGroup, shownRatio) {
            val stageFrames = StageLayoutPolicy.frames(viewport = stageViewport, kind = snapshot.kind, slots = snapshot.slots,
                selfCorner = snapshot.selfCorner)
            if (inPip) {
                PipStageLayoutPolicy.frames(shown = shown, next = next, slots = slots, stageFrames = stageFrames, isGroup = isGroup,
                    shownRatio = shownRatio, width = maxWidth.value.toDouble(), height = maxHeight.value.toDouble())
            } else {
                stageFrames
            }
        }
        if (inPip) PipNextPicture(stage)
        val seeds = remember(snapshot) { snapshot.overflowSeeds.toList() }
        Layout(
            modifier = Modifier.fillMaxSize().pointerInput(Unit) {

                detectTapGestures(onTap = {
                    stage.stageTapped()
                    chrome.send(ChromeVisibilityEvent.tap)
                })
            },
            content = {

                CompositionLocalProvider(LocalStageChromeVisibility provides chrome, LocalStageViewport provides viewport) {
                    for (slot in slots) {
                        key(slot.id) {
                            StageCanvasSlot(slot, stage, renderers, snapshot.overflowCount, seeds, viewport, inPip, Modifier.layoutId(slot.id))
                        }
                    }
                }
            },
        ) { measurables, constraints ->
            val placeables = measurables.map { measurable ->
                val id = measurable.layoutId as? String ?: ""
                val frame = StageLayoutPolicy.find(id, frames)
                val widthPx = if (frame != null) (frame.width * scale).roundToInt().coerceAtLeast(0) else 0
                val heightPx = if (frame != null) (frame.height * scale).roundToInt().coerceAtLeast(0) else 0
                Pair(frame, measurable.measure(Constraints.fixed(widthPx, heightPx)))
            }
            layout(constraints.maxWidth, constraints.maxHeight) {
                for (entry in placeables) {
                    val frame = entry.first
                    val x = if (frame != null) (frame.x * scale).roundToInt() else 0
                    val y = if (frame != null) (frame.y * scale).roundToInt() else 0
                    entry.second.placeRelative(x, y)
                }
            }
        }
    }
}

@Composable
private fun StageCanvasSlot(
    slot: StageSlot, stage: StagePresenter, renderers: StageRenderers, overflowCount: Int, seeds: List<String>, viewport: StageViewport,
    inPip: Boolean, modifier: Modifier,
) {
    val alone = stage.alone
    if (alone != null && alone.slotId == slot.id && !inPip) {
        StageAloneIdentity(alone, viewport, modifier)
    } else {
        SlotView(slot, stage, renderers, overflowCount, seeds, modifier)
    }
}
