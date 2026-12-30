package conclave.module

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

@Composable
private fun settingsLimits(limits: CameraLimitsModel): String =
    listOf(conclaveString(SettingsCopy.resolutionName(limits.resolution)), conclaveString("set_frame_rate", limits.frameRate)).joinToString(", ")

@Composable
internal fun SettingsCameraQualityPage(settings: SettingsPresenter, reservation: PaddingValues, onPush: (String) -> Unit) {
    val video = settings.video
    val haptics = rememberConclaveHaptics()
    val presets = video.presets.toList()
    val note = SettingsCopy.cameraQualityNoteName(video.dataSaverOn, video.qualityCappedByHost)
    LazyColumn(Modifier.fillMaxSize().testTag("settings.page.cameraQuality"), contentPadding = reservation) {
        groupedRows {
            row("presets", "radios") {
                GroupedRowStack(Modifier.selectableGroup().testTag("settings.quality.presets")) {
                    for (preset in presets) {
                        GroupedRadioRow(
                            title = conclaveString(SettingsCopy.cameraPresetName(preset)),
                            selected = preset == video.cameraPreset,
                            identifier = "settings.quality.$preset",
                            detail = SettingsCopy.cameraPresetDetailName(preset)?.let { conclaveString(it) } ?: settingsLimits(video.custom),
                            enabled = !video.dataSaverOn,
                        ) {
                            if (settings.setCameraPreset(preset) == ControlTapResult.dispatched) haptics.gesture(FeedbackKind.selectionChanged)
                        }
                    }
                }
            }
        }
        if (note != null) {
            item("footer", "footer") { GroupedRowFooter(text = conclaveString(note), identifier = "settings.quality.footer") }
        }
        if (video.cameraPreset == NativeCameraQualityPreset.custom.rawValue) {
            item("gap", "gap") { GroupedRowGap() }
            groupedRows {
                row("advanced", "nav") {
                    GroupedActionRow(conclaveString("set_advanced"), "settings.quality.advanced", enabled = !video.dataSaverOn,
                        onClick = { onPush(SettingsRoute.cameraAdvanced.rawValue) })
                }
            }
        }
    }
}

@Composable
internal fun SettingsShareQualityPage(settings: SettingsPresenter, reservation: PaddingValues, onPush: (String) -> Unit) {
    val video = settings.video
    val haptics = rememberConclaveHaptics()
    val presets = video.screenSharePresets.toList()
    LazyColumn(Modifier.fillMaxSize().testTag("settings.page.screenShareQuality"), contentPadding = reservation) {
        groupedRows {
            row("presets", "radios") {
                GroupedRowStack(Modifier.selectableGroup().testTag("settings.share.presets")) {
                    for (preset in presets) {
                        GroupedRadioRow(
                            title = conclaveString(SettingsCopy.screenSharePresetName(preset)),
                            selected = preset == video.screenSharePreset,
                            identifier = "settings.share.$preset",
                            detail = SettingsCopy.screenSharePresetDetailName(preset)?.let { conclaveString(it) }
                                ?: settingsLimits(video.screenShareCustom),
                        ) {
                            if (settings.setScreenSharePreset(preset) == ControlTapResult.dispatched) haptics.gesture(FeedbackKind.selectionChanged)
                        }
                    }
                }
            }
        }
        val isCustom = video.screenSharePreset == NativeScreenShareQualityPreset.custom.rawValue
        if (video.canShareDeviceAudio || isCustom) item("gap", "gap") { GroupedRowGap() }
        groupedRows {
            if (video.canShareDeviceAudio) {
                row("deviceAudio", "switch") {
                    GroupedSwitchRow(conclaveString("set_share_device_audio"), video.shareDeviceAudioOn, "settings.share.deviceAudio") {
                        settings.setShareDeviceAudio(it)
                    }
                }
            }
            if (isCustom) {
                row("advanced", "nav") {
                    GroupedActionRow(conclaveString("set_advanced"), "settings.share.advanced",
                        onClick = { onPush(SettingsRoute.screenShareAdvanced.rawValue) })
                }
            }
        }
    }
}

@Composable
internal fun SettingsAdvancedPage(settings: SettingsPresenter, reservation: PaddingValues, isScreenShare: Boolean) {
    val video = settings.video
    val limits = if (isScreenShare) video.screenShareCustom else video.custom
    var open by remember { mutableStateOf("") }
    val prefix = if (isScreenShare) "settings.page.screenShareAdvanced" else "settings.page.cameraAdvanced"
    LazyColumn(Modifier.fillMaxSize().testTag(prefix), contentPadding = reservation) {
        groupedRows {
            row("resolution", "nav") {
                GroupedActionRow(conclaveString(if (isScreenShare) "set_max_size" else "set_resolution"), "settings.advanced.resolution",
                    value = conclaveString(SettingsCopy.resolutionName(limits.resolution)), onClick = { open = "resolution" })
            }
            row("frameRate", "nav") {
                GroupedActionRow(conclaveString("set_frame_rate_title"), "settings.advanced.frameRate",
                    value = conclaveString("set_frame_rate", limits.frameRate), onClick = { open = "frameRate" })
            }
            row("optimize", "nav") {
                GroupedActionRow(conclaveString("set_optimize_for"), "settings.advanced.optimize",
                    value = conclaveString(settingsOptimizeName(limits.optimizeFor, isScreenShare)), onClick = { open = "optimize" })
            }
            row("pressure", "nav") {
                GroupedActionRow(conclaveString("set_under_pressure"), "settings.advanced.pressure",
                    value = conclaveString(SettingsCopy.underPressureName(limits.underPressure, isScreenShare)), onClick = { open = "pressure" })
            }
            row("bitrate", "nav") {
                GroupedActionRow(conclaveString("set_bitrate"), "settings.advanced.bitrate",
                    value = conclaveString("set_bitrate_value", limits.bitrateKbps), onClick = { open = "bitrate" })
            }
        }
        item("gap", "gap") { GroupedRowGap() }
        groupedRows {
            row("reset", "action") {
                GroupedActionRow(conclaveString("set_reset"), "settings.advanced.reset", titleColor = MaterialTheme.colorScheme.primary,
                    onClick = { if (isScreenShare) settings.restoreRecommendedScreenShare() else settings.restoreRecommendedQuality() })
            }
        }
    }
    val dismiss = { open = "" }
    when (open) {
        "resolution" -> {
            val options = limits.resolutions.toList().map { SettingsChoice(it, conclaveString(SettingsCopy.resolutionName(it))) }
            SettingsChoiceDialog(conclaveString(if (isScreenShare) "set_max_size" else "set_resolution"), options, limits.resolution,
                "settings.advanced.resolution.dialog", onSelect = { value ->
                    if (isScreenShare) settings.setScreenShareResolution(value) else settings.setCameraResolution(value)
                    dismiss()
                }, onDismiss = dismiss)
        }
        "frameRate" -> {
            val options = limits.frameRates.toList().map { SettingsChoice(it.toString(), conclaveString("set_frame_rate", it)) }
            SettingsChoiceDialog(conclaveString("set_frame_rate_title"), options, limits.frameRate.toString(),
                "settings.advanced.frameRate.dialog", onSelect = { value ->
                    val fps = value.toIntOrNull()
                    if (fps != null) {
                        if (isScreenShare) settings.setScreenShareFrameRate(fps) else settings.setCameraFrameRate(fps)
                    }
                    dismiss()
                }, onDismiss = dismiss)
        }
        "optimize" -> {
            val options = limits.optimizeOptions.toList().map { SettingsChoice(it, conclaveString(settingsOptimizeName(it, isScreenShare))) }
            SettingsChoiceDialog(conclaveString("set_optimize_for"), options, limits.optimizeFor,
                "settings.advanced.optimize.dialog", onSelect = { value ->
                    if (isScreenShare) settings.setScreenShareOptimizeFor(value) else settings.setCameraOptimizeFor(value)
                    dismiss()
                }, onDismiss = dismiss)
        }
        "pressure" -> {
            val options = limits.pressureOptions.toList().map { SettingsChoice(it, conclaveString(SettingsCopy.underPressureName(it, isScreenShare))) }
            SettingsChoiceDialog(conclaveString("set_under_pressure"), options, limits.underPressure,
                "settings.advanced.pressure.dialog", onSelect = { value ->
                    if (isScreenShare) settings.setScreenShareUnderPressure(value) else settings.setCameraUnderPressure(value)
                    dismiss()
                }, onDismiss = dismiss)
        }
        "bitrate" -> SettingsBitrateDialog(limits, onConfirm = { kbps ->
            if (isScreenShare) settings.setScreenShareBitrate(kbps) else settings.setCameraBitrate(kbps)
            dismiss()
        }, onDismiss = dismiss)
    }
}

private fun settingsOptimizeName(rawValue: String, isScreenShare: Boolean): String =
    if (isScreenShare) SettingsCopy.screenShareOptimizeName(rawValue) else SettingsCopy.cameraOptimizeName(rawValue)

internal data class SettingsChoice(val value: String, val title: String)

@Composable
internal fun SettingsChoiceDialog(
    title: String, options: List<SettingsChoice>, selected: String, identifier: String,
    onSelect: (String) -> Unit, onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { ConclaveText(title, line = "$identifier.title") },
        text = {
            Column(Modifier.selectableGroup().verticalScroll(rememberScrollState()).testTag(identifier)) {
                for (option in options) {
                    ListItem(
                        headlineContent = { ConclaveText(option.title, line = "$identifier.${option.value}") },
                        leadingContent = { RadioButton(selected = option.value == selected, onClick = null) },
                        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
                        modifier = Modifier.heightIn(min = 56.dp)
                            .selectable(selected = option.value == selected, role = Role.RadioButton, onClick = { onSelect(option.value) }),
                    )
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.testTag("$identifier.cancel")) {
                ConclaveText(conclaveString("ds_cancel"), line = "$identifier.cancel.title")
            }
        },
    )
}

@Composable
private fun SettingsBitrateDialog(limits: CameraLimitsModel, onConfirm: (Int) -> Unit, onDismiss: () -> Unit) {
    var value by remember { mutableFloatStateOf(limits.bitrateKbps.toFloat()) }
    var field by remember { mutableStateOf(limits.bitrateKbps.toString()) }
    val min = limits.minBitrateKbps.toFloat()
    val max = limits.maxBitrateKbps.toFloat()
    val step = limits.bitrateStepKbps
    val steps = if (step > 0) ((limits.maxBitrateKbps - limits.minBitrateKbps) / step - 1).coerceAtLeast(0) else 0
    val valueText = conclaveString("set_bitrate_value", value.toInt())
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { ConclaveText(conclaveString("set_bitrate"), line = "settings.advanced.bitrate.title") },
        text = {
            Column(Modifier.fillMaxWidth().testTag("settings.advanced.bitrate.dialog")) {
                Slider(
                    value = value,
                    onValueChange = { next ->
                        value = next
                        field = next.toInt().toString()
                    },
                    valueRange = min..max,
                    steps = steps,
                    modifier = Modifier.semantics { stateDescription = valueText },
                )
                OutlinedTextField(
                    value = field,
                    onValueChange = { next ->
                        val digits = next.filter { it.isDigit() }.take(5)
                        field = digits
                        val parsed = digits.toIntOrNull()
                        if (parsed != null) value = parsed.toFloat().coerceIn(min, max)
                    },
                    label = { ConclaveText(conclaveString("set_bitrate_kbps_label"), line = "settings.advanced.bitrate.field.label") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    textStyle = rememberTabular(MaterialTheme.typography.bodyLarge),
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("settings.advanced.bitrate.field"),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onConfirm(value.toInt()) }, modifier = Modifier.testTag("settings.advanced.bitrate.done")) {
                ConclaveText(conclaveString("set_done"), line = "settings.advanced.bitrate.done.title")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.testTag("settings.advanced.bitrate.cancel")) {
                ConclaveText(conclaveString("ds_cancel"), line = "settings.advanced.bitrate.cancel.title")
            }
        },
    )
}

@Composable
internal fun SettingsConnectionPage(settings: SettingsPresenter, reservation: PaddingValues) {
    val general = settings.general
    val stats = settings.stats
    DisposableEffect(stats) {

        stats.subscribe()
        onDispose { stats.unsubscribe() }
    }
    val scheme = MaterialTheme.colorScheme
    val ext = LocalConclaveExtendedColors.current
    val tint = when (general.connection) {
        ConnectionQualityLabel.good -> ext.success
        ConnectionQualityLabel.fair -> ext.warning
        ConnectionQualityLabel.poor, ConnectionQualityLabel.veryPoor -> scheme.error
        else -> scheme.onSurfaceVariant
    }
    val icon = when (general.connection) {
        ConnectionQualityLabel.good -> ConclaveIcons.CheckFill0
        ConnectionQualityLabel.fair -> ConclaveIcons.WarningFill1
        ConnectionQualityLabel.poor, ConnectionQualityLabel.veryPoor -> ConclaveIcons.SignalWifiBadFill0
        ConnectionQualityLabel.measuring -> ConclaveIcons.GraphicEqFill0
        ConnectionQualityLabel.unavailable -> ConclaveIcons.InfoFill0
    }
    LazyColumn(Modifier.fillMaxSize().testTag("settings.page.connection"), contentPadding = reservation) {
        groupedRows {
            row("quality", "status") {
                GroupedValueRow(conclaveString("set_quality"),
                    conclaveString(if (general.isRecovering) "set_reconnecting" else SettingsCopy.connectionName(general.connection)),
                    "settings.connection.quality", icon, tint)
            }
            row("dataSaver", "switch") { SettingsDataSaverItem(settings) }
        }
        item("details", "details") { SettingsConnectionDetails(stats) }
    }
}

@Composable
private fun SettingsConnectionDetails(stats: ConnectionStatsModel) {
    val values = stats.values
    if (values == ConnectionStatsValues.empty) return
    Column {
        GroupedRowHeader(title = conclaveString("set_details"), identifier = "settings.connection.details")
        GroupedRowGroup { SettingsConnectionStats(values) }
    }
}

@Composable
private fun SettingsConnectionStats(values: ConnectionStatsValues) {
    val latency = values.latencyMillis
    val loss = values.packetLossPercent
    val jitter = values.jitterMillis
    val video = values.videoBitrateKbps
    val audio = values.audioBitrateKbps
    val upload = values.uploadKbps
    val download = values.downloadKbps
    SettingsStatItem(conclaveString("set_latency"), if (latency != null) conclaveString("set_ms", latency) else null, "latency")
    SettingsStatItem(conclaveString("set_packet_loss"), if (loss != null) settingsPercent(loss) else null, "packetLoss")
    SettingsStatItem(conclaveString("set_jitter"), if (jitter != null) conclaveString("set_ms", jitter) else null, "jitter")
    SettingsStatItem(conclaveString("set_video_bitrate"), if (video != null) conclaveString("set_bitrate_value", video) else null, "videoBitrate")
    SettingsStatItem(conclaveString("set_video_codec"), if (values.videoCodec.isNotEmpty()) values.videoCodec else null, "videoCodec")
    SettingsStatItem(conclaveString("set_audio_bitrate"), if (audio != null) conclaveString("set_bitrate_value", audio) else null, "audioBitrate")
    SettingsStatItem(conclaveString("set_upload"), if (upload != null) conclaveString("set_bitrate_value", upload) else null, "upload")
    SettingsStatItem(conclaveString("set_download"), if (download != null) conclaveString("set_bitrate_value", download) else null, "download")
}

private fun settingsPercent(percent: Double): String {
    val format = java.text.NumberFormat.getPercentInstance()
    format.maximumFractionDigits = 1
    return format.format(percent / 100.0)
}

@Composable
private fun SettingsStatItem(title: String, value: String?, identifier: String) {
    if (value == null) return
    GroupedRow(Modifier.testTag("settings.connection.$identifier"), trailing = {
        ConclaveText(value, line = "settings.connection.$identifier.value",
            style = rememberTabular(MaterialTheme.typography.bodyMedium), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }) { GroupedRowText(title, "settings.connection.$identifier") }
}
