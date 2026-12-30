package conclave.module

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.text.format.DateFormat
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import java.util.Date
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import skip.ui.UIApplication

internal object MeetingDetailsPages {
    const val HOST_CONTROLS = "hostControls"
    const val SETTINGS = "settings"
    private const val LEGAL_PREFIX = "legal."

    fun legal(page: LegalPage): String = LEGAL_PREFIX + page.rawValue

    fun legalPage(top: String?): LegalPage? =
        if (top != null && top.startsWith(LEGAL_PREFIX)) LegalPage.init(rawValue = top.removePrefix(LEGAL_PREFIX)) else null
}

internal fun meetingDetailsIsHostPage(top: String?): Boolean = when (top) {
    PeopleRoute.hostControls.rawValue, PeopleRoute.inviteCode.rawValue, PeopleRoute.accessList.rawValue,
    PeopleRoute.notice.rawValue, PeopleRoute.webinar.rawValue, PeopleRoute.attendeeCode.rawValue,
    PeopleRoute.customLink.rawValue -> true
    else -> false
}

internal fun meetingDetailsTitleName(isAttendee: Boolean, top: String?): String = when {
    top == MeetingDetailsPages.HOST_CONTROLS -> "stg_panel_host_controls"
    top == MeetingDetailsPages.SETTINGS -> "stg_settings"
    meetingDetailsIsHostPage(top) -> hostPageTitleName(top)
    else -> MeetingDetailsPages.legalPage(top)?.let { legalPageTitleName(it) }
        ?: if (isAttendee) "stg_webinar_details" else "stg_panel_meeting_details"
}

internal enum class MeetingDetailsItemKind { Header, Gap, Row }

internal data class MeetingDetailsItem(
    val key: String,
    val kind: MeetingDetailsItemKind,
    val section: MeetingInfoSection,
    val row: MeetingInfoRowID? = null,
)

internal fun meetingDetailsFoldsIntoIcon(row: MeetingInfoRowID): Boolean =
    row == MeetingInfoRowID.copyCode || row == MeetingInfoRowID.copyLink

internal fun meetingDetailsSectionTitleName(section: MeetingInfoSection): String? = when (section) {
    MeetingInfoSection.status -> "stg_status"
    MeetingInfoSection.webinar -> "stg_section_webinar"
    MeetingInfoSection.settings -> null
    else -> null
}

internal fun meetingDetailsItems(info: MeetingInfoSnapshot): List<MeetingDetailsItem> {
    val items = mutableListOf<MeetingDetailsItem>()
    var first = true
    for (section in MeetingInfoPolicy.sections(info)) {
        if (meetingDetailsSectionTitleName(section) != null) {
            items.add(MeetingDetailsItem("h:${section.rawValue}", MeetingDetailsItemKind.Header, section))
        } else if (!first) {
            items.add(MeetingDetailsItem("d:${section.rawValue}", MeetingDetailsItemKind.Gap, section))
        }
        first = false
        for (row in MeetingInfoPolicy.sectionRows(info, section = section)) {
            if (meetingDetailsFoldsIntoIcon(row.row)) continue
            items.add(MeetingDetailsItem(row.id, MeetingDetailsItemKind.Row, section, row.row))
        }
    }
    return items
}

@Composable
internal fun MeetingDetailsPage(
    stage: StagePresenter,
    request: PanelRequest,
    variant: InCallPageVariant,
    appearance: PanelAppearance,
    miniTile: CallMiniTileModel?,
    onClose: () -> Unit,
    onMounted: () -> Unit,
    onDisposed: () -> Unit,
    miniTileVideo: (@Composable () -> Unit)? = null,
    webinarLinkProvider: (suspend () -> String?)? = null,
    people: PeoplePresenter? = null,
    settings: SettingsPresenter? = null,
) {
    val pages = LocalPanelPageStack.current
    val top = pages?.top
    val legalPage = MeetingDetailsPages.legalPage(top)
    val info = stage.meetingInfo
    val isAttendee = info?.isAttendee == true
    val snackbar = remember { SnackbarHostState() }

    val keepsHostPages = info != null && info.isHost && !info.isAttendee
    LaunchedEffect(keepsHostPages) {
        if (!keepsHostPages && meetingDetailsIsHostPage(pages?.top)) pages?.popToRoot()
    }
    InCallPage(
        title = conclaveString(meetingDetailsTitleName(isAttendee, top)),
        variant = variant,
        appearance = appearance,
        hasComposer = false,
        miniTile = miniTile,
        onClose = onClose,
        onMounted = onMounted,
        onDisposed = onDisposed,
        miniTileVideo = miniTileVideo,
        contentMode = InCallPageContent.lazyList,
        snackbarHost = { SnackbarHost(snackbar) },

        hideMiniTileWithIme = true,
        isNested = pages?.isNested == true,
        onBack = { pages?.pop() },
    ) { reservation ->
        when {
            top == MeetingDetailsPages.SETTINGS && settings != null -> SettingsAttendeeContent(settings, reservation, snackbar,
                onOpenLegalPage = { page -> pages?.push(MeetingDetailsPages.legal(page)) })
            top == MeetingDetailsPages.SETTINGS -> MeetingDetailsAttendeeSettings(reservation, onPush = { pages?.push(it) })
            legalPage != null -> LegalPageContent(legalPage, reservation)
            top != null && meetingDetailsIsHostPage(top) ->
                MeetingDetailsHostPage(people, top, reservation, snackbar, onPush = { pages?.push(it) })
            else -> MeetingDetailsRoot(info, reservation, snackbar, webinarLinkProvider, onPush = { pages?.push(it) })
        }
    }
}

@Composable
private fun MeetingDetailsRoot(
    info: MeetingInfoSnapshot?,
    reservation: PaddingValues,
    snackbar: SnackbarHostState,
    webinarLinkProvider: (suspend () -> String?)?,
    onPush: (String) -> Unit,
) {
    val entries = remember(info) { if (info == null) emptyList() else meetingDetailsItems(info) }
    LazyColumn(Modifier.fillMaxSize().testTag("meetingInfo.list"), contentPadding = reservation) {
        groupedItems(entries, key = { it.key }, contentType = { it.kind }, isRow = { it.kind == MeetingDetailsItemKind.Row }) { item ->
            when (item.kind) {
                MeetingDetailsItemKind.Header -> GroupedRowHeader(
                    title = conclaveString(meetingDetailsSectionTitleName(item.section) ?: "stg_status"),
                    identifier = "meetingInfo.header.${item.section.rawValue}", opensPage = item == entries.first(),
                )
                MeetingDetailsItemKind.Gap -> GroupedRowGap()
                MeetingDetailsItemKind.Row -> {
                    val row = item.row ?: return@groupedItems
                    MeetingDetailsRow(row, info ?: return@groupedItems, snackbar, webinarLinkProvider, onPush)
                }
            }
        }
    }
}

internal fun meetingDetailsRowIcon(row: MeetingInfoRowID, info: MeetingInfoSnapshot): ImageVector = when (row) {
    MeetingInfoRowID.roomCode -> ConclaveIcons.KeyboardFill0
    MeetingInfoRowID.meetingLink -> ConclaveIcons.LinkFill0
    MeetingInfoRowID.shareInvite, MeetingInfoRowID.shareWebinarLink -> ConclaveIcons.ShareFill0
    MeetingInfoRowID.copyCode, MeetingInfoRowID.copyLink, MeetingInfoRowID.copyWebinarLink -> ConclaveIcons.ContentCopyFill0
    MeetingInfoRowID.meetingLocked -> hostPolicyIcon(HostPolicyID.lockMeeting, on = info.isLocked)
    MeetingInfoRowID.liveNotes -> ConclaveIcons.DescriptionFill1
    MeetingInfoRowID.captions -> ConclaveIcons.ClosedCaptionFill1
    MeetingInfoRowID.inviteCodeRequired -> ConclaveIcons.KeyFill1
    MeetingInfoRowID.hosts -> ConclaveIcons.AccountCircleFill1
    MeetingInfoRowID.started -> Icons.Rounded.Schedule
    MeetingInfoRowID.connection -> ConclaveIcons.WifiFill0
    MeetingInfoRowID.hostControls -> ConclaveIcons.ShieldPersonFill1
    MeetingInfoRowID.webinarTitle -> ConclaveIcons.PodcastsFill0
    MeetingInfoRowID.settings -> ConclaveIcons.SettingsFill1
}

@Composable
private fun MeetingDetailsRow(
    row: MeetingInfoRowID,
    info: MeetingInfoSnapshot,
    snackbar: SnackbarHostState,
    webinarLinkProvider: (suspend () -> String?)?,
    onPush: (String) -> Unit,
) {
    val tag = "meetingInfo.row.${row.rawValue}"
    val icon = meetingDetailsRowIcon(row, info)
    val context = LocalContext.current
    when (row) {
        MeetingInfoRowID.roomCode -> MeetingDetailsCopyValueRow(
            title = conclaveString("stg_room_code"), value = info.roomCode, copyLabel = conclaveString("stg_copy_code"),
            copiedText = conclaveString("stg_code_copied"), clipLabel = info.roomLabel, snackbar = snackbar, identifier = tag, icon = icon,
        )
        MeetingInfoRowID.meetingLink -> MeetingDetailsCopyValueRow(
            title = conclaveString("stg_meeting_link"), value = MeetingLinkBuilder.displayText(info.link), copyValue = info.link,
            copyLabel = conclaveString("stg_copy_link"), copiedText = conclaveString("ds_link_copied"), clipLabel = info.roomLabel,
            snackbar = snackbar, identifier = tag, icon = icon,
        )
        MeetingInfoRowID.shareInvite -> GroupedActionRow(conclaveString("ds_share_invite"), tag, icon = icon, onClick = {
            meetingDetailsShare(
                context = context,
                subject = conclaveStringOf(context, "ds_share_subject"),
                text = conclaveStringOf(context, "ds_share_text", info.link),
                title = info.roomLabel,
            )
        })
        MeetingInfoRowID.meetingLocked -> GroupedValueRow(conclaveString("stg_meeting_locked"), settingsOnOff(info.isLocked), tag, icon)
        MeetingInfoRowID.liveNotes -> GroupedValueRow(conclaveString("stg_live_notes"),
            conclaveString(MeetingInfoPolicy.liveNotesAndroidName(info.liveNotes)), tag, icon)
        MeetingInfoRowID.captions -> GroupedValueRow(conclaveString("stg_captions"), settingsOnOff(true), tag, icon)
        MeetingInfoRowID.inviteCodeRequired -> GroupedValueRow(conclaveString("stg_invite_code_required"), settingsOnOff(true), tag, icon)
        MeetingInfoRowID.shareWebinarLink -> MeetingDetailsWebinarShareRow(info, webinarLinkProvider, tag, icon)
        MeetingInfoRowID.copyWebinarLink -> MeetingDetailsWebinarCopyRow(info, webinarLinkProvider, snackbar, tag, icon)
        MeetingInfoRowID.hosts -> GroupedValueRow(conclaveString("stg_hosts"), info.hostNames.joinToString(", "), tag, icon)
        MeetingInfoRowID.started -> {
            val time = remember(info.joinedAtMillis) { DateFormat.getTimeFormat(context).format(Date(info.joinedAtMillis.toLong())) }
            GroupedValueRow(conclaveString("stg_started"), time, tag, icon)
        }
        MeetingInfoRowID.connection -> GroupedValueRow(conclaveString("stg_your_connection"),
            conclaveString(ConnectionQualityLabelPolicy.androidResourceName(info.connection)), tag, icon)
        MeetingInfoRowID.hostControls -> {
            val enabled = MeetingInfoPolicy.isHostControlsEnabled(info)
            GroupedActionRow(conclaveString("stg_panel_host_controls"), tag, { onPush(MeetingDetailsPages.HOST_CONTROLS) },
                value = if (enabled) null else conclaveString("ds_unavailable_reconnecting"), icon = icon, enabled = enabled)
        }
        MeetingInfoRowID.webinarTitle -> GroupedRow(Modifier.testTag(tag), leading = { GroupedRowIcon(icon) }) {
            ConclaveText(attendeeTitle(info.webinarTitle), line = tag, style = groupedRowTitleStyle, color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics { heading() })
        }
        MeetingInfoRowID.settings -> GroupedActionRow(conclaveString("stg_settings"), tag, { onPush(MeetingDetailsPages.SETTINGS) }, icon = icon)
        else -> {}
    }
}

@Composable
private fun MeetingDetailsCopyValueRow(
    title: String,
    value: String,
    copyLabel: String,
    copiedText: String,
    clipLabel: String,
    snackbar: SnackbarHostState,
    identifier: String,
    icon: ImageVector,
    copyValue: String = value,
) {
    val context = LocalContext.current
    val haptics = rememberConclaveHaptics()
    val scope = rememberCoroutineScope()
    var copies by remember { mutableIntStateOf(0) }
    var showsCopied by remember { mutableStateOf(false) }
    LaunchedEffect(copies) {
        if (copies == 0) return@LaunchedEffect
        delay(MeetingInfoPolicy.copiedMillis.toLong())
        showsCopied = false
    }
    GroupedRow(
        Modifier.testTag(identifier),
        leading = { GroupedRowIcon(icon) },
        trailing = {
            IconButton(
                onClick = {
                    meetingDetailsCopy(context, copyValue, clipLabel)
                    haptics.gesture(FeedbackKind.linkCopied)
                    copies += 1
                    showsCopied = true
                    if (MeetingInfoPolicy.showsCopySnackbar(sdkInt = Build.VERSION.SDK_INT)) {
                        scope.launch { snackbar.showSnackbar(copiedText) }
                    }
                },
                modifier = Modifier.testTag("$identifier.copy"),
            ) {
                Icon(
                    if (showsCopied) ConclaveIcons.CheckFill0 else ConclaveIcons.ContentCopyFill0,
                    contentDescription = if (showsCopied) copiedText else copyLabel,
                )
            }
        },
    ) { GroupedRowText(title, identifier, value) }
}

@Composable
private fun MeetingDetailsWebinarShareRow(info: MeetingInfoSnapshot, provider: (suspend () -> String?)?, identifier: String, icon: ImageVector) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var generating by remember { mutableStateOf(false) }
    val title = attendeeTitle(info.webinarTitle)
    val share: (String) -> Unit = { link ->
        meetingDetailsShare(context = context, subject = title, text = link, title = title)
    }
    GroupedActionRow(
        conclaveString("stg_share_webinar_link"), identifier, icon = icon,
        enabled = meetingDetailsWebinarLinkEnabled(info, provider),
        pending = generating,
        trailing = { MeetingDetailsSpinner(generating) },
        onClick = {
            if (info.webinarLink.isNotEmpty()) {
                share(info.webinarLink)
            } else if (provider != null && !generating) {
                generating = true
                scope.launch {
                    val link = provider() ?: ""
                    generating = false
                    if (link.isNotEmpty()) share(link)
                }
            }
        },
    )
}

@Composable
private fun MeetingDetailsWebinarCopyRow(
    info: MeetingInfoSnapshot,
    provider: (suspend () -> String?)?,
    snackbar: SnackbarHostState,
    identifier: String,
    icon: ImageVector,
) {
    val context = LocalContext.current
    val haptics = rememberConclaveHaptics()
    val scope = rememberCoroutineScope()
    var generating by remember { mutableStateOf(false) }
    var copies by remember { mutableIntStateOf(0) }
    var showsCopied by remember { mutableStateOf(false) }
    val copiedText = conclaveString("ds_link_copied")
    LaunchedEffect(copies) {
        if (copies == 0) return@LaunchedEffect
        delay(MeetingInfoPolicy.copiedMillis.toLong())
        showsCopied = false
    }
    val copy: (String) -> Unit = { link ->
        meetingDetailsCopy(context, link, attendeeTitleOf(context, info.webinarTitle))
        haptics.gesture(FeedbackKind.linkCopied)
        copies += 1
        showsCopied = true
        if (MeetingInfoPolicy.showsCopySnackbar(sdkInt = Build.VERSION.SDK_INT)) {
            scope.launch { snackbar.showSnackbar(copiedText) }
        }
    }
    GroupedActionRow(
        conclaveString("stg_copy_link"), identifier,
        icon = if (showsCopied) ConclaveIcons.CheckFill0 else icon,
        enabled = meetingDetailsWebinarLinkEnabled(info, provider),
        pending = generating,
        trailing = { MeetingDetailsSpinner(generating) },
        onClick = {
            if (info.webinarLink.isNotEmpty()) {
                copy(info.webinarLink)
            } else if (provider != null && !generating) {
                generating = true
                scope.launch {
                    val link = provider() ?: ""
                    generating = false
                    if (link.isNotEmpty()) copy(link)
                }
            }
        },
    )
}

private fun meetingDetailsWebinarLinkEnabled(info: MeetingInfoSnapshot, provider: (suspend () -> String?)?): Boolean =
    MeetingInfoPolicy.isWebinarLinkActionEnabled(info) && (info.webinarLink.isNotEmpty() || provider != null)

@Composable
private fun MeetingDetailsHostPage(
    people: PeoplePresenter?,
    route: String,
    reservation: PaddingValues,
    snackbar: SnackbarHostState,
    onPush: (String) -> Unit,
) {
    if (people != null) {
        HostPageContent(people, route, reservation, snackbar, onPush)
    } else {
        LazyColumn(Modifier.fillMaxSize().testTag("meetingInfo.page.$route"), contentPadding = reservation) {}
    }
}

@Composable
private fun MeetingDetailsAttendeeSettings(reservation: PaddingValues, onPush: (String) -> Unit) {
    val context = LocalContext.current
    val version = remember { meetingDetailsVersionName(context) }
    val versionTitle = conclaveString("set_version")
    val about = conclaveString("set_about")
    LazyColumn(Modifier.fillMaxSize().testTag("meetingInfo.page.settings"), contentPadding = reservation) {
        item(key = "about") { GroupedRowHeader(title = about, identifier = "meetingInfo.settings.about", opensPage = true) }
        groupedRows {
            for (page in LegalPage.allCases) {
                row(page.rawValue, "action") {
                    GroupedActionRow(conclaveString(legalPageTitleName(page)), "meetingInfo.settings.${page.rawValue}",
                        { onPush(MeetingDetailsPages.legal(page)) }, icon = legalPageIcon(page))
                }
            }
            row("version", "value") { GroupedValueRow(versionTitle, version, "meetingInfo.settings.version", ConclaveIcons.InfoFill1) }
        }
    }
}

@Composable
private fun MeetingDetailsSpinner(shown: Boolean) {
    Box(if (shown) Modifier.testTag("meetingInfo.spinner") else Modifier) { GroupedRowSpinner(shown) }
}

internal fun meetingDetailsShare(context: Context, subject: String, text: String, title: String) {
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, subject)
        putExtra(Intent.EXTRA_TEXT, text)
        if (title.isNotEmpty()) putExtra(Intent.EXTRA_TITLE, title)
    }
    val chooser = Intent.createChooser(intent, null)
    val activity = UIApplication.shared.androidActivity
    try {
        if (activity != null) {
            PipManager.suppressNextAutoEnter("meeting_share")
            activity.startActivity(chooser)
        } else {
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(chooser)
        }
    } catch (t: Throwable) {
        PipManager.restoreAutoEnterAfterExternalActivity()
    }
}

internal fun meetingDetailsCopy(context: Context, value: String, label: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    clipboard.setPrimaryClip(ClipData.newPlainText(label, value))
}

internal fun meetingDetailsVersionName(context: Context): String = try {
    @Suppress("DEPRECATION")
    context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: ""
} catch (t: Throwable) {
    ""
}
