package conclave.module

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import android.text.format.DateUtils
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.launch

private const val WEBINAR_SCROLLED_ACTION_FONT_SCALE = 1.5f

@Composable
internal fun WebinarLandingScreen(premeeting: PremeetingPresenter, key: PremeetingKey.WebinarLandingKey, onBack: () -> Unit) {
    val routeId = key.routeId
    DisposableEffect(premeeting, routeId) {
        premeeting.webinarDidAppear(routeId = routeId)
        onDispose { premeeting.webinarDidDisappear(routeId = routeId) }
    }
    WebinarLifecycleEffect(premeeting)
    val snapshot = premeeting.webinar?.takeIf { it.routeId == routeId }
    val card = snapshot?.card
    val joining = card?.button == WebinarCardButton.joining
    val buttonsInScroll = LocalDensity.current.fontScale > WEBINAR_SCROLLED_ACTION_FONT_SCALE
    BackHandler(enabled = joining) { onBack() }
    val snackbarHostState = remember { SnackbarHostState() }
    Scaffold(
        topBar = {
            ConclaveTopBar(leading = {
                if (joining) {
                    ConclaveIconButton(conclaveString("pm_cancel_joining"), ConclaveIcons.CloseFill0, "webinar.cancel",
                        onClick = { premeeting.cancelJoin() })
                } else {
                    ConclaveBackButton(toCall = false, onClick = onBack, identifier = "webinar.back")
                }
            })
        },
        bottomBar = {
            if (snapshot != null && card != null && !buttonsInScroll) {
                Box(
                    Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)
                        .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)),
                    contentAlignment = Alignment.TopCenter,
                ) {
                    WebinarButtons(premeeting, snapshot, card, snackbarHostState,
                        Modifier.widthIn(max = PremeetingLayoutPolicy.homeContentMaxWidth.dp)
                            .padding(horizontal = ConclaveBrandMetrics.margin, vertical = 12.dp))
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets.safeDrawing,
        modifier = Modifier.dismissKeyboardOnInteraction().testTag("webinar"),
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding), contentAlignment = Alignment.TopCenter) {
            if (snapshot == null || card == null) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    ConclaveLoadingStatus(identifier = "webinar.loading", label = conclaveString("pm_loading_webinar"))
                }
            } else {
                Column(
                    modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).wrapContentWidth()
                        .widthIn(max = PremeetingLayoutPolicy.homeContentMaxWidth.dp).fillMaxWidth()
                        .padding(horizontal = ConclaveBrandMetrics.margin, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(20.dp),
                ) {
                    WebinarHeader(snapshot.title, WebinarLandingCopy.place(LocalContext.current, snapshot))
                    WebinarStatusCard(snapshot, card)
                    if (card.button == WebinarCardButton.startWatching || joining) {
                        WebinarQuestions(premeeting, snapshot, enabled = !joining)
                    }
                    if (buttonsInScroll) WebinarButtons(premeeting, snapshot, card, snackbarHostState)
                }
            }
            if (snapshot != null) WebinarAnnouncer(snapshot, card)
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
private fun WebinarHeader(title: String, place: String) {
    SideEffect { WebinarLandingDiagnostics.headerCompositions += 1 }
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(
            if (title.isEmpty()) conclaveString("pm_webinar_fallback_title") else title,
            style = conclaveHeadingStyle(23),
            modifier = Modifier.semantics { heading() }.testTag("webinar.title"),
        )
        if (place.isNotEmpty()) {
            Text(place, style = MaterialTheme.typography.bodyLarge.copy(letterSpacing = 0.sp),
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("webinar.host"))
        }
        if (NativeRouteFlags.shared.premeetingFixture.isNotEmpty()) {
            val readout = "webinar.header.compositions " + WebinarLandingDiagnostics.headerCompositions +
                " countdown " + WebinarLandingDiagnostics.countdownCompositions
            Box(Modifier.size(1.dp).testTag("webinar.header.compositions").semantics { contentDescription = readout })
        }
    }
}

@Composable
private fun WebinarStatusCard(snapshot: WebinarLandingSnapshot, card: WebinarCard) {
    ConclaveCard(Modifier.testTag("webinar.card." + card.title.rawValue)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (card.title == WebinarCardTitle.startsIn) {
                CountdownText(startsAtMillis = snapshot.startsAtMillis)
            } else {
                Text(conclaveString(WebinarLandingCopy.titleName(card.title)), style = MaterialTheme.typography.titleLarge)
            }
            Text(WebinarLandingCopy.detail(LocalContext.current, card.detail, snapshot), style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("webinar.card.detail"))
        }
    }
}

@Composable
private fun WebinarButtons(
    premeeting: PremeetingPresenter, snapshot: WebinarLandingSnapshot, card: WebinarCard, snackbarHostState: SnackbarHostState,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val resolverDisabled = premeeting.webinarCalendarResolverDisabled
    val quiet = card.button == WebinarCardButton.leave || card.button == WebinarCardButton.home
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ConclaveButton(
            title = conclaveString(WebinarLandingCopy.buttonName(card.button)),
            role = if (quiet) ConclaveButtonRole.Tonal else ConclaveButtonRole.Primary,
            identifier = "webinar." + card.button.rawValue,
            enabled = card.button != WebinarCardButton.startWatching || snapshot.isPrimaryEnabled,
            pending = card.button == WebinarCardButton.joining,
            onClick = {
                when (card.button) {
                    WebinarCardButton.addToCalendar -> if (!openWebinarCalendarEditor(context, snapshot, resolverDisabled)) {
                        scope.launch { snackbarHostState.showSnackbar(conclaveStringOf(context, "pm_no_calendar_app")) }
                    }
                    WebinarCardButton.startWatching -> premeeting.startWatching()
                    WebinarCardButton.tryAgain -> premeeting.retryWebinar()
                    WebinarCardButton.leave, WebinarCardButton.home -> premeeting.webinarBackHome()
                    WebinarCardButton.joining -> Unit
                }
            },
        )
        if (card.button == WebinarCardButton.addToCalendar && snapshot.link.isNotEmpty()) {
            val shareTitle = if (snapshot.title.isEmpty()) conclaveString("pm_webinar_title") else snapshot.title
            ConclaveButton(conclaveString("pm_share_link"), ConclaveButtonRole.Tonal, "webinar.share",
                onClick = { NativeMeetingShare.shareText(title = shareTitle, text = snapshot.link) })
        }
        if (card.asksAgreement) LegalAgreementLine(LegalAgreement.joining)
    }
}

@Composable
private fun WebinarQuestions(premeeting: PremeetingPresenter, snapshot: WebinarLandingSnapshot, enabled: Boolean) {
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
                enabled = enabled,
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
                enabled = enabled,
                error = if (snapshot.inviteCodeInvalid) conclaveString("pm_invite_invalid") else null,
                onSubmit = { premeeting.startWatching() },
            )
            if (!snapshot.inviteCodeInvalid) {
                Text(conclaveString("pm_webinar_invite_footer"), style = MaterialTheme.typography.bodySmall,
                    color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}

@Composable
internal fun WebinarAnnouncer(snapshot: WebinarLandingSnapshot, card: WebinarCard?) {
    val context = LocalContext.current
    var previous by remember(snapshot.routeId) { mutableStateOf(card) }
    var announcement by remember(snapshot.routeId) { mutableStateOf("") }
    LaunchedEffect(snapshot.routeId, card) {
        val prior = previous
        previous = card
        if (card == null) return@LaunchedEffect
        if (card.button == WebinarCardButton.joining && prior?.button != WebinarCardButton.joining) {
            announcement = conclaveStringOf(context, "pm_joining")
        } else if (card.announces(prior)) {
            announcement = conclaveStringOf(context, WebinarLandingCopy.titleName(card.title)) + ". " +
                WebinarLandingCopy.detail(context, card.detail, snapshot)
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

internal object WebinarLandingCopy {
    fun titleName(title: WebinarCardTitle): String = when (title) {
        WebinarCardTitle.startsIn, WebinarCardTitle.startingSoon -> "pm_webinar_starting_soon"
        WebinarCardTitle.live -> "pm_webinar_live"
        WebinarCardTitle.ended -> "pm_webinar_ended"
        WebinarCardTitle.cancelled -> "pm_webinar_cancelled"
        WebinarCardTitle.locked -> "pm_webinar_locked"
        WebinarCardTitle.full -> "pm_webinar_full"
        WebinarCardTitle.notAvailable -> "pm_webinar_not_available"
        WebinarCardTitle.couldNotLoad -> "pm_webinar_couldnt_load"
        WebinarCardTitle.couldNotJoin -> "pm_couldnt_join"
    }

    fun detailName(detail: WebinarCardDetail): String = when (detail) {
        WebinarCardDetail.opensBefore -> "pm_lobby_opens"
        WebinarCardDetail.opensAtStart -> "pm_webinar_opens_at_start"
        WebinarCardDetail.hostGettingReady -> "pm_webinar_host_getting_ready"
        WebinarCardDetail.listenOnly -> "pm_webinar_listen_only"
        WebinarCardDetail.askForRecording -> "pm_webinar_ask_for_recording"
        WebinarCardDetail.askForUpdate -> "pm_webinar_ask_for_update"
        WebinarCardDetail.noOneElse -> "pm_webinar_no_one_else"
        WebinarCardDetail.noRoom -> "pm_webinar_no_room"
        WebinarCardDetail.checkLink -> "pm_webinar_check_link"
        WebinarCardDetail.checkConnection -> "pm_card_check_connection"
    }

    fun detail(context: Context, detail: WebinarCardDetail, snapshot: WebinarLandingSnapshot): String = when (detail) {
        WebinarCardDetail.opensBefore ->
            conclavePluralOf(context, detailName(detail), snapshot.earlyEntryMinutes, snapshot.earlyEntryMinutes)
        WebinarCardDetail.hostGettingReady ->
            if (snapshot.hostName.isEmpty()) conclaveStringOf(context, "pm_webinar_someone_getting_ready")
            else conclaveStringOf(context, detailName(detail), snapshot.hostName)
        else -> conclaveStringOf(context, detailName(detail))
    }

    fun buttonName(button: WebinarCardButton): String = when (button) {
        WebinarCardButton.addToCalendar -> "pm_add_to_calendar"
        WebinarCardButton.startWatching -> "pm_start_watching"
        WebinarCardButton.joining -> "pm_joining"
        WebinarCardButton.tryAgain -> "ds_try_again"
        WebinarCardButton.leave -> "pm_webinar_leave"
        WebinarCardButton.home -> "pm_webinar_home"
    }

    fun place(context: Context, snapshot: WebinarLandingSnapshot): String {
        if (snapshot.startsAtMillis <= 0.0) return snapshot.hostName
        val at = snapshot.startsAtMillis.toLong()
        val time = DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_TIME)
        val withHost = snapshot.hostName.isNotEmpty()
        val start = when {
            DateUtils.isToday(at) -> conclaveStringOf(context, if (withHost) "pm_webinar_today" else "pm_webinar_today_alone", time)
            DateUtils.isToday(at - DateUtils.DAY_IN_MILLIS) ->
                conclaveStringOf(context, if (withHost) "pm_webinar_tomorrow" else "pm_webinar_tomorrow_alone", time)
            else -> DateUtils.formatDateTime(context, at,
                DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_MONTH)
        }
        return if (withHost) snapshot.hostName + ", " + start else start
    }
}

internal object WebinarLandingDiagnostics {
    var headerCompositions = 0
    var countdownCompositions = 0
}
