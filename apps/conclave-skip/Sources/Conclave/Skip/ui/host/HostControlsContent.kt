package conclave.module

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

@Composable
internal fun HostPageContent(people: PeoplePresenter, route: String, reservation: PaddingValues, snackbar: SnackbarHostState,
                             onPush: (String) -> Unit, onPop: () -> Unit = {}, focusAccess: Boolean = false) {
    when (route) {
        PeopleRoute.inviteCode.rawValue -> InviteCodePage(people, reservation, snackbar)
        PeopleRoute.accessList.rawValue -> AccessListPage(people, reservation, snackbar)
        PeopleRoute.notice.rawValue -> NoticeComposerPage(people, reservation, snackbar)
        PeopleRoute.webinar.rawValue -> WebinarSettingsPage(people, reservation, snackbar, onPush)
        PeopleRoute.attendeeCode.rawValue -> AttendeeCodePage(people, reservation, snackbar, onPop)
        PeopleRoute.customLink.rawValue -> CustomLinkPage(people, reservation, snackbar, onPop)
        else -> HostControlsContent(people, reservation, onPush, focusAccess)
    }
    HostConfirmationHost(people)
    PeopleFailureSnackbar(people, snackbar)
}

internal fun hostPageTitleName(route: String?): String = when (route) {
    PeopleRoute.inviteCode.rawValue -> "hst_invite_title"
    PeopleRoute.accessList.rawValue -> "hst_access_title"
    PeopleRoute.notice.rawValue -> "hst_send_notice"
    PeopleRoute.webinar.rawValue -> "hst_webinar"
    PeopleRoute.attendeeCode.rawValue -> "hst_attendee_code_title"
    PeopleRoute.customLink.rawValue -> "hst_link_ending"
    else -> "hst_title"
}

internal enum class HostItemKind { Loading, Blocked, Header, Gap, Bulk, Policy, Link, End }

internal data class HostListItem(val key: String, val kind: HostItemKind, val value: String = "")

internal fun hostListItems(snapshot: HostControlsSnapshot): List<HostListItem> {
    val items = mutableListOf<HostListItem>()
    if (snapshot.isConfigLoading) items.add(HostListItem("loading", HostItemKind.Loading))
    if (snapshot.blockedReason != MeetingBlockedReason.none.rawValue) {
        items.add(HostListItem("blocked", HostItemKind.Blocked, snapshot.blockedReason))
    }
    items.add(HostListItem("h:access", HostItemKind.Header, "hst_access"))
    for (policy in HostPolicyID.accessRows) items.add(HostListItem("p:${policy.rawValue}", HostItemKind.Policy, policy.rawValue))
    items.add(HostListItem("inviteCode", HostItemKind.Link, PeopleRoute.inviteCode.rawValue))
    items.add(HostListItem("accessList", HostItemKind.Link, PeopleRoute.accessList.rawValue))
    items.add(HostListItem("h:peopleCan", HostItemKind.Header, "hst_people_can"))
    for (policy in HostPolicyID.mediaRows) items.add(HostListItem("p:${policy.rawValue}", HostItemKind.Policy, policy.rawValue))
    for (policy in HostPolicyID.chatRows) items.add(HostListItem("p:${policy.rawValue}", HostItemKind.Policy, policy.rawValue))
    items.add(HostListItem("d:webinar", HostItemKind.Gap))
    items.add(HostListItem("webinar", HostItemKind.Link, PeopleRoute.webinar.rawValue))
    items.add(HostListItem("d:actions", HostItemKind.Gap))
    for (row in snapshot.visibleBulk()) items.add(HostListItem("b:${row.bulk.rawValue}", HostItemKind.Bulk, row.bulk.rawValue))
    items.add(HostListItem("notice", HostItemKind.Link, PeopleRoute.notice.rawValue))
    items.add(HostListItem("d:end", HostItemKind.Gap))
    items.add(HostListItem("end", HostItemKind.End))
    return items
}

@Composable
internal fun HostControlsContent(people: PeoplePresenter, reservation: PaddingValues, onPush: (String) -> Unit,
                                 focusAccess: Boolean = false) {
    val snapshot = people.host.snapshot
    if (!snapshot.isAvailable) {
        ConclaveEmptyStatus(title = conclaveString("hst_unavailable_title"), body = conclaveString("ppl_lost_host"),
            icon = ConclaveIcons.ShieldPersonFill1, identifier = "host.unavailable", modifier = Modifier.padding(reservation))
        return
    }
    val items = remember(snapshot) { hostListItems(snapshot) }
    val listState = rememberLazyListState()
    LaunchedEffect(focusAccess) {
        if (focusAccess) {
            val index = items.indexOfFirst { it.key == "h:access" }
            if (index >= 0) listState.scrollToItem(index)
        }
    }
    LazyColumn(Modifier.fillMaxSize().testTag("host.controls"), state = listState, contentPadding = reservation) {
        groupedItems(items, key = { it.key }, contentType = { it.kind }, isRow = {
            it.kind == HostItemKind.Bulk || it.kind == HostItemKind.Policy || it.kind == HostItemKind.Link
        }) { item ->
            when (item.kind) {
                HostItemKind.Loading -> ConclaveLoadingStatus(identifier = "host.loading", label = conclaveString("hst_loading"))
                HostItemKind.Header -> GroupedRowHeader(title = conclaveString(item.value), identifier = "host.${item.key}",
                    opensPage = item == items.first())
                HostItemKind.Gap -> GroupedRowGap()
                HostItemKind.Blocked -> {
                    val reason = hostReasonOf(LocalContext.current, item.value)
                    if (reason != null) GroupedRowFooter(text = reason, identifier = "host.blocked")
                }
                HostItemKind.Bulk -> {
                    val row = HostBulkID.init(rawValue = item.value)?.let { snapshot.bulkRow(it) }
                    if (row != null) HostBulkRowItem(people, row)
                }
                HostItemKind.Policy -> {
                    val policy = HostPolicyID.init(rawValue = item.value)
                    if (policy != null) HostPolicySwitchRow(people, policy)
                }
                HostItemKind.Link -> HostLinkRow(people, snapshot, item.value, onPush)
                HostItemKind.End -> HostEndRow(people, snapshot)
            }
        }
    }
}

@Composable
private fun HostLinkRow(people: PeoplePresenter, snapshot: HostControlsSnapshot, route: String, onPush: (String) -> Unit) {
    val identifier = "host.$route"
    val open = { onPush(route) }
    when (route) {
        PeopleRoute.inviteCode.rawValue -> GroupedActionRow(conclaveString("hst_invite_code"), identifier, open,
            value = settingsOnOff(snapshot.access.requiresCode), icon = ConclaveIcons.KeyFill1)
        PeopleRoute.accessList.rawValue -> {
            val access = snapshot.access
            GroupedActionRow(conclaveString("hst_access_list"), identifier, open,
                value = if (access.allowedCount == 0 && access.blockedCount == 0) conclaveString("hst_none")
                    else conclaveString("hst_access_summary", access.allowedCount, access.blockedCount),
                icon = ConclaveIcons.GroupFill1)
        }
        PeopleRoute.webinar.rawValue -> GroupedActionRow(conclaveString("hst_webinar"), identifier, open,
            value = settingsOnOff(snapshot.webinar.enabled), icon = ConclaveIcons.PodcastsFill0)
        else -> GroupedActionRow(conclaveString("hst_send_notice"), identifier, open, icon = ConclaveIcons.CampaignFill1)
    }
}

@Composable
private fun HostEndRow(people: PeoplePresenter, snapshot: HostControlsSnapshot) {
    val shell = people.shell
    val ending = snapshot.endPhase == HostEndPhase.ending
    val confirmation = shell.session.confirmation
    val mine = if (confirmation?.invoker == MeetingConfirmationInvoker.hostControls) confirmation else null
    val haptics = rememberConclaveHaptics()
    LaunchedEffect(mine?.id) {
        if (mine != null) haptics.gesture(FeedbackKind.endForEveryonePrompted)
    }
    GroupedRowGroup {
        GroupedActionRow(conclaveString(if (ending) "ctl_ending" else "ctl_end_for_everyone_ellipsis"), "host.end",
            onClick = { people.host.requestEndForEveryone() }, icon = ConclaveIcons.CallEndFill1,
            enabled = snapshot.canEndForEveryone || ending, pending = ending, isDestructive = true)
    }
    if (!ending && hostEndFailed(shell)) {
        Row(Modifier.padding(horizontal = 20.dp).testTag("host.failure.end"), horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            ConclaveText(conclaveString("ctl_toast_end_failed"), line = "host.failure.end.text", color = MaterialTheme.colorScheme.error,
                modifier = Modifier.weight(1f))
            TextButton(onClick = { people.host.requestEndForEveryone() }) { ConclaveText(conclaveString("ds_retry"), line = "host.failure.end.retry") }
        }
    }
    if (mine != null) {
        ConclaveDialog(
            model = ConclaveDialogModel(kind = ConclaveDialogKind.confirmation, title = conclaveString("ctl_end_title"),
                message = conclaveString("ctl_end_message"), confirmTitle = conclaveString("ctl_end_confirm"),
                confirmRole = ConclaveDialogRole.destructive),
            identifier = "host.end.dialog",
            onConfirm = { shell.confirmEndForEveryone(id = mine.id) },
            onDismiss = { shell.cancelConfirmation(id = mine.id) },
        )
    }
}

internal fun hostEndFailed(shell: MeetingShellPresenter): Boolean {
    for (row in shell.controls.rows) {
        if (row.id == MeetingControlID.endForEveryone.rawValue) return row.failure != MeetingActionFailure.none
    }
    return false
}

@Composable
internal fun HostControlsPage(
    people: PeoplePresenter,
    request: PanelRequest,
    variant: InCallPageVariant,
    appearance: PanelAppearance,
    miniTile: CallMiniTileModel?,
    onClose: () -> Unit,
    onMounted: () -> Unit,
    onDisposed: () -> Unit,
    miniTileVideo: (@Composable () -> Unit)? = null,
) {
    val pages = LocalPanelPageStack.current
    val top = pages?.top
    val snackbar = remember { SnackbarHostState() }
    val available = people.host.snapshot.isAvailable
    LaunchedEffect(available) {

        if (!available) pages?.popToRoot()
    }
    InCallPage(
        title = conclaveString(hostPageTitleName(top)),
        variant = variant,
        appearance = appearance,
        hasComposer = false,
        miniTile = miniTile,
        onClose = onClose,
        onMounted = {
            onMounted()
            people.platform = NoticePlatform.android
            people.hostPanelDidOpen(presentationID = request.presentationID)
        },
        onDisposed = onDisposed,
        miniTileVideo = miniTileVideo,
        contentMode = InCallPageContent.lazyList,
        snackbarHost = { SnackbarHost(snackbar) },
        hideMiniTileWithIme = true,
        isNested = pages?.isNested == true,
        onBack = { pages?.pop() },
        largeTitle = true,
    ) { reservation ->
        HostPageContent(people, top ?: PeopleRoute.hostControls.rawValue, reservation, snackbar, onPush = { pages?.push(it) },
            onPop = { pages?.pop() }, focusAccess = top == null && request.destination == PanelDestination.hostControlsAccess)
    }
}
