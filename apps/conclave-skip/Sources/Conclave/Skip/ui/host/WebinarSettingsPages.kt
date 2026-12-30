package conclave.module

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

private val WebinarFieldMaxWidth = 440.dp

internal enum class WebinarItemKind { Loading, Header, Divider, Policy, Capacity, Link, Get, Copy, Share, Replace }

internal data class WebinarListItem(val key: String, val kind: WebinarItemKind, val value: String = "")

internal fun webinarListItems(snapshot: HostControlsSnapshot): List<WebinarListItem> {
    val items = mutableListOf<WebinarListItem>()
    if (snapshot.isConfigLoading) items.add(WebinarListItem("loading", WebinarItemKind.Loading))
    items.add(WebinarListItem("p:${HostPolicyID.webinarMode.rawValue}", WebinarItemKind.Policy, HostPolicyID.webinarMode.rawValue))
    if (!snapshot.webinar.enabled) return items
    for (policy in listOf(HostPolicyID.webinarPublic, HostPolicyID.webinarLocked, HostPolicyID.webinarQa)) {
        items.add(WebinarListItem("p:${policy.rawValue}", WebinarItemKind.Policy, policy.rawValue))
    }
    items.add(WebinarListItem("capacity", WebinarItemKind.Capacity))
    items.add(WebinarListItem("h:link", WebinarItemKind.Header, "hst_attendee_link"))
    if (snapshot.webinar.linkURL.isEmpty()) {
        items.add(WebinarListItem("getLink", WebinarItemKind.Get))
    } else {
        items.add(WebinarListItem("share", WebinarItemKind.Share))
        items.add(WebinarListItem("copy", WebinarItemKind.Copy))
        items.add(WebinarListItem("customLink", WebinarItemKind.Link, PeopleRoute.customLink.rawValue))
        items.add(WebinarListItem("replace", WebinarItemKind.Replace))
    }
    items.add(WebinarListItem("d:code", WebinarItemKind.Divider))
    items.add(WebinarListItem("attendeeCode", WebinarItemKind.Link, PeopleRoute.attendeeCode.rawValue))
    return items
}

internal fun webinarCopyLink(context: Context, link: String): Boolean {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
    clipboard.setPrimaryClip(ClipData.newPlainText(conclaveStringOf(context, "hst_attendee_link"), link))
    return Build.VERSION.SDK_INT < 33
}

@Composable
internal fun WebinarSettingsPage(people: PeoplePresenter, reservation: PaddingValues, snackbar: SnackbarHostState,
                                 onPush: (String) -> Unit) {
    val host = people.host
    val snapshot = host.snapshot
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberConclaveHaptics()
    var showsCapacityDialog by rememberSaveable { mutableStateOf(false) }
    var seenRotation by rememberSaveable { mutableIntStateOf(snapshot.rotatedLinkSerial) }
    LaunchedEffect(Unit) {

        if (!host.drafts.seededFromServer) {
            host.drafts.capacity = snapshot.webinar.maxAttendees.toString()
            host.drafts.seededFromServer = true
        }
        host.refreshWebinarConfig()
    }
    LaunchedEffect(snapshot.rotatedLinkSerial) {
        if (snapshot.rotatedLinkSerial == seenRotation) return@LaunchedEffect
        seenRotation = snapshot.rotatedLinkSerial

        val fresh = host.snapshot.webinar.linkURL
        if (fresh.isNotEmpty()) {
            webinarCopyLink(context, fresh)
            haptics.gesture(FeedbackKind.linkCopied)
            snackbar.showSnackbar(conclaveStringOf(context, "hst_announce_new_link"))
        }
    }
    val copy: () -> Unit = {
        scope.launch {
            val link = host.ensureWebinarLink() ?: return@launch
            if (link.isEmpty()) return@launch
            val showsSnackbar = webinarCopyLink(context, link)
            haptics.gesture(FeedbackKind.linkCopied)
            if (showsSnackbar) snackbar.showSnackbar(conclaveStringOf(context, "pm_link_copied"))
        }
    }
    val share: () -> Unit = {
        scope.launch {
            val link = host.ensureWebinarLink() ?: return@launch
            if (link.isNotEmpty()) stageShareMeetingLink(context, link, conclaveStringOf(context, "stg_webinar_fallback_title"))
        }
    }
    val items = remember(snapshot) { webinarListItems(snapshot) }
    val scheme = MaterialTheme.colorScheme
    val blocked = snapshot.blockedReason != MeetingBlockedReason.none.rawValue
    LazyColumn(Modifier.fillMaxSize().testTag("host.page.webinar"), contentPadding = reservation) {
        items(items, key = { it.key }, contentType = { it.kind }) { item ->
            when (item.kind) {
                WebinarItemKind.Loading -> ConclaveLoadingStatus(identifier = "webinar.loading", label = conclaveString("hst_loading"))
                WebinarItemKind.Header -> ConclaveSectionHeader(title = conclaveString(item.value), identifier = "webinar.${item.key}")
                WebinarItemKind.Divider -> SettingsGroupDivider()
                WebinarItemKind.Policy -> {
                    val policy = HostPolicyID.init(rawValue = item.value)
                    if (policy != null) HostPolicySwitchRow(people, policy)
                }
                WebinarItemKind.Capacity -> {
                    val pending = snapshot.isFieldPending(HostFieldID.capacity)
                    ListItem(
                        headlineContent = { ConclaveText(conclaveString("hst_max_attendees"), line = "webinar.capacity.title") },
                        supportingContent = {
                            ConclaveText(conclaveString("hst_here_now", host.attendeeCount), line = "webinar.watching",
                                style = rememberTabular(MaterialTheme.typography.bodyMedium))
                        },
                        trailingContent = {
                            if (pending) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                            else ConclaveText(snapshot.webinar.maxAttendees.toString(), line = "webinar.capacity.value",
                                style = rememberTabular(MaterialTheme.typography.bodyLarge), color = scheme.onSurface)
                        },
                        colors = ListItemDefaults.colors(containerColor = scheme.surface),
                        modifier = Modifier.heightIn(min = 56.dp).testTag("webinar.capacity")
                            .clickable(enabled = !blocked && !pending, role = Role.Button) { showsCapacityDialog = true },
                    )
                }
                WebinarItemKind.Link -> {
                    val isCode = item.value == PeopleRoute.attendeeCode.rawValue
                    val value = if (isCode) conclaveString(if (snapshot.webinar.requiresCode) "stg_on" else "stg_off")
                        else snapshot.webinar.linkSlug
                    SettingsNavItem(conclaveString(if (isCode) "hst_attendee_code" else "hst_link_ending"), value, "webinar.${item.key}") {
                        onPush(item.value)
                    }
                }
                WebinarItemKind.Copy -> ListItem(
                    headlineContent = { ConclaveText(conclaveString("stg_copy_link"), line = "webinar.copy.title") },
                    colors = ListItemDefaults.colors(containerColor = scheme.surface),
                    modifier = Modifier.heightIn(min = 56.dp).testTag("webinar.copy")
                        .clickable(role = Role.Button) { copy() },
                )
                WebinarItemKind.Share -> ListItem(
                    headlineContent = { ConclaveText(conclaveString("hst_share_link"), line = "webinar.share") },
                    colors = ListItemDefaults.colors(containerColor = scheme.surface),
                    modifier = Modifier.heightIn(min = 56.dp).testTag("webinar.shareRow").clickable(role = Role.Button) { share() },
                )
                WebinarItemKind.Get -> {
                    val generating = snapshot.webinar.linkPhase == WebinarLinkPhase.generating
                    ListItem(
                        headlineContent = { ConclaveText(conclaveString("hst_get_link"), line = "webinar.share.generate") },
                        supportingContent = if (snapshot.webinar.linkPhase == WebinarLinkPhase.failed) {
                            { ConclaveText(conclaveString("hst_try_again"), line = "webinar.link.failed", color = scheme.error) }
                        } else null,
                        trailingContent = if (generating) { { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) } } else null,
                        colors = ListItemDefaults.colors(containerColor = scheme.surface),
                        modifier = Modifier.heightIn(min = 56.dp).testTag("webinar.getLink")
                            .clickable(enabled = !generating && !blocked, role = Role.Button) { scope.launch { host.ensureWebinarLink() } },
                    )
                }
                WebinarItemKind.Replace -> {
                    val rotating = snapshot.webinar.linkPhase == WebinarLinkPhase.rotating
                    ListItem(
                        headlineContent = { ConclaveText(conclaveString("hst_replace_link"), line = "webinar.rotate", color = scheme.error) },
                        trailingContent = if (rotating) { { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) } } else null,
                        colors = ListItemDefaults.colors(containerColor = scheme.surface),
                        modifier = Modifier.heightIn(min = 56.dp).testTag("webinar.rotate")
                            .clickable(enabled = !blocked && !rotating, role = Role.Button) { host.requestRotateLink() },
                    )
                }
            }
        }
    }
    if (showsCapacityDialog) {
        WebinarCapacityDialog(people, onClose = { showsCapacityDialog = false })
    }
}

@Composable
private fun WebinarCapacityDialog(people: PeoplePresenter, onClose: () -> Unit) {
    val host = people.host
    val snapshot = host.snapshot
    var draft by rememberSaveable { mutableStateOf(host.drafts.capacity.ifEmpty { snapshot.webinar.maxAttendees.toString() }) }
    var showsError by rememberSaveable { mutableStateOf(false) }
    var seenSaved by rememberSaveable { mutableIntStateOf(snapshot.savedSerial) }
    val pending = snapshot.isFieldPending(HostFieldID.capacity)
    LaunchedEffect(snapshot.savedSerial) {
        if (snapshot.savedSerial == seenSaved) return@LaunchedEffect
        seenSaved = snapshot.savedSerial
        if (host.snapshot.savedField == HostFieldID.capacity) onClose()
    }
    val model = ConclaveTextEntryDialogModel(
        kind = ConclaveTextEntryKind.number,
        title = conclaveString("hst_max_attendees"),
        message = "",
        fieldLabel = conclaveString("hst_max_attendees"),
        confirmTitle = conclaveString("ppl_save"),
        limit = 4,
        counterFrom = 0,
    )
    ConclaveTextEntryDialog(
        model = model,
        value = draft,
        onValueChange = {
            draft = it
            host.drafts.capacity = it
            if (showsError && !WebinarSettingsPolicy.showsCapacityError(it)) showsError = false
        },
        identifier = "webinar.capacity.dialog",
        onConfirm = {
            if (WebinarSettingsPolicy.showsCapacityError(draft)) {
                showsError = true
            } else {
                val value = WebinarSettingsPolicy.capacityToCommit(draft, current = host.snapshot.webinar.maxAttendees)
                if (value == null) onClose() else host.setMaxAttendees(value)
            }
        },
        onDismiss = onClose,
        error = if (showsError) conclaveString("hst_capacity_error") else null,
        pending = pending,
    )
}

@Composable
internal fun AttendeeCodePage(people: PeoplePresenter, reservation: PaddingValues, snackbar: SnackbarHostState, onPop: () -> Unit) {
    val host = people.host
    val snapshot = host.snapshot
    val context = LocalContext.current
    val reachable = host.isWebinarSettingsReachable
    LaunchedEffect(reachable) { if (!reachable) onPop() }
    val model = HostCodePageModel(
        tag = "webinar.attendeeCode",
        pageTag = "host.page.attendeeCode",
        requiresCode = snapshot.webinar.requiresCode,
        knownCode = host.knownAttendeeCode,
        saving = snapshot.isFieldPending(HostFieldID.attendeeCode),
        savedToken = if (snapshot.savedField == HostFieldID.attendeeCode) snapshot.savedSerial else 0,
        consequence = conclaveString("hst_attendee_code_consequence"),
        copyLabel = conclaveString("hst_attendee_code"),
        shareText = { code ->
            val link = snapshot.webinar.linkURL
            if (link.isEmpty()) conclaveStringOf(context, "hst_attendee_share_text_code", code)
            else conclaveStringOf(context, "hst_attendee_share_text", link, code)
        },
    )
    HostCodePage(people, model, reservation, snackbar,
        draft = { host.drafts.attendeeCode }, setDraft = { host.drafts.attendeeCode = it },
        onSave = { host.setAttendeeCode(it) }, onClear = { host.requestClearAttendeeCode() })
}

@Composable
internal fun CustomLinkPage(people: PeoplePresenter, reservation: PaddingValues, snackbar: SnackbarHostState, onPop: () -> Unit) {
    val host = people.host
    val snapshot = host.snapshot
    val context = LocalContext.current
    val scheme = MaterialTheme.colorScheme
    val saving = snapshot.isFieldPending(HostFieldID.customLink)
    val blocked = snapshot.blockedReason != MeetingBlockedReason.none.rawValue
    var draft by rememberSaveable { mutableStateOf(snapshot.webinar.linkSlug) }
    var seenSaved by rememberSaveable { mutableIntStateOf(snapshot.savedSerial) }
    val canSave = WebinarSettingsPolicy.canSaveSlug(draft, current = snapshot.webinar.linkSlug, isPending = saving, isBlocked = blocked)
    val save = { if (canSave) host.setLinkSlug(draft) }
    val reachable = host.isWebinarSettingsReachable
    LaunchedEffect(reachable) { if (!reachable) onPop() }
    LaunchedEffect(snapshot.savedSerial) {
        if (snapshot.savedSerial == seenSaved) return@LaunchedEffect
        seenSaved = snapshot.savedSerial
        if (host.snapshot.savedField == HostFieldID.customLink) draft = host.drafts.slug
    }
    val note = hostReasonOf(context, snapshot.blockedReason)
        ?: when (WebinarSettingsPolicy.slugNote(draft, current = snapshot.webinar.linkSlug)) {
            WebinarSlugNote.none -> null
            WebinarSlugNote.endsCurrentLink -> conclaveString("hst_rotate_message")
            WebinarSlugNote.tooShort -> conclaveString("hst_slug_rule")
        }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(reservation).padding(16.dp)
            .testTag("host.page.customLink"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        OutlinedTextField(
            value = draft,
            onValueChange = {
                val sanitized = WebinarSettingsPolicy.sanitizedSlug(it)
                draft = sanitized
                host.drafts.slug = sanitized
            },
            modifier = Modifier.fillMaxWidth().widthIn(max = WebinarFieldMaxWidth).testTag("webinar.customLink.field"),
            enabled = !saving && !blocked,
            label = { ConclaveText(conclaveString("hst_link_ending"), line = "webinar.customLink.field.label") },
            supportingText = note?.let { { ConclaveText(it, line = "webinar.customLink.field.footer") } },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { save() }),
        )
        ConclaveButton(title = conclaveString("ppl_save"), role = ConclaveButtonRole.Primary, identifier = "webinar.customLink.save",
            onClick = { save() }, modifier = Modifier.fillMaxWidth().widthIn(max = WebinarFieldMaxWidth), enabled = canSave, pending = saving)
    }
}
