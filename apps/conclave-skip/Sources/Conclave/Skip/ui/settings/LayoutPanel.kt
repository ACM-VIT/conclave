package conclave.module

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.util.Locale
import kotlin.math.roundToInt

@Composable
internal fun LayoutPage(
    layout: LayoutPanelPresenter,
    variant: InCallPageVariant,
    appearance: PanelAppearance,
    miniTile: CallMiniTileModel?,
    onClose: () -> Unit,
    onMounted: () -> Unit,
    onDisposed: () -> Unit,
    miniTileVideo: (@Composable () -> Unit)? = null,
) {
    val title = conclaveString("lay_title")
    if (variant == InCallPageVariant.Sheet) {

        DisposableEffect(Unit) {
            onMounted()
            onDispose { onDisposed() }
        }
        Column(Modifier.fillMaxWidth().testTag("layout.sheet").semantics { paneTitle = title }) {
            Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 24.dp), contentAlignment = Alignment.CenterStart) {
                ConclaveText(title, line = "layout.title", style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.testTag("panel.title").semantics { heading() })
            }
            LayoutList(layout, PaddingValues(bottom = 16.dp))
        }
        return
    }
    InCallPage(
        title = title,
        variant = variant,
        appearance = appearance,
        hasComposer = false,
        miniTile = miniTile,
        onClose = onClose,
        onMounted = onMounted,
        onDisposed = onDisposed,
        miniTileVideo = miniTileVideo,
        contentMode = InCallPageContent.lazyList,
        largeTitle = true,
    ) { reservation ->
        LayoutList(layout, reservation)
    }
}

internal data class LayoutRadioOption(val id: String, val title: String, val detail: String?, val enabled: Boolean)

@Composable
internal fun LayoutList(layout: LayoutPanelPresenter, contentPadding: PaddingValues) {
    val snapshot = layout.snapshot
    val haptics = rememberConclaveHaptics()
    val pinnedDetail = conclaveString("lay_auto_pinned")

    val modes = mutableListOf<LayoutRadioOption>()
    for (mode in snapshot.modes) {
        val reason = LayoutCopy.reasonName(mode.reason)
        modes.add(LayoutRadioOption(
            id = mode.id,
            title = conclaveString(LayoutCopy.modeName(mode.id)),
            detail = if (reason != null) conclaveString(reason) else if (mode.id == "auto" && snapshot.isPinActive) pinnedDetail else null,
            enabled = mode.isEnabled,
        ))
    }
    val selfModes = mutableListOf<LayoutRadioOption>()
    for (id in LayoutPanelPolicy.selfModeIds) {
        selfModes.add(LayoutRadioOption(id = id, title = conclaveString(LayoutCopy.selfModeName(id)), detail = null, enabled = true))
    }
    val corners = mutableListOf<LayoutRadioOption>()
    for (id in LayoutPanelPolicy.cornerIds) {
        corners.add(LayoutRadioOption(id = id, title = conclaveString(LayoutCopy.cornerName(id)), detail = null, enabled = true))
    }
    val onlyYou = conclaveString("lay_only_you")
    val phoneCap = if (snapshot.phoneCap > 0) conclavePlural("lay_phone_tile_cap", snapshot.phoneCap, snapshot.phoneCap) else null
    val speakingPinned = conclaveString("lay_speaking_pinned")
    val selfViewTitle = conclaveString("lay_self_view")
    val positionTitle = conclaveString("lay_position")
    LazyColumn(Modifier.fillMaxSize().testTag("layout.list"), contentPadding = contentPadding) {
        groupedRows {
            row("modes", "radios") {
                LayoutRadioRows(modes, snapshot.mode, "layout.mode") { id ->
                    if (layout.setViewMode(id) == ControlTapResult.dispatched) haptics.gesture(FeedbackKind.selectionChanged)
                }
            }
            row("maxTiles", "slider") { LayoutMaxTilesItem(layout, snapshot.maxTiles, snapshot.phoneCap) }
        }
        item("footers", "footer") {
            Column {
                GroupedRowFooter(onlyYou, "layout.footer.onlyYou")
                if (phoneCap != null) GroupedRowFooter(phoneCap, "layout.footer.phoneCap")
                GroupedRowFooter(speakingPinned, "layout.footer.speaking")
            }
        }
        groupedRows {
            row("hideVideoOff", "switch") {
                GroupedSwitchRow(conclaveString("lay_hide_video_off"), snapshot.hideTilesWithoutVideo, "layout.hideVideoOff") { on ->
                    layout.setHideTilesWithoutVideo(on)
                }
            }
        }
        item("h:selfView", "header") { GroupedRowHeader(selfViewTitle, "layout.selfView.header") }
        groupedRows {
            row("selfView", "radios") {
                LayoutRadioRows(selfModes, snapshot.selfMode, "layout.selfMode") { id ->
                    if (layout.setSelfViewMode(id) == ControlTapResult.dispatched) haptics.gesture(FeedbackKind.selectionChanged)
                }
            }
        }
        if (snapshot.showsPosition) {
            item("h:position", "header") { GroupedRowHeader(positionTitle, "layout.position.header") }
            groupedRows {
                row("position", "radios") {
                    LayoutRadioRows(corners, snapshot.selfCorner, "layout.position") { id ->
                        if (layout.setSelfViewCorner(id) == ControlTapResult.dispatched) haptics.gesture(FeedbackKind.selectionChanged)
                    }
                }
            }
        }
        item("gap", "gap") { GroupedRowGap() }
        groupedRows {
            row("audioOnly", "switch") {
                GroupedSwitchRow(conclaveString("lay_audio_only"), snapshot.isAudioOnly, "layout.audioOnly",
                    note = conclaveString("lay_audio_only_detail")) { on -> layout.setAudioOnly(on) }
            }
        }
    }
}

@Composable
private fun LayoutRadioRows(options: List<LayoutRadioOption>, selectedId: String, identifier: String, onSelect: (String) -> Unit) {
    GroupedRowStack(Modifier.testTag(identifier).selectableGroup()) {
        for (option in options) {
            GroupedRadioRow(option.title, option.id == selectedId, "$identifier.${option.id}", option.detail, option.enabled) { onSelect(option.id) }
        }
    }
}

@Composable
private fun LayoutMaxTilesItem(layout: LayoutPanelPresenter, stored: Int, phoneCap: Int) {
    val value = LayoutPanelPolicy.shownTiles(stored, phoneCap = phoneCap)
    val upper = LayoutPanelPolicy.tileUpperBound(phoneCap = phoneCap)
    val title = conclaveString("lay_max_tiles")
    GroupedRow(Modifier.testTag("layout.maxTiles")) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            ConclaveText(title, line = "layout.maxTiles.title", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            ConclaveText(String.format(Locale.getDefault(), "%d", value), line = "layout.maxTiles.value",
                style = rememberTabular(MaterialTheme.typography.bodyLarge))
        }
        Slider(
            value = value.toFloat(),
            onValueChange = { raw ->
                val next = raw.roundToInt()
                if (next != value) layout.setMaxTiles(next)
            },
            valueRange = LayoutPanelPolicy.minimumTiles.toFloat()..upper.toFloat(),
            steps = LayoutPanelPolicy.stepCount(phoneCap = phoneCap),
            modifier = Modifier.testTag("layout.maxTiles.slider").semantics { contentDescription = title },
        )
    }
}

internal object LayoutCopy {
    fun modeName(id: String): String = when (id) {
        "tiled" -> "lay_tiled"
        "spotlight" -> "lay_spotlight"
        "sidebar" -> "lay_sidebar"
        else -> "lay_auto"
    }

    fun selfModeName(id: String): String = when (id) {
        "tile" -> "lay_self_tile"
        "floating" -> "lay_self_floating"
        "minimized" -> "lay_self_minimized"
        else -> "lay_self_auto"
    }

    fun cornerName(id: String): String = when (id) {
        "top-left" -> "lay_top_left"
        "top-right" -> "lay_top_right"
        "bottom-left" -> "lay_bottom_left"
        else -> "lay_bottom_right"
    }

    fun reasonName(raw: String): String? = when (LayoutModeReason.init(rawValue = raw) ?: LayoutModeReason.none) {
        LayoutModeReason.none -> null
        LayoutModeReason.attendee -> "lay_reason_attendee"
    }
}
