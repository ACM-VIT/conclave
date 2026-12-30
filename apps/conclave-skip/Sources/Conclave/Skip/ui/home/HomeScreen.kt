package conclave.module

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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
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
    var noticeHeightPx by remember { mutableIntStateOf(0) }
    val card = home.rejoin
    Scaffold(
        modifier = modifier.fillMaxSize(),
        topBar = { HomeTopBar(home) { premeeting.openAccount() } },
        bottomBar = { HomeActionDock(onNewMeeting = { premeeting.newMeeting() }, onJoin = { premeeting.openJoinSheet() }) },
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal),
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                modifier = Modifier.fillMaxSize().testTag("home.list"),
                horizontalAlignment = Alignment.CenterHorizontally,
                contentPadding = PaddingValues(bottom = 20.dp),
            ) {
                item("notices") {
                    Column(Modifier.homeColumn().onSizeChanged { noticeHeightPx = it.height }) {
                        if (home.updateRequired) {
                            HomeUpdateBanner { premeeting.openStoreListing() }
                        }
                        if (home.noticeKind != HomeNoticeKind.none) {
                            HomeNoticeBanner(home.noticeKind, onDismiss = { premeeting.dismissHomeNotice() },
                                onSignIn = { premeeting.openAccount() })
                        }
                    }
                }
                if (card != null) {
                    item("rejoin") { RejoinCardItem(card, Modifier.homeColumn().padding(top = 20.dp)) { premeeting.rejoin() } }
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
                            onOpen = { premeeting.openRecent(id = row.id) },
                            onRemove = { premeeting.removeRecent(id = row.id) },
                            modifier = Modifier.animateItem().homeColumn(),
                        )
                    }
                }
            }
            if (rows.isEmpty() && card == null) {
                HomeEmptyMark(with(LocalDensity.current) { noticeHeightPx.toDp() })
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
private fun HomeActionDock(onNewMeeting: () -> Unit, onJoin: () -> Unit) {
    BoxWithConstraints(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)),
        contentAlignment = Alignment.TopCenter,
    ) {
        val newMeeting: @Composable (Modifier) -> Unit = { slot ->
            ConclaveButton(conclaveString("pm_new_meeting"), ConclaveButtonRole.Primary, "home.newMeeting", onNewMeeting, slot,
                icon = ConclaveIcons.AddFill0)
        }
        val join: @Composable (Modifier) -> Unit = { slot ->
            ConclaveButton(conclaveString("pm_join_with_code"), ConclaveButtonRole.Tonal, "home.join", onJoin, slot,
                icon = ConclaveIcons.KeyboardFill0)
        }
        val dock = Modifier.homeColumn().padding(top = 12.dp, bottom = 12.dp)
        if (PremeetingLayoutPolicy.pairsHomeActions(width = maxWidth.value.toDouble())) {
            Row(dock.height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                newMeeting(Modifier.weight(1f).fillMaxHeight())
                join(Modifier.weight(1f).fillMaxHeight())
            }
        } else {
            Column(dock, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                newMeeting(Modifier)
                join(Modifier)
            }
        }
    }
}

@Composable
private fun HomeEmptyMark(noticeHeight: Dp) {
    val label = conclaveString("pm_empty_title")
    BoxWithConstraints(
        Modifier.fillMaxSize().padding(horizontal = ConclaveBrandMetrics.margin, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        val width = min(min(ConclaveBrandMetrics.cameraWidth, maxWidth), maxHeight / HOME_MARK_RATIO)
        val fits = PremeetingLayoutPolicy.emptyMarkFits(availableHeight = maxHeight.value.toDouble(),
            noticeHeight = noticeHeight.value.toDouble(), markHeight = (width * HOME_MARK_RATIO).value.toDouble())
        ConclaveCameraMark(
            Modifier.width(width).alpha(if (fits) 1f else 0f).testTag("home.empty").semantics { contentDescription = label },
        )
    }
}

private const val HOME_MARK_RATIO = 0.647f

@Composable
private fun HomeUpdateBanner(onOpen: () -> Unit) {
    ConclaveBanner(
        kind = ConclaveBannerKind.Info,
        text = conclaveString("pm_update_body"),
        identifier = "home.update",
        inCall = false,
        modifier = Modifier.padding(top = 12.dp),
        actions = listOf(ConclaveBannerAction(conclaveString("pm_update_action"), "home.update.action", onClick = onOpen)),
    )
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
    HomeNoticeKind.endedByHost -> conclaveString("pm_notice_ended_by_host")
    HomeNoticeKind.roomClosed -> conclaveString("pm_notice_room_closed")
    HomeNoticeKind.invalidLink -> conclaveString("pm_notice_invalid_link")
    HomeNoticeKind.sessionExpired -> conclaveString("pm_notice_session_expired")
    HomeNoticeKind.movedToAudience -> conclaveString("pm_notice_moved_to_audience")
    HomeNoticeKind.none -> ""
}

@Composable
private fun RejoinCardItem(card: RejoinCard, modifier: Modifier = Modifier, onRejoin: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val subtitle = if (card.end == RecentEnd.connectionLost) {
        conclaveString("pm_connection_lost_at", card.endedAtText)
    } else {
        conclaveString("pm_left_at", card.endedAtText)
    }
    val rejoinLabel = conclaveString("pm_rejoin_named", card.title)
    val stacked = LocalDensity.current.fontScale > HOME_STACKED_FONT_SCALE
    val words: @Composable (Modifier) -> Unit = { slot ->
        Column(slot, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(card.title, style = homeRowTitleStyle(), maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(subtitle, style = homeRowDetailStyle(), color = scheme.onSurfaceVariant)
        }
    }
    val rejoin: @Composable () -> Unit = {
        ConclaveBrandButton(conclaveString("pm_rejoin"), isMain = false, identifier = "home.rejoin", onClick = onRejoin,
            modifier = Modifier.semantics { contentDescription = rejoinLabel }, compact = true)
    }
    ConclaveCard(modifier.testTag("home.rejoin.card")) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (stacked) {
                words(Modifier)
                rejoin()
            } else {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    words(Modifier.weight(1f))
                    rejoin()
                }
            }
            LegalAgreementLine(LegalAgreement.joining, textAlign = TextAlign.Start)
        }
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
    row: HomeRecentUi, isFirst: Boolean, isLast: Boolean, onOpen: () -> Unit, onRemove: () -> Unit, modifier: Modifier = Modifier,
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
    val sections = remember(joinTitle, copyTitle, shareTitle, removeTitle) {
        listOf(
            MenuSectionModel(id = "open", items = skip.lib.Array(listOf(
                MenuItemModel(id = "join", title = joinTitle, concept = "", role = MenuItemRole.normal, isOn = false,
                    isEnabled = true, disabledReason = ""),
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
        Text(joinTitle, style = homeRowDetailStyle().copy(fontSize = 15.sp), fontWeight = FontWeight.SemiBold, color = scheme.primary,
            maxLines = 1, modifier = Modifier.clearAndSetSemantics { })
    }
    Row(
        modifier = modifier.fillMaxWidth()
            .homeRowSurface(isFirst, isLast, scheme.surfaceContainerLow, scheme.outlineVariant)
            .testTag("home.recent." + row.id)
            .combinedClickable(
                onClick = onOpen,
                onLongClick = {
                    haptics.gesture(FeedbackKind.longPress)
                    menuOpen = true
                },
                onLongClickLabel = moreLabel,
                hapticFeedbackEnabled = false,
            )
            .semantics {
                customActions = listOf(
                    CustomAccessibilityAction(joinTitle) { onOpen(); true },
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
