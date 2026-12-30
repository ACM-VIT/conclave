package conclave.module

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

internal enum class SettingsItemKind { Header, Gap, Row, Card }

internal data class SettingsListItem(val key: String, val kind: SettingsItemKind, val section: SettingsSection, val row: SettingsRowID? = null)

internal fun settingsListItems(sections: List<SettingsRowSection>): List<SettingsListItem> {
    val items = mutableListOf<SettingsListItem>()
    for ((index, group) in sections.withIndex()) {
        if (SettingsCopy.sectionName(group.section) != null) {
            items.add(SettingsListItem("h:${group.id}", SettingsItemKind.Header, group.section))
        } else if (index > 0) {
            items.add(SettingsListItem("d:${group.id}", SettingsItemKind.Gap, group.section))
        }
        for (row in group.rows) {
            if (row == SettingsRowID.cameraFacing) items.add(SettingsListItem("c:preview", SettingsItemKind.Card, group.section))
            items.add(SettingsListItem("r:${row.rawValue}", SettingsItemKind.Row, group.section, row))
        }
    }
    return items
}

internal fun settingsRowIcon(row: SettingsRowID): ImageVector? = when (row) {
    SettingsRowID.microphone -> ConclaveIcons.MicFill1
    SettingsRowID.output -> ConclaveIcons.VolumeUpFill1
    SettingsRowID.camera -> ConclaveIcons.VideocamFill1
    SettingsRowID.screenSharing -> ConclaveIcons.PresentToAllFill1
    SettingsRowID.captions -> ConclaveIcons.ClosedCaptionFill1
    SettingsRowID.voiceMessages -> ConclaveIcons.GraphicEqFill0
    SettingsRowID.notifications -> ConclaveIcons.NotificationsFill1
    SettingsRowID.connection -> ConclaveIcons.WifiFill0
    SettingsRowID.account, SettingsRowID.identity -> ConclaveIcons.AccountCircleFill1
    SettingsRowID.general -> ConclaveIcons.SettingsFill1
    SettingsRowID.hostControls -> ConclaveIcons.ShieldPersonFill1
    SettingsRowID.aiProviders -> ConclaveIcons.AutoAwesomeFill1
    SettingsRowID.noiseSuppression -> ConclaveIcons.NoiseControlOnFill1
    SettingsRowID.cameraFacing -> ConclaveIcons.CameraswitchFill1
    SettingsRowID.mirror -> ConclaveIcons.FlipFill1
    SettingsRowID.cameraQuality -> ConclaveIcons.HighQualityFill1
    SettingsRowID.dataSaver -> ConclaveIcons.DataSaverOnFill1
    SettingsRowID.messageNotifications -> ConclaveIcons.MailFill1
    SettingsRowID.callNotification -> ConclaveIcons.CallFill1
    SettingsRowID.chatPreviews -> ConclaveIcons.ChatBubbleFill1
    SettingsRowID.knockSound -> ConclaveIcons.DoorbellFill1
    SettingsRowID.handSound -> ConclaveIcons.FrontHandFill1
    SettingsRowID.appearance -> ConclaveIcons.ContrastFill1
    SettingsRowID.alwaysShowControls -> ConclaveIcons.TouchAppFill1
    SettingsRowID.captionStyle -> ConclaveIcons.SubtitlesFill1
    SettingsRowID.openLinks -> ConclaveIcons.LinkFill0
    SettingsRowID.crashReports -> ConclaveIcons.BugReportFill1
    SettingsRowID.exportDiagnostics -> ConclaveIcons.ShareFill0
    SettingsRowID.terms -> legalPageIcon(LegalPage.terms)
    SettingsRowID.privacy -> legalPageIcon(LegalPage.privacy)
    SettingsRowID.support -> legalPageIcon(LegalPage.support)
    SettingsRowID.version -> ConclaveIcons.InfoFill1
    SettingsRowID.signOut -> ConclaveIcons.LogoutFill1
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
    val editsName = settings.nameEditor != null
    var confirmSignOut by remember { mutableStateOf(false) }
    LazyColumn(Modifier.fillMaxSize().testTag("settings.${route.rawValue}"), contentPadding = reservation) {
        groupedItems(items, key = { it.key }, contentType = { it.kind },
            isRow = { it.kind == SettingsItemKind.Row && !(it.row == SettingsRowID.name_ && editsName) }) { item ->
            when (item.kind) {
                SettingsItemKind.Header -> GroupedRowHeader(title = conclaveString(SettingsCopy.sectionName(item.section) ?: "set_title"),
                    identifier = "settings.header.${item.section.rawValue}", opensPage = item == items.first())
                SettingsItemKind.Gap -> GroupedRowGap()
                SettingsItemKind.Card -> LivePreviewCard(settings, Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp))
                SettingsItemKind.Row -> {
                    val row = item.row ?: return@groupedItems
                    val next = SettingsRoutePolicy.rowRoute(row)
                    if (next == null) SettingsControlItem(settings, row) { confirmSignOut = true }
                    else SettingsRouteItem(settings, roomAI, row) { onPush(next.rawValue) }
                }
            }
        }
    }
    SettingsFlipFailureSnackbar(settings, snackbar)
    DiagnosticsExportEffects(DiagnosticsExportPresenter.shared, snackbar)
    if (confirmSignOut) SettingsSignOutDialog(settings, onDismiss = { confirmSignOut = false })
}

@Composable
private fun SettingsRouteItem(settings: SettingsPresenter, roomAI: RoomAIPresenter?, row: SettingsRowID, onClick: () -> Unit) {
    GroupedActionRow(
        title = conclaveString(SettingsCopy.rowName(row)),
        identifier = "settings.row.${row.rawValue}",
        onClick = onClick,
        value = settingsRowValue(settings, roomAI, row),
        icon = settingsRowIcon(row),
        enabled = row != SettingsRowID.hostControls || !settings.general.isRecovering,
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
private fun SettingsControlItem(settings: SettingsPresenter, row: SettingsRowID, onSignOut: () -> Unit) {
    val tag = "settings.row.${row.rawValue}"
    val title = conclaveString(SettingsCopy.rowName(row))
    val icon = settingsRowIcon(row)
    when (row) {
        SettingsRowID.noiseSuppression -> SettingsNoiseSuppressionItem(settings)
        SettingsRowID.cameraFacing -> SettingsFacingItem(settings, tag)
        SettingsRowID.mirror -> {
            val video = settings.video
            GroupedSwitchRow(title, video.mirrorsSelfView, tag, icon = icon, enabled = !video.isAudioOnly) { settings.setMirrorsSelfView(it) }
        }
        SettingsRowID.dataSaver -> SettingsDataSaverItem(settings)
        SettingsRowID.captions -> GroupedSwitchRow(title, settings.chat.captionsOn, tag, icon = icon) { settings.setCaptions(it) }
        SettingsRowID.captionStyle -> GroupedActionRow(title, tag, icon = icon, onClick = {
            NativeExternalHandoff.openSettings(Intent(Settings.ACTION_CAPTIONING_SETTINGS))
        })
        SettingsRowID.chatPreviews ->
            GroupedSwitchRow(title, settings.chat.showsChatPreviews, tag, icon = icon) { settings.setShowsChatPreviews(it) }
        SettingsRowID.knockSound -> GroupedSwitchRow(title, settings.general.knockSoundOn, tag, icon = icon) { settings.setKnockSound(it) }
        SettingsRowID.handSound -> GroupedSwitchRow(title, settings.general.handSoundOn, tag, icon = icon) { settings.setHandSound(it) }
        SettingsRowID.messageNotifications -> MessageNotificationsItem(tag)
        SettingsRowID.callNotification -> CallNotificationStatusItem(tag)
        SettingsRowID.appearance -> AppearanceSettingRow()
        SettingsRowID.alwaysShowControls ->
            GroupedSwitchRow(title, settings.general.alwaysShowControls, tag, icon = icon) { settings.setAlwaysShowControls(it) }
        SettingsRowID.openLinks -> SettingsOpenLinksItem(settings, tag)
        SettingsRowID.name_ -> SettingsNameItem(settings, tag)
        SettingsRowID.identity -> SettingsIdentityItem(settings, tag)
        SettingsRowID.signOut ->
            GroupedActionRow(title, tag, onSignOut, icon = icon, pending = settings.account.signOutPending, isDestructive = true)
        SettingsRowID.version -> {
            val context = LocalContext.current
            val version = remember { meetingDetailsVersionName(context) }
            GroupedValueRow(title = title, value = version, identifier = tag, icon = icon)
        }
        SettingsRowID.crashReports ->
            GroupedSwitchRow(title, settings.general.shareCrashReports, tag, icon = icon) { settings.setShareCrashReports(it) }
        SettingsRowID.exportDiagnostics -> DiagnosticsExportItem(DiagnosticsExportPresenter.shared, tag)
        else -> Unit
    }
}

@Composable
internal fun SettingsNoiseSuppressionItem(settings: SettingsPresenter) {
    val audio = settings.audio
    val reason = SettingsCopy.reasonName(audio.noiseSuppressionReason)
    GroupedSwitchRow(conclaveString(SettingsCopy.rowName(SettingsRowID.noiseSuppression)), audio.noiseSuppressionOn,
        "settings.row.noiseSuppression", note = if (reason != null) conclaveString(reason) else null,
        icon = settingsRowIcon(SettingsRowID.noiseSuppression),
        enabled = audio.noiseSuppression == SettingsCapability.available) { settings.setNoiseSuppression(it) }
}

@Composable
internal fun SettingsDataSaverItem(settings: SettingsPresenter) {
    val video = settings.video
    GroupedSwitchRow(conclaveString(SettingsCopy.rowName(SettingsRowID.dataSaver)), video.dataSaverOn, "settings.row.dataSaver",
        note = if (video.systemDataSaverOn) conclaveString("set_system_data_saver") else null,
        icon = settingsRowIcon(SettingsRowID.dataSaver), enabled = !video.systemDataSaverOn) { settings.setDataSaver(it) }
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
    GroupedRow(Modifier.testTag(identifier), leading = settingsRowIcon(SettingsRowID.cameraFacing)?.let { { GroupedRowIcon(it) } }) {
        GroupedRowText(conclaveString("set_camera"), identifier)
        ConclaveSegmentedRow(options = options, selectedId = video.cameraFacing, identifier = "$identifier.picker",
            modifier = Modifier.padding(top = 6.dp, bottom = if (reason == null) 0.dp else 6.dp),
            onSelect = { id ->
                if (settings.setCameraFacing(front = id == "front") == ControlTapResult.dispatched) {
                    haptics.gesture(FeedbackKind.selectionChanged)
                }
            },
            haptics = silent)
        if (reason != null) {
            ConclaveText(conclaveString(reason), line = "$identifier.reason", style = groupedRowValueStyle,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun SettingsOpenLinksItem(settings: SettingsPresenter, identifier: String) {
    val general = settings.general
    val context = LocalContext.current
    GroupedActionRow(conclaveString("sys_links_title"), identifier, value = conclaveString(SettingsCopy.linkVerificationName(general.linkVerification)),
        icon = settingsRowIcon(SettingsRowID.openLinks), onClick = {
            if (Build.VERSION.SDK_INT >= 31) {
                NativeExternalHandoff.openSettings(Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, Uri.parse("package:" + context.packageName)))
            }
        })
}

@Composable
private fun SettingsNameItem(settings: SettingsPresenter, identifier: String) {
    val account = settings.account
    val editor = settings.nameEditor
    if (editor == null) {
        GroupedValueRow(title = conclaveString("set_name"), value = account.savedDisplayName, identifier = identifier)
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
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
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
    GroupedValueRow(title = headline, value = lines.joinToString("\n").ifEmpty { null }, identifier = identifier, icon = settingsRowIcon(SettingsRowID.identity))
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
