package conclave.module

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp

@Composable
internal fun SettingsOutputPage(settings: SettingsPresenter, reservation: PaddingValues) {
    val owner = settings.routeOwner
    val route = owner.route
    val haptics = rememberConclaveHaptics()
    val view = LocalView.current
    val rows = mutableListOf<ConclaveAudioRouteRow>()
    for (option in route.options) {
        val name = if (option.name.isNotEmpty()) option.name else conclaveString(LobbyRouteRows.resourceName(option.kind.rawValue))
        val pending = route.phase == RouteSwitchPhase.switching && option.id == route.pendingId
        rows.add(ConclaveAudioRouteRow(id = option.id, kind = option.kind.rawValue, name = name,
            selected = option.id == route.currentId && !pending, pending = pending))
    }
    val switching = conclaveString("ds_in_progress")
    LazyColumn(Modifier.fillMaxSize().testTag("settings.page.output"), contentPadding = reservation) {
        groupedRows {
            row("routes", "routes") {
                SettingsRouteRows(rows, switching) { id ->
                    if (settings.requestRoute(id = id) == ControlTapResult.dispatched) {
                        haptics.gesture(FeedbackKind.selectionChanged)
                        val chosen = rows.firstOrNull { it.id == id }
                        if (chosen != null) {
                            @Suppress("DEPRECATION")
                            view.announceForAccessibility(chosen.name)
                        }
                    }
                }
            }
        }
        item(key = "gap", contentType = "gap") { GroupedRowGap() }
        groupedRows { row("testSound", "action") { SettingsTestSoundItem(settings) } }
    }
}

private fun settingsRouteIcon(kind: String): ImageVector = when (kind) {
    "receiver" -> ConclaveIcons.PhoneInTalkFill1
    "wired" -> ConclaveIcons.HeadphonesFill1
    "speaker" -> ConclaveIcons.VolumeUpFill1
    else -> conclaveRouteIcon(kind)
}

@Composable
private fun SettingsRouteRows(rows: List<ConclaveAudioRouteRow>, switching: String, onSelect: (String) -> Unit) {
    GroupedRowStack(Modifier.testTag("settings.output.routes").selectableGroup()) {
        for (row in rows) {
            key(row.id) {
                val identifier = "settings.output.routes.${row.id}"
                GroupedRow(
                    Modifier.testTag(identifier).selectable(selected = row.selected, role = Role.RadioButton, onClick = { onSelect(row.id) })
                        .semantics { if (row.pending) stateDescription = switching },
                    leading = { GroupedRowIcon(settingsRouteIcon(row.kind)) },
                    trailing = {
                        Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
                            if (row.pending) GroupedRowSpinner(shown = true) else RadioButton(selected = row.selected, onClick = null)
                        }
                    },
                ) { GroupedRowText(row.name, identifier) }
            }
        }
    }
}

@Composable
private fun SettingsTestSoundItem(settings: SettingsPresenter) {
    val playing = settings.audio.speakerTest == SpeakerTestPhase.playing
    GroupedActionRow(conclaveString("set_play_test_sound"), "settings.output.testSound", onClick = { settings.playTestSound() },
        icon = if (playing) ConclaveIcons.VolumeUpFill1 else ConclaveIcons.PlayArrowFill1, pending = playing,
        pendingState = conclaveString("set_playing"))
}

@Composable
internal fun SettingsMicrophonePage(settings: SettingsPresenter, reservation: PaddingValues) {
    DisposableEffect(Unit) {
        settings.startMicTest()
        onDispose { settings.stopMicTest() }
    }
    val audio = settings.audio
    LazyColumn(Modifier.fillMaxSize().testTag("settings.page.microphone"), contentPadding = reservation) {
        groupedRows { row("noiseSuppression", "switch") { SettingsNoiseSuppressionItem(settings) } }
        item(key = "gap", contentType = "gap") { GroupedRowGap() }
        groupedRows {
            row("level", "level") { SettingsMicTestItem(settings, audio) }
            if (audio.canRecordMicTest) row("record", "action") { SettingsRecordReplayItem(settings, audio) }
        }
    }
}

@Composable
private fun SettingsMicTestItem(settings: SettingsPresenter, audio: SettingsAudio) {
    val title = MaterialTheme.typography.bodyLarge
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    when {
        audio.micPhase == MicTestPhase.recording -> GroupedRow(leading = { GroupedRowIcon(ConclaveIcons.GraphicEqFill0) },
            trailing = { SettingsLevelMeter(settings.micLevel.segments, Modifier.width(100.dp)) }) {
            ConclaveText(conclaveString("set_keep_speaking", audio.recordingSecondsLeft), line = "settings.mic.countdown", style = title)
            ConclaveText(conclaveString("set_mic_paused_recording"), line = "settings.mic.paused",
                style = MaterialTheme.typography.bodyMedium, color = quiet)
        }
        audio.micPhase == MicTestPhase.unavailable -> GroupedRow(leading = { GroupedRowIcon(ConclaveIcons.MicOffFill1) }) {
            ConclaveText(conclaveString(if (audio.micTestReason == SettingsReason.permissionDenied) "set_mic_permission_off"
                else "set_mic_unavailable"), line = "settings.mic.failure", style = title)
        }
        audio.isMuted -> GroupedRow(Modifier.testTag("settings.mic.level"), leading = { GroupedRowIcon(ConclaveIcons.MicOffFill1) }) {
            ConclaveText(conclaveString("set_unmute_to_test"), line = "settings.mic.unmuteToTest", style = title, color = quiet)
        }
        audio.micPhase == MicTestPhase.starting -> GroupedRow(Modifier.testTag("settings.mic.level"),
            leading = { GroupedRowIcon(ConclaveIcons.GraphicEqFill0) }, trailing = { GroupedRowSpinner(shown = true) }) {
            ConclaveText(conclaveString("set_mic_starting"), line = "settings.mic.starting", style = title)
        }
        else -> SettingsMicLevelItem(settings.micLevel)
    }
}

@Composable
private fun SettingsMicLevelItem(meter: MicLevelMeter) {
    val segments = meter.segments
    val title = conclaveString("set_speak_to_test")
    val state = conclaveString("set_level_state", segments, MicLevelPolicy.segmentCount)
    GroupedRow(
        Modifier.testTag("settings.mic.level").clearAndSetSemantics {
            contentDescription = title
            stateDescription = state
        },
        leading = { GroupedRowIcon(ConclaveIcons.GraphicEqFill0) },
        trailing = { SettingsLevelMeter(segments, Modifier.width(120.dp)) },
    ) { GroupedRowText(title, "settings.mic.level") }
}

@Composable
internal fun SettingsLevelMeter(segments: Int, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    Row(modifier.height(12.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        for (index in 0 until MicLevelPolicy.segmentCount) {
            Box(
                Modifier.weight(1f).height(12.dp).clip(RoundedCornerShape(2.dp))
                    .background(if (index < segments) scheme.onSurface else scheme.outlineVariant),
            )
        }
    }
}

@Composable
private fun SettingsRecordReplayItem(settings: SettingsPresenter, audio: SettingsAudio) {
    val busy = audio.micPhase == MicTestPhase.recording || audio.micPhase == MicTestPhase.replaying
    val phaseName = SettingsCopy.micPhaseName(audio.micPhase)
    val title = when (audio.micPhase) {
        MicTestPhase.unavailable -> "set_mic_test_retry"
        MicTestPhase.recording -> "set_stop"
        MicTestPhase.replaying -> "set_stop_playback"
        else -> "set_record_replay"
    }
    val state = if (busy && phaseName != null) conclaveString(phaseName) else null
    GroupedActionRow(conclaveString(title), "settings.mic.recordReplay", icon = if (busy) ConclaveIcons.StopFill1 else ConclaveIcons.MicFill1,
        modifier = Modifier.semantics { if (state != null) stateDescription = state },
        onClick = { if (busy) settings.micSampleFinished() else settings.recordMicSample() })
}
