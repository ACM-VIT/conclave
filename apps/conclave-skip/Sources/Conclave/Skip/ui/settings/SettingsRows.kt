package conclave.module

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp

internal enum class SettingsItemKind { Header, Divider, Row, Card }

internal data class SettingsListItem(val key: String, val kind: SettingsItemKind, val section: SettingsSection, val row: SettingsRowID? = null)

internal fun settingsListItems(sections: List<SettingsRowSection>): List<SettingsListItem> {
    val items = mutableListOf<SettingsListItem>()
    for ((index, group) in sections.withIndex()) {
        if (SettingsCopy.sectionName(group.section) != null) {
            items.add(SettingsListItem("h:${group.id}", SettingsItemKind.Header, group.section))
        } else if (index > 0) {
            items.add(SettingsListItem("d:${group.id}", SettingsItemKind.Divider, group.section))
        }
        for (row in group.rows) {
            if (row == SettingsRowID.cameraFacing) items.add(SettingsListItem("c:preview", SettingsItemKind.Card, group.section))
            items.add(SettingsListItem("r:${row.rawValue}", SettingsItemKind.Row, group.section, row))
        }
    }
    return items
}

internal fun settingsRowIcon(row: SettingsRowID): ImageVector? = when (row) {
    SettingsRowID.microphone -> ConclaveIcons.MicFill0
    SettingsRowID.output -> ConclaveIcons.VolumeUpFill0
    SettingsRowID.camera -> ConclaveIcons.VideocamFill0
    SettingsRowID.screenSharing -> ConclaveIcons.PresentToAllFill0
    SettingsRowID.captions -> ConclaveIcons.ClosedCaptionFill0
    SettingsRowID.voiceMessages -> ConclaveIcons.GraphicEqFill0
    SettingsRowID.notifications -> ConclaveIcons.NotificationsFill0
    SettingsRowID.connection -> ConclaveIcons.WifiFill0
    SettingsRowID.account -> ConclaveIcons.AccountCircleFill0
    SettingsRowID.general -> ConclaveIcons.SettingsFill0
    SettingsRowID.hostControls -> ConclaveIcons.ShieldPersonFill0
    SettingsRowID.aiProviders -> ConclaveIcons.AutoAwesomeFill0
    else -> null
}

@Composable
internal fun SettingsRowList(
    route: SettingsRoute,
    settings: SettingsPresenter,
    roomAI: RoomAIPresenter?,
    reservation: PaddingValues,
    snackbar: SnackbarHostState,
    onPush: (String) -> Unit,
) {
    val layout = settings.layout
    val items = remember(layout, route) { settingsListItems(layout.sections(route).toList()) }
    var confirmSignOut by remember { mutableStateOf(false) }
    LazyColumn(Modifier.fillMaxSize().testTag("settings.${route.rawValue}"), contentPadding = reservation) {
        items(items, key = { it.key }, contentType = { it.kind }) { item ->
            when (item.kind) {
                SettingsItemKind.Header -> ConclaveSectionHeader(title = conclaveString(SettingsCopy.sectionName(item.section) ?: "set_title"),
                    identifier = "settings.header.${item.section.rawValue}")
                SettingsItemKind.Divider -> SettingsGroupDivider()
                SettingsItemKind.Card -> LivePreviewCard(settings, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                SettingsItemKind.Row -> {
                    val row = item.row ?: return@items
                    val next = SettingsRoutePolicy.rowRoute(row)
                    if (next == null) {
                        SettingsControlItem(settings, row, showsIcon = item.section != SettingsSection.plain) { confirmSignOut = true }
                    } else {
                        SettingsRouteItem(settings, roomAI, row, showsIcon = item.section != SettingsSection.plain) { onPush(next.rawValue) }
                    }
                }
            }
        }
    }
    SettingsFlipFailureSnackbar(settings, snackbar)
    DiagnosticsExportEffects(DiagnosticsExportPresenter.shared, snackbar)
    if (confirmSignOut) SettingsSignOutDialog(settings, onDismiss = { confirmSignOut = false })
}

@Composable
internal fun SettingsGroupDivider() {
    HorizontalDivider(Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun SettingsRouteItem(settings: SettingsPresenter, roomAI: RoomAIPresenter?, row: SettingsRowID, showsIcon: Boolean, onClick: () -> Unit) {
    SettingsNavItem(
        title = conclaveString(SettingsCopy.rowName(row)),
        supporting = settingsRowValue(settings, roomAI, row),
        identifier = "settings.row.${row.rawValue}",
        enabled = row != SettingsRowID.hostControls || !settings.general.isRecovering,
        icon = if (showsIcon) settingsRowIcon(row) else null,
        onClick = onClick,
    )
}

@Composable
private fun settingsRowValue(settings: SettingsPresenter, roomAI: RoomAIPresenter?, row: SettingsRowID): String? = when (row) {
    SettingsRowID.output -> {
        val route = settings.routeOwner.route
        if (route.routeName.isNotEmpty()) route.routeName else conclaveString(LobbyRouteRows.resourceName(route.routeKind.rawValue))
    }
    SettingsRowID.camera -> conclaveString(if (settings.video.cameraFacing == "back") "set_back" else "set_front")
    SettingsRowID.cameraQuality -> conclaveString(SettingsCopy.cameraPresetName(settings.video.effectiveCameraPreset))
    SettingsRowID.screenSharing -> conclaveString(SettingsCopy.screenSharePresetName(settings.video.screenSharePreset))
    SettingsRowID.voiceMessages -> settingsOnOff(settings.chat.playsVoiceMessages)
    SettingsRowID.connection -> conclaveString(SettingsCopy.connectionName(settings.general.connection))
    SettingsRowID.account -> settings.account.savedDisplayName.ifEmpty { null }
    SettingsRowID.hostControls -> if (settings.general.isRecovering) conclaveString("set_reconnecting") else null
    SettingsRowID.aiProviders -> if (roomAI != null && roomAI.isKnown) aiConnectedNames(roomAI.state) else null
    else -> null
}

@Composable
internal fun settingsOnOff(on: Boolean): String = conclaveString(if (on) "stg_on" else "stg_off")

@Composable
private fun SettingsControlItem(settings: SettingsPresenter, row: SettingsRowID, showsIcon: Boolean, onSignOut: () -> Unit) {
    val tag = "settings.row.${row.rawValue}"
    val title = conclaveString(SettingsCopy.rowName(row))
    when (row) {
        SettingsRowID.noiseSuppression -> SettingsNoiseSuppressionItem(settings)
        SettingsRowID.cameraFacing -> SettingsFacingItem(settings, tag)
        SettingsRowID.mirror -> {
            val video = settings.video
            SettingsSwitchItem(title, video.mirrorsSelfView, tag, enabled = !video.isAudioOnly) { settings.setMirrorsSelfView(it) }
        }
        SettingsRowID.dataSaver -> SettingsDataSaverItem(settings)
        SettingsRowID.captions -> SettingsSwitchItem(title, settings.chat.captionsOn, tag,
            icon = if (showsIcon) settingsRowIcon(row) else null) { settings.setCaptions(it) }
        SettingsRowID.captionStyle -> SettingsNavItem(title, null, tag) {
            NativeExternalHandoff.openSettings(Intent(Settings.ACTION_CAPTIONING_SETTINGS))
        }
        SettingsRowID.chatPreviews -> SettingsSwitchItem(title, settings.chat.showsChatPreviews, tag) { settings.setShowsChatPreviews(it) }
        SettingsRowID.knockSound -> SettingsSwitchItem(title, settings.general.knockSoundOn, tag) { settings.setKnockSound(it) }
        SettingsRowID.handSound -> SettingsSwitchItem(title, settings.general.handSoundOn, tag) { settings.setHandSound(it) }
        SettingsRowID.messageNotifications -> MessageNotificationsItem(tag)
        SettingsRowID.callNotification -> CallNotificationStatusItem(tag)
        SettingsRowID.appearance -> AppearanceSettingRow()
        SettingsRowID.alwaysShowControls ->
            SettingsSwitchItem(title, settings.general.alwaysShowControls, tag) { settings.setAlwaysShowControls(it) }
        SettingsRowID.openLinks -> SettingsOpenLinksItem(settings, tag)
        SettingsRowID.name_ -> SettingsNameItem(settings, tag)
        SettingsRowID.identity -> SettingsIdentityItem(settings, tag)
        SettingsRowID.signOut -> {
            val account = settings.account
            ListItem(
                headlineContent = { ConclaveText(title, line = "$tag.title", color = MaterialTheme.colorScheme.error) },
                supportingContent = if (account.signOutPending) { { ConclaveText(conclaveString("ds_in_progress"), line = "$tag.value") } } else null,
                colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
                modifier = Modifier.heightIn(min = 56.dp).testTag(tag).clickable(enabled = !account.signOutPending, role = Role.Button,
                    onClick = onSignOut),
            )
        }
        SettingsRowID.version -> {
            val context = LocalContext.current
            val version = remember { meetingDetailsVersionName(context) }
            ConclaveValueRow(title = title, value = version, identifier = tag)
        }
        SettingsRowID.crashReports -> SettingsSwitchItem(title, settings.general.shareCrashReports, tag) { settings.setShareCrashReports(it) }
        SettingsRowID.exportDiagnostics -> DiagnosticsExportItem(DiagnosticsExportPresenter.shared, tag)
        else -> Unit
    }
}

@Composable
internal fun SettingsNoiseSuppressionItem(settings: SettingsPresenter) {
    val audio = settings.audio
    val reason = SettingsCopy.reasonName(audio.noiseSuppressionReason)
    SettingsSwitchItem(conclaveString(SettingsCopy.rowName(SettingsRowID.noiseSuppression)), audio.noiseSuppressionOn,
        "settings.row.noiseSuppression", enabled = audio.noiseSuppression == SettingsCapability.available,
        note = if (reason != null) conclaveString(reason) else null) { settings.setNoiseSuppression(it) }
}

@Composable
internal fun SettingsDataSaverItem(settings: SettingsPresenter) {
    val video = settings.video
    SettingsSwitchItem(conclaveString(SettingsCopy.rowName(SettingsRowID.dataSaver)), video.dataSaverOn, "settings.row.dataSaver",
        enabled = !video.systemDataSaverOn,
        note = if (video.systemDataSaverOn) conclaveString("set_system_data_saver") else null) { settings.setDataSaver(it) }
}

@Composable
internal fun SettingsNavItem(
    title: String, supporting: String?, identifier: String, enabled: Boolean = true, icon: ImageVector? = null,
    valueColor: Color = Color.Unspecified, onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val off = scheme.onSurface.copy(alpha = ConclaveDisabledOpacity.android.toFloat())
    ListItem(
        headlineContent = { ConclaveText(title, line = "$identifier.title", color = if (enabled) scheme.onSurface else off) },
        supportingContent = if (supporting != null) { { ConclaveText(supporting, line = "$identifier.value", color = valueColor) } } else null,
        leadingContent = if (icon != null) {
            { Icon(icon, contentDescription = null, tint = if (enabled) scheme.onSurfaceVariant else off) }
        } else null,
        colors = ListItemDefaults.colors(containerColor = scheme.surface),
        modifier = Modifier.heightIn(min = 56.dp).testTag(identifier).clickable(enabled = enabled, role = Role.Button, onClick = onClick),
    )
}

@Composable
internal fun SettingsSwitchItem(
    title: String, checked: Boolean, identifier: String, enabled: Boolean = true, note: String? = null, icon: ImageVector? = null,
    onCheckedChange: (Boolean) -> Unit,
) {
    ListItem(
        headlineContent = { ConclaveText(title, line = "$identifier.title") },
        supportingContent = if (note != null) { { ConclaveText(note, line = "$identifier.note") } } else null,
        leadingContent = if (icon != null) {
            { Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }
        } else null,
        trailingContent = { Switch(checked = checked, onCheckedChange = null, enabled = enabled) },
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.heightIn(min = 56.dp).testTag(identifier)
            .conclaveSwitch(value = checked, enabled = enabled, onValueChange = onCheckedChange),
    )
}

@Composable
internal fun SettingsTestSoundItem(settings: SettingsPresenter, identifier: String) {
    val playing = settings.audio.speakerTest == SpeakerTestPhase.playing
    val playingText = conclaveString("set_playing")
    ListItem(
        headlineContent = { ConclaveText(conclaveString("set_play_test_sound"), line = "$identifier.title") },
        supportingContent = if (playing) { { ConclaveText(playingText, line = "$identifier.value") } } else null,
        trailingContent = if (playing) { { CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) } } else null,
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.heightIn(min = 56.dp).testTag(identifier)
            .semantics { if (playing) stateDescription = playingText }
            .clickable(enabled = !playing, role = Role.Button) { settings.playTestSound() },
    )
}

@Composable
private fun SettingsFacingItem(settings: SettingsPresenter, identifier: String) {
    val video = settings.video
    val haptics = rememberConclaveHaptics()
    val silent = remember { ConclaveGestureHaptics(view = null, debuggable = false) }
    val enabled = video.canFlipCamera && !video.isFlipInFlight
    val reason = SettingsCopy.reasonName(video.flipReason)
    val options = listOf(
        ConclaveSegmentModel(id = "front", title = conclaveString("set_front"), isEnabled = enabled),
        ConclaveSegmentModel(id = "back", title = conclaveString("set_back"), isEnabled = enabled),
    )
    ListItem(
        headlineContent = { ConclaveText(conclaveString("set_camera"), line = "$identifier.title") },
        supportingContent = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                ConclaveSegmentedRow(options = options, selectedId = video.cameraFacing, identifier = "$identifier.picker",
                    onSelect = { id ->
                        if (settings.setCameraFacing(front = id == "front") == ControlTapResult.dispatched) {
                            haptics.gesture(FeedbackKind.selectionChanged)
                        }
                    },
                    haptics = silent)
                if (reason != null) ConclaveText(conclaveString(reason), line = "$identifier.reason")
            }
        },
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.testTag(identifier),
    )
}

@Composable
private fun SettingsOpenLinksItem(settings: SettingsPresenter, identifier: String) {
    val general = settings.general
    val context = LocalContext.current
    SettingsNavItem(conclaveString("sys_links_title"), conclaveString(SettingsCopy.linkVerificationName(general.linkVerification)), identifier) {
        if (Build.VERSION.SDK_INT >= 31) {
            NativeExternalHandoff.openSettings(Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, Uri.parse("package:" + context.packageName)))
        }
    }
}

@Composable
private fun SettingsNameItem(settings: SettingsPresenter, identifier: String) {
    val account = settings.account
    val editor = settings.nameEditor
    if (editor == null) {
        ConclaveValueRow(title = conclaveString("set_name"), value = account.savedDisplayName, identifier = identifier)
        return
    }
    val context = LocalContext.current
    val draft = editor.draft
    val refusal = editor.refusal
    val phase = SettingsNamePolicy.status(isSaving = editor.isSaving, refusal = refusal, draft = draft,
        saved = account.savedDisplayName, hasEdited = settings.hasEditedName)
    val error = if (phase == NameSavePhase.failed) peopleRenameRefusalOf(context, refusal) else null
    val status = SettingsCopy.nameStatusName(phase)
    val reason = SettingsCopy.nameReasonName(account.nameReason)
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        ConclaveTextField(label = conclaveString("set_name"), value = draft, onValueChange = { settings.editDisplayName(it) },
            kind = ConclaveTextFieldKind.Name, identifier = identifier, error = error, enabled = account.canEditName,
            onSubmit = { settings.flushDisplayName() })
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (phase == NameSavePhase.saving) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
            if (status != null) {
                ConclaveText(conclaveString(status), line = "$identifier.status", style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            } else {
                Row(Modifier.weight(1f)) {}
            }
            ConclaveCharacterCounter(count = draft.length, limit = DisplayNamePolicy.limit, visibleFrom = DisplayNamePolicy.counterThreshold,
                identifier = "$identifier.counter")
        }
        if (reason != null) {
            ConclaveText(conclaveString(reason), line = "$identifier.reason", style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun SettingsIdentityItem(settings: SettingsPresenter, identifier: String) {
    val account = settings.account
    val provider = SettingsCopy.providerName(account.accountProvider)
    val headline = if (account.accountName.isNotEmpty()) account.accountName else account.accountEmail
    val lines = mutableListOf<String>()
    if (account.accountName.isNotEmpty() && account.accountEmail.isNotEmpty()) lines.add(account.accountEmail)
    if (provider != null) lines.add(conclaveString(provider))
    ListItem(
        headlineContent = { ConclaveText(headline, line = "$identifier.title") },
        supportingContent = if (lines.isNotEmpty()) { { ConclaveText(lines.joinToString("\n"), line = "$identifier.value") } } else null,
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.testTag(identifier).semantics(mergeDescendants = true) {},
    )
}

@Composable
private fun SettingsFlipFailureSnackbar(settings: SettingsPresenter, snackbar: SnackbarHostState) {
    val failed = settings.video.flipFailed
    val text = conclaveString("set_flip_failed")
    LaunchedEffect(failed) {
        if (failed) snackbar.showSnackbar(message = text)
    }
}

@Composable
private fun SettingsSignOutDialog(settings: SettingsPresenter, onDismiss: () -> Unit) {
    val account = settings.account
    ConclaveDialog(
        model = ConclaveDialogModel(kind = ConclaveDialogKind.confirmation, title = conclaveString("set_sign_out_title"),
            message = conclaveString(SettingsCopy.signOutMessageName(account.isHost)), confirmTitle = conclaveString("set_sign_out"),
            confirmRole = ConclaveDialogRole.destructive),
        identifier = "settings.signOut.dialog",
        onConfirm = {
            onDismiss()
            settings.signOut()
        },
        onDismiss = onDismiss,
    )
}
