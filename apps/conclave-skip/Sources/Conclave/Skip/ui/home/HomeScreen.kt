package conclave.module

import android.content.Context
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun HomeScreen(premeeting: PremeetingPresenter, modifier: Modifier = Modifier) {
    val home = premeeting.home
    val cache = remember { HomeRowsCache() }
    val rows = cache.rows(home)
    val appContext = LocalContext.current.applicationContext
    val shortcutEntries = RecentShortcuts.entries(home)
    LaunchedEffect(shortcutEntries) {
        withContext(Dispatchers.IO) { RecentShortcuts.publish(appContext, shortcutEntries) }
    }
    val card = home.card
    Scaffold(
        modifier = modifier.fillMaxSize(),
        topBar = { HomeTopBar(home) { premeeting.openAccount() } },
        bottomBar = {
            HomeActionDock(needsUpdate = home.updateRequired, onUpdate = { premeeting.openStoreListing() },
                onNewMeeting = { premeeting.newMeeting() }, onJoin = { premeeting.openJoinSheet() })
        },
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal),
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                modifier = Modifier.fillMaxSize().testTag("home.list"),
                horizontalAlignment = Alignment.CenterHorizontally,
                contentPadding = PaddingValues(bottom = 20.dp),
            ) {
                if (home.noticeKind != HomeNoticeKind.none) {
                    item("notice") {
                        Box(Modifier.homeColumn()) {
                            HomeNoticeBanner(home.noticeKind, onDismiss = { premeeting.dismissHomeNotice() },
                                onSignIn = { premeeting.openAccount() })
                        }
                    }
                }
                if (card != null) {
                    item("card") {
                        HomeCardItem(card, onRejoin = { premeeting.rejoin() }, onDismiss = { premeeting.dismissHomeCard() },
                            modifier = Modifier.homeColumn().padding(top = 20.dp))
                    }
                }
                if (rows.isNotEmpty()) {
                    item("recent_header") {
                        Text(conclaveString("pm_recent"), style = conclaveHeadingStyle(22),
                            modifier = Modifier.homeColumn().padding(top = 20.dp, bottom = 14.dp).semantics { heading() }.testTag("home.recent.header"))
                    }
                    itemsIndexed(rows, key = { _, row -> row.id }, contentType = { _, _ -> "recent" }) { index, row ->
                        RecentRowItem(
                            row = row,
                            isFirst = index == 0,
                            isLast = index == rows.lastIndex,
                            canJoin = !home.updateRequired,
                            onOpen = { premeeting.openRecent(id = row.id) },
                            onRemove = { premeeting.removeRecent(id = row.id) },
                            modifier = Modifier.animateItem().homeColumn(),
                        )
                    }
                }
            }
        }
    }
}

private fun Modifier.homeColumn(): Modifier =
    widthIn(max = PremeetingLayoutPolicy.homeContentMaxWidth.dp + ConclaveBrandMetrics.margin * 2)
        .fillMaxWidth().padding(horizontal = ConclaveBrandMetrics.margin)

@Composable
private fun HomeTopBar(home: HomeSnapshot, onAccount: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
        contentAlignment = Alignment.TopCenter,
    ) {
        Row(Modifier.homeColumn().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            ConclaveWordmark()
            Spacer(Modifier.weight(1f))
            if (home.isSignedIn) {
                HomeAccountButton(home.accountName, home.accountSeed, onAccount)
            } else {
                ConclaveSignInButton("home.signIn", onAccount)
            }
        }
    }
}

@Composable
private fun HomeAccountButton(name: String, seed: String, onClick: () -> Unit) {
    val description = if (name.isNotEmpty()) conclaveString("pm_account_named", name) else conclaveString("pm_account")
    IconButton(onClick = onClick, modifier = Modifier.offset(x = 7.dp).testTag("home.account")) {
        ConclaveAvatar(identity = ConclaveAvatarIdentity.make(name = name, id = seed), diameter = 34.dp, standaloneLabel = description)
    }
}

@Composable
private fun HomeActionDock(needsUpdate: Boolean, onUpdate: () -> Unit, onNewMeeting: () -> Unit, onJoin: () -> Unit) {
    BoxWithConstraints(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)),
        contentAlignment = Alignment.TopCenter,
    ) {
        val main: @Composable (Modifier) -> Unit = { slot ->
            if (needsUpdate) {
                ConclaveButton(conclaveString("pm_update_title"), ConclaveButtonRole.Primary, "home.update.action", onUpdate, slot)
            } else {
                ConclaveButton(conclaveString("pm_new_meeting"), ConclaveButtonRole.Primary, "home.newMeeting", onNewMeeting, slot,
                    icon = ConclaveIcons.AddFill0)
            }
        }
        val join: @Composable (Modifier) -> Unit = { slot ->
            ConclaveButton(conclaveString("pm_join_with_code"), ConclaveButtonRole.Tonal, "home.join", onJoin, slot,
                enabled = !needsUpdate, icon = ConclaveIcons.KeyboardFill0)
        }
        val dock = Modifier.homeColumn().padding(top = 12.dp, bottom = 12.dp)
        if (PremeetingLayoutPolicy.pairsHomeActions(width = maxWidth.value.toDouble())) {
            Row(dock.height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                main(Modifier.weight(1f).fillMaxHeight())
                join(Modifier.weight(1f).fillMaxHeight())
            }
        } else {
            Column(dock, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                main(Modifier)
                join(Modifier)
            }
        }
    }
}

@Composable
private fun HomeNoticeBanner(kind: HomeNoticeKind, onDismiss: () -> Unit, onSignIn: () -> Unit) {
    val actions = if (kind == HomeNoticeKind.sessionExpired) {
        listOf(ConclaveBannerAction(conclaveString("pm_sign_in"), "home.notice.signIn", onClick = onSignIn))
    } else {
        emptyList()
    }
    ConclaveBanner(
        kind = ConclaveBannerKind.Info,
        text = homeNoticeText(kind),
        identifier = "home.notice",
        inCall = false,
        modifier = Modifier.padding(top = 12.dp),
        actions = actions,
        onDismiss = onDismiss,
    )
}

@Composable
internal fun homeNoticeText(kind: HomeNoticeKind): String = when (kind) {
    HomeNoticeKind.invalidLink -> conclaveString("pm_notice_invalid_link")
    HomeNoticeKind.sessionExpired -> conclaveString("pm_notice_session_expired")
    HomeNoticeKind.movedToAudience -> conclaveString("pm_notice_moved_to_audience")
    HomeNoticeKind.none -> ""
}

@Composable
internal fun HomeCardItem(card: HomeCard, onRejoin: () -> Unit, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    val context = LocalContext.current
    val title = HomeCardCopy.title(context, card)
    val detail = HomeCardCopy.detail(context, card)
    val stacked = card.kind.canRejoin && LocalDensity.current.fontScale > HOME_STACKED_FONT_SCALE
    val words: @Composable (Modifier) -> Unit = { slot ->
        Column(
            slot.semantics(mergeDescendants = true) { if (card.kind != HomeCardKind.left) liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(title, style = homeRowTitleStyle(), maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (detail.isNotEmpty()) Text(detail, style = homeRowDetailStyle(), color = scheme.onSurfaceVariant)
        }
    }
    val action: @Composable () -> Unit = {
        if (card.kind.canRejoin) {
            val rejoinLabel = conclaveString("pm_rejoin_named", card.roomLabel)
            ConclaveBrandButton(conclaveString("pm_rejoin"), isMain = false, identifier = "home.rejoin", onClick = onRejoin,
                modifier = Modifier.semantics { contentDescription = rejoinLabel }, compact = true)
        } else if (card.kind.canDismiss) {
            ConclaveIconButton(conclaveString("ds_dismiss"), ConclaveIcons.CloseFill0, "home.card.dismiss", onClick = onDismiss,
                modifier = Modifier.offset(x = 12.dp), tint = scheme.onSurfaceVariant)
        }
    }
    ConclaveCard(modifier.testTag("home.card." + card.kind.rawValue)) {
        if (stacked) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                words(Modifier)
                action()
            }
        } else {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 80.dp).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                words(Modifier.weight(1f))
                action()
            }
        }
    }
}

internal object HomeCardCopy {
    fun title(context: Context, card: HomeCard): String = when (card.kind) {
        HomeCardKind.left -> card.roomLabel
        HomeCardKind.lostConnection -> conclaveStringOf(context, "pm_home_lost_connection")
        HomeCardKind.moved -> conclaveStringOf(context, if (card.isWebinar) "pm_home_webinar_moved" else "pm_home_moved")
        HomeCardKind.endedByHost -> conclaveStringOf(context, if (card.isWebinar) "pm_home_webinar_ended" else "pm_home_ended_by_host")
        HomeCardKind.closed -> conclaveStringOf(context, if (card.isWebinar) "pm_home_webinar_ended" else "pm_card_meeting_ended")
        HomeCardKind.removed -> conclaveStringOf(context, "pm_home_removed")
        HomeCardKind.updateNeeded -> conclaveStringOf(context, "pm_card_update_needed")
    }

    fun detail(context: Context, card: HomeCard): String = when (card.kind) {
        HomeCardKind.left -> conclaveStringOf(context, "pm_left_at", card.endedAtText)
        HomeCardKind.lostConnection, HomeCardKind.removed -> card.roomLabel
        HomeCardKind.moved -> conclaveStringOf(context, "pm_home_moved_detail")
        HomeCardKind.endedByHost, HomeCardKind.closed ->
            listOf(card.roomLabel, length(context, card.minutes)).filter { it.isNotEmpty() }.joinToString(", ")
        HomeCardKind.updateNeeded -> conclaveStringOf(context, "pm_card_version_too_old")
    }

    private fun length(context: Context, minutes: Int): String = when {
        minutes <= 0 -> ""
        minutes < 60 -> conclaveStringOf(context, "pm_length_minutes", minutes)
        minutes % 60 == 0 -> conclaveStringOf(context, "pm_length_hours", minutes / 60)
        else -> conclaveStringOf(context, "pm_length_hours_minutes", minutes / 60, minutes % 60)
    }
}

private const val HOME_STACKED_FONT_SCALE = 1.5f

@Composable
private fun homeRowTitleStyle(): TextStyle =
    MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp, letterSpacing = 0.sp, fontWeight = FontWeight.Medium)

@Composable
private fun homeRowDetailStyle(): TextStyle = MaterialTheme.typography.bodyMedium.copy(letterSpacing = 0.sp)

private fun Modifier.homeRowSurface(isFirst: Boolean, isLast: Boolean, fill: Color, line: Color): Modifier {
    val radius = DesignTokens.radiusCard.dp
    val shape = RoundedCornerShape(
        topStart = if (isFirst) radius else 0.dp, topEnd = if (isFirst) radius else 0.dp,
        bottomEnd = if (isLast) radius else 0.dp, bottomStart = if (isLast) radius else 0.dp,
    )
    return clip(shape).drawBehind {
        drawRect(fill)
        val stroke = 1.dp.toPx()
        val corner = radius.toPx()
        val top = if (isFirst) stroke / 2f else -corner * 2f
        val bottom = if (isLast) size.height - stroke / 2f else size.height + corner * 2f
        drawRoundRect(line, topLeft = Offset(stroke / 2f, top), size = Size(size.width - stroke, bottom - top),
            cornerRadius = CornerRadius(corner - stroke / 2f), style = Stroke(stroke))
        if (!isLast) {
            val inset = 16.dp.toPx()
            val start = if (layoutDirection == LayoutDirection.Ltr) inset else 0f
            drawRect(line, topLeft = Offset(start, size.height - stroke), size = Size(size.width - inset, stroke))
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RecentRowItem(
    row: HomeRecentUi, isFirst: Boolean, isLast: Boolean, canJoin: Boolean, onOpen: () -> Unit, onRemove: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = rememberConclaveHaptics()
    var menuOpen by remember { mutableStateOf(false) }
    val scheme = MaterialTheme.colorScheme
    val link = if (row.isWebinar) EntryPolicies.recentLink(roomId = row.roomId, isWebinar = true)
    else MeetingLinkBuilder.url(roomCode = row.roomId, clientId = null)
    val shareSubject = conclaveString("ds_share_subject")
    val shareText = conclaveString("ds_share_text", link)
    val moreLabel = conclaveString("pm_more_options_for", row.title)
    val joinTitle = conclaveString("pm_join")
    val copyTitle = conclaveString("pm_copy_link")
    val shareTitle = conclaveString("pm_share_invite")
    val removeTitle = conclaveString("pm_remove_from_recents")
    val subtitle = when (row.role) {
        RecentRole.host -> row.relativeTime + " · " + conclaveString("ds_tag_host")
        RecentRole.attendee -> row.relativeTime + " · " + conclaveString("pm_tag_webinar")
        RecentRole.participant -> row.relativeTime
    }
    val copy = {
        ClipboardHelper.copyToClipboard(text = link, label = row.title)
        haptics.gesture(FeedbackKind.linkCopied)
        Unit
    }
    val share = { NativeMeetingShare.shareMeetingLink(link = link, subject = shareSubject, text = shareText, title = row.title); Unit }
    val sections = remember(joinTitle, copyTitle, shareTitle, removeTitle, canJoin) {
        listOf(
            MenuSectionModel(id = "open", items = skip.lib.Array(listOf(
                MenuItemModel(id = "join", title = joinTitle, concept = "", role = MenuItemRole.normal, isOn = false,
                    isEnabled = canJoin, disabledReason = ""),
                MenuItemModel(id = "copy", title = copyTitle, concept = "", role = MenuItemRole.normal, isOn = false,
                    isEnabled = true, disabledReason = ""),
                MenuItemModel(id = "share", title = shareTitle, concept = "", role = MenuItemRole.normal, isOn = false,
                    isEnabled = true, disabledReason = ""),
            ))),
            MenuSectionModel(id = "remove", items = skip.lib.Array(listOf(
                MenuItemModel(id = "remove", title = removeTitle, concept = "", role = MenuItemRole.destructive,
                    isOn = false, isEnabled = true, disabledReason = ""),
            ))),
        )
    }
    val stacked = LocalDensity.current.fontScale > HOME_STACKED_FONT_SCALE
    val joinText: @Composable () -> Unit = {
        Text(joinTitle, style = homeRowDetailStyle().copy(fontSize = 15.sp), fontWeight = FontWeight.SemiBold,
            color = if (canJoin) scheme.primary else scheme.onSurfaceVariant,
            maxLines = 1, modifier = Modifier.clearAndSetSemantics { })
    }
    Row(
        modifier = modifier.fillMaxWidth()
            .homeRowSurface(isFirst, isLast, scheme.surfaceContainerLow, scheme.outlineVariant)
            .testTag("home.recent." + row.id)
            .combinedClickable(
                enabled = canJoin,
                onClick = onOpen,
                onLongClick = {
                    haptics.gesture(FeedbackKind.longPress)
                    menuOpen = true
                },
                onLongClickLabel = moreLabel,
                hapticFeedbackEnabled = false,
            )
            .semantics {
                customActions = listOfNotNull(
                    if (canJoin) CustomAccessibilityAction(joinTitle) { onOpen(); true } else null,
                    CustomAccessibilityAction(copyTitle) { copy(); true },
                    CustomAccessibilityAction(shareTitle) { share(); true },
                    CustomAccessibilityAction(removeTitle) { onRemove(); true },
                )
            }
            .heightIn(min = 66.dp).padding(start = 16.dp, end = 4.dp).padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(row.title, style = homeRowTitleStyle(), color = scheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(subtitle, style = homeRowDetailStyle(), color = scheme.onSurfaceVariant)
            if (stacked) joinText()
        }
        if (!stacked) joinText()
        Box {
            IconButton(onClick = { menuOpen = true }, modifier = Modifier.testTag("home.recent.more." + row.id)) {
                Icon(ConclaveIcons.MoreVertFill0, contentDescription = moreLabel, tint = scheme.onSurfaceVariant)
            }
            ConclaveDropdownMenu(
                expanded = menuOpen,
                onDismissRequest = { menuOpen = false },
                sections = sections,
                identifier = "home.recent.menu." + row.id,
                onSelect = { item ->
                    menuOpen = false
                    when (item.id) {
                        "join" -> onOpen()
                        "copy" -> copy()
                        "share" -> share()
                        "remove" -> onRemove()
                    }
                },
                icon = { null },
            )
        }
    }
}
