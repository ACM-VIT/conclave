package conclave.module

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.launch

@Composable
internal fun WebinarLandingScreen(premeeting: PremeetingPresenter, key: PremeetingKey.WebinarLandingKey, onBack: () -> Unit) {
    val routeId = key.routeId
    DisposableEffect(premeeting, routeId) {
        premeeting.webinarDidAppear(routeId = routeId)
        onDispose { premeeting.webinarDidDisappear(routeId = routeId) }
    }
    WebinarLifecycleEffect(premeeting)
    val snapshot = premeeting.webinar?.takeIf { it.routeId == routeId }
    val joining = snapshot != null && WebinarLandingPolicy.isJoining(snapshot.status)
    BackHandler(enabled = joining) { onBack() }
    val snackbarHostState = remember { SnackbarHostState() }
    Scaffold(
        topBar = {
            if (WebinarLandingPolicy.showsTopBar(snapshot?.status ?: WebinarLandingStatus.loading)) {
                ConclaveTopBar(leading = { ConclaveBackButton(toCall = false, onClick = onBack, identifier = "webinar.back") })
            }
        },
        bottomBar = { WebinarPrimaryBar(premeeting, routeId) },
        snackbarHost = { SnackbarHost(snackbarHostState) },
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets.safeDrawing,
        modifier = Modifier.dismissKeyboardOnInteraction().testTag("webinar"),
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding), contentAlignment = Alignment.TopCenter) {
            when {
                snapshot == null || snapshot.status == WebinarLandingStatus.loading ->
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        ConclaveLoadingStatus(identifier = "webinar.loading", label = conclaveString("pm_loading_webinar"))
                    }
                joining || snapshot.status == WebinarLandingStatus.waitingForHost -> WebinarProgress(premeeting, snapshot)
                snapshot.status == WebinarLandingStatus.early || snapshot.status == WebinarLandingStatus.openNow ->
                    Column(
                        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).wrapContentWidth()
                            .widthIn(max = PremeetingLayoutPolicy.homeContentMaxWidth.dp).fillMaxWidth()
                            .padding(horizontal = ConclaveBrandMetrics.margin, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(20.dp),
                    ) {
                        WebinarHeader(snapshot.tag, snapshot.title, snapshot.hostName)
                        if (snapshot.status == WebinarLandingStatus.early) WebinarEarlyContent(premeeting, snapshot, snackbarHostState)
                        else WebinarOpenContent(premeeting, snapshot)
                    }
                else -> WebinarStatusMessage(premeeting, snapshot)
            }
            WebinarAnnouncer(routeId, snapshot?.status)
        }
    }
}

@Composable
private fun WebinarLifecycleEffect(premeeting: PremeetingPresenter) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, premeeting) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                premeeting.webinarSceneDidChange(isActive = true)
            } else if (event == Lifecycle.Event.ON_PAUSE) {
                premeeting.webinarSceneDidChange(isActive = false)
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
}

@Composable
private fun WebinarPrimaryBar(premeeting: PremeetingPresenter, routeId: Int) {
    val snapshot = premeeting.webinar?.takeIf { it.routeId == routeId } ?: return
    if (snapshot.action != WebinarLandingAction.startWatching) return
    Box(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier.widthIn(max = PremeetingLayoutPolicy.homeContentMaxWidth.dp).fillMaxWidth()
                .padding(horizontal = ConclaveBrandMetrics.margin, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            ConclaveButton(conclaveString("pm_start_watching"), ConclaveButtonRole.Primary, "webinar.startWatching",
                onClick = { premeeting.startWatching() }, enabled = snapshot.isPrimaryEnabled)
            LegalAgreementLine(LegalAgreement.joining)
        }
    }
}

@Composable
private fun WebinarHeader(tag: WebinarLandingTag, title: String, hostName: String) {
    SideEffect { WebinarLandingDiagnostics.headerCompositions += 1 }
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (tag != WebinarLandingTag.none) {
            Text(webinarTagTitle(tag), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold,
                color = if (tag == WebinarLandingTag.live) scheme.primary else scheme.onSurfaceVariant,
                modifier = Modifier.testTag("webinar.tag"))
        }
        Text(
            if (title.isEmpty()) conclaveString("pm_webinar_fallback_title") else title,
            style = conclaveHeadingStyle(26),
            modifier = Modifier.semantics { heading() }.testTag("webinar.title"),
        )
        Text(
            if (hostName.isEmpty()) conclaveString("pm_hosted_by_organizer") else conclaveString("pm_hosted_by", hostName),
            style = MaterialTheme.typography.bodyMedium,
            color = scheme.onSurfaceVariant,
            modifier = Modifier.testTag("webinar.host"),
        )
        if (NativeRouteFlags.shared.premeetingFixture.isNotEmpty()) {

            val readout = "webinar.header.compositions " + WebinarLandingDiagnostics.headerCompositions +
                " countdown " + WebinarLandingDiagnostics.countdownCompositions
            Box(Modifier.size(1.dp).testTag("webinar.header.compositions").semantics { contentDescription = readout })
        }
    }
}

@Composable
private fun WebinarEarlyContent(premeeting: PremeetingPresenter, snapshot: WebinarLandingSnapshot, snackbarHostState: SnackbarHostState) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val scheme = MaterialTheme.colorScheme
    ConclaveCard(Modifier.testTag("webinar.early")) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(conclaveString("pm_early_title"), style = MaterialTheme.typography.titleMedium)
            if (snapshot.startsAtMillis > 0.0) {
                CountdownText(startsAtMillis = snapshot.startsAtMillis)
            }
            if (snapshot.earlyEntryMinutes > 0) {
                Text(
                    conclavePlural("pm_lobby_opens", snapshot.earlyEntryMinutes, snapshot.earlyEntryMinutes),
                    style = MaterialTheme.typography.bodyMedium,
                    color = scheme.onSurfaceVariant,
                    modifier = Modifier.testTag("webinar.opensNote"),
                )
            }
        }
    }
    if (snapshot.startsAtMillis > 0.0) {
        val resolverDisabled = premeeting.webinarCalendarResolverDisabled
        ConclaveButton(conclaveString("pm_add_to_calendar"), ConclaveButtonRole.Tonal, "webinar.calendar", onClick = {
            val opened = openWebinarCalendarEditor(context, snapshot, resolverDisabled)
            if (!opened) {
                val message = conclaveStringOf(context, "pm_no_calendar_app")
                scope.launch { snackbarHostState.showSnackbar(message) }
            }
        })
    }
    if (snapshot.link.isNotEmpty()) {
        val shareTitle = if (snapshot.title.isEmpty()) conclaveString("pm_webinar_title") else snapshot.title
        ConclaveButton(conclaveString("pm_share_link"), ConclaveButtonRole.Tonal, "webinar.share", icon = ConclaveIcons.ShareFill0,
            onClick = { NativeMeetingShare.shareText(title = shareTitle, text = snapshot.link) })
    }
}

@Composable
private fun WebinarOpenContent(premeeting: PremeetingPresenter, snapshot: WebinarLandingSnapshot) {
    val scheme = MaterialTheme.colorScheme
    val routeId = snapshot.routeId
    if (snapshot.needsName) {
        var name by remember(routeId) { mutableStateOf(premeeting.webinarNameText) }
        Column {
            ConclaveTextField(
                label = conclaveString("pm_your_name"),
                value = name,
                onValueChange = { raw ->

                    val capped = DisplayNamePolicy.capped(raw)
                    name = capped
                    premeeting.setWebinarName(capped)
                },
                kind = ConclaveTextFieldKind.Name,
                identifier = "webinar.name",
                onSubmit = { premeeting.startWatching() },
            )
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(conclaveString("pm_webinar_name_reason"), style = MaterialTheme.typography.bodySmall,
                    color = scheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                ConclaveCharacterCounter(count = name.length, limit = snapshot.nameLimit,
                    visibleFrom = DisplayNamePolicy.counterThreshold, identifier = "webinar.name.counter")
            }
        }
    }
    if (snapshot.needsInviteCode) {
        var code by remember(routeId) { mutableStateOf(premeeting.webinarInviteText) }
        Column {
            ConclaveTextField(
                label = conclaveString("pm_invite_code"),
                value = code,
                onValueChange = { raw ->
                    code = raw
                    premeeting.setWebinarInviteCode(raw)
                },
                kind = ConclaveTextFieldKind.Code,
                identifier = "webinar.invite",
                error = if (snapshot.inviteCodeInvalid) conclaveString("pm_invite_invalid") else null,
                onSubmit = { premeeting.startWatching() },
            )
            if (!snapshot.inviteCodeInvalid) {
                Text(conclaveString("pm_webinar_invite_footer"), style = MaterialTheme.typography.bodySmall,
                    color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
    Text(conclaveString("pm_attendee_note"), style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant,
        modifier = Modifier.testTag("webinar.attendeeNote"))
}

@Composable
private fun WebinarProgress(premeeting: PremeetingPresenter, snapshot: WebinarLandingSnapshot) {
    ConclaveFullScreenStatus(title = webinarProgressTitle(snapshot.status), message = snapshot.title,
        modifier = Modifier.testTag("webinar.progress")) {
        ConclaveButton(conclaveString("ds_cancel"), ConclaveButtonRole.Tonal, "webinar.cancel", onClick = { premeeting.cancelJoin() })
    }
}

@Composable
private fun WebinarStatusMessage(premeeting: PremeetingPresenter, snapshot: WebinarLandingSnapshot) {
    val message = listOf(snapshot.title, webinarMessageBody(snapshot.status)).filter { it.isNotEmpty() }.joinToString("\n")
    ConclaveFullScreenStatus(title = webinarMessageTitle(snapshot.status), message = message, modifier = Modifier.testTag("webinar.status")) {
        if (snapshot.action == WebinarLandingAction.tryAgain) {
            ConclaveButton(conclaveString("ds_try_again"), ConclaveButtonRole.Primary, "webinar.status.retry",
                onClick = { premeeting.retryWebinar() })
        } else {
            ConclaveButton(conclaveString("pm_back_home"), ConclaveButtonRole.Tonal, "webinar.status.retry",
                onClick = { premeeting.webinarBackHome() })
        }
    }
}

@Composable
private fun WebinarAnnouncer(routeId: Int, status: WebinarLandingStatus?) {
    val context = LocalContext.current
    var previous by remember(routeId) { mutableStateOf(status) }
    var announcement by remember(routeId) { mutableStateOf("") }
    LaunchedEffect(routeId, status) {
        val prior = previous
        previous = status
        if (status != null && prior != null && prior != status && WebinarLandingPolicy.announces(status)) {
            announcement = webinarAnnouncementOf(context, status)
        }
    }
    if (announcement.isNotEmpty()) {
        val text = announcement
        Box(Modifier.size(1.dp).testTag("webinar.announcement").semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = text
        })
    }
}

internal fun openWebinarCalendarEditor(context: Context, snapshot: WebinarLandingSnapshot, resolverDisabled: Boolean): Boolean {
    if (resolverDisabled) return false
    val title = if (snapshot.title.isEmpty()) conclaveStringOf(context, "pm_webinar_title") else snapshot.title
    val end = WebinarLandingPolicy.eventEndMillis(startsAtMillis = snapshot.startsAtMillis, endsAtMillis = snapshot.endsAtMillis)
    val intent = webinarCalendarIntent(title = title, startMillis = snapshot.startsAtMillis.toLong(), endMillis = end.toLong(),
        link = snapshot.link)
    return try {
        context.startActivity(intent)
        true
    } catch (e: ActivityNotFoundException) {
        false
    }
}

internal fun webinarCalendarIntent(title: String, startMillis: Long, endMillis: Long, link: String): Intent =
    Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
        .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, startMillis)
        .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, endMillis)
        .putExtra(CalendarContract.Events.TITLE, title)
        .putExtra(CalendarContract.Events.DESCRIPTION, link)

@Composable
private fun webinarTagTitle(tag: WebinarLandingTag): String = when (tag) {
    WebinarLandingTag.live -> conclaveString("pm_tag_live")
    WebinarLandingTag.startsSoon -> conclaveString("pm_tag_starts_soon")
    WebinarLandingTag.ended -> conclaveString("pm_tag_ended")
    else -> ""
}

@Composable
private fun webinarProgressTitle(status: WebinarLandingStatus): String = when (status) {
    WebinarLandingStatus.almostThere -> conclaveString("pm_almost_there")
    WebinarLandingStatus.waitingForHost -> conclaveString("pm_waiting_host_start")
    else -> conclaveString("pm_getting_you_in")
}

@Composable
private fun webinarMessageTitle(status: WebinarLandingStatus): String = conclaveString(webinarMessageTitleName(status))

@Composable
private fun webinarMessageBody(status: WebinarLandingStatus): String {
    val name = webinarMessageBodyName(status)
    return if (name.isEmpty()) "" else conclaveString(name)
}

internal fun webinarMessageTitleName(status: WebinarLandingStatus): String = when (status) {
    WebinarLandingStatus.locked -> "pm_webinar_locked"
    WebinarLandingStatus.full -> "pm_webinar_full"
    WebinarLandingStatus.unavailable -> "pm_webinar_unavailable"
    WebinarLandingStatus.ended -> "pm_webinar_ended_title"
    WebinarLandingStatus.cancelled -> "pm_webinar_cancelled_title"
    else -> "pm_snag_title"
}

internal fun webinarMessageBodyName(status: WebinarLandingStatus): String = when (status) {
    WebinarLandingStatus.ended -> "pm_webinar_ended_body"
    WebinarLandingStatus.cancelled -> "pm_webinar_cancelled_body"
    WebinarLandingStatus.failed -> "pm_webinar_load_failed"
    else -> ""
}

private fun webinarAnnouncementOf(context: Context, status: WebinarLandingStatus): String = when (status) {
    WebinarLandingStatus.openNow -> conclaveStringOf(context, "pm_start_watching")
    WebinarLandingStatus.waitingForHost -> conclaveStringOf(context, "pm_waiting_host_start")
    WebinarLandingStatus.ended -> conclaveStringOf(context, "pm_webinar_ended_title")
    WebinarLandingStatus.cancelled -> conclaveStringOf(context, "pm_webinar_cancelled_title")
    else -> ""
}

internal object WebinarLandingDiagnostics {
    var headerCompositions = 0
    var countdownCompositions = 0
}
