package conclave.module

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val LOBBY_SCROLLED_ACTION_FONT_SCALE = 1.5f

@Composable
internal fun LobbyScreen(premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, onBack: () -> Unit) {
    val routeId = key.routeId
    val anchors = LocalEntryTransitionAnchors.current
    DisposableEffect(premeeting, routeId) {
        premeeting.lobbyDidAppear(routeId = routeId)
        onDispose {
            anchors?.isCovered = false
            premeeting.lobbyDidDisappear(routeId = routeId)
        }
    }
    val cache = remember(routeId) { LobbyUiCache() }
    val status = premeeting.lobbyStatus?.takeIf { it.routeId == routeId }?.let { cache.status(it) }
    val mode = status?.mode ?: LobbyMode.editing
    var wasWaiting by remember(routeId) { mutableStateOf(false) }
    val showsWaiting = LobbyStatusPolicy.showsWaitingScreen(wasShown = wasWaiting, mode = mode)
    SideEffect {
        wasWaiting = showsWaiting
        anchors?.isCovered = showsWaiting
    }
    val dismissKeyboard = rememberKeyboardDismissal()
    LaunchedEffect(showsWaiting) { if (showsWaiting) dismissKeyboard() }
    LobbyBusyBackHandler(premeeting, routeId, onBack)
    PermissionPrimingResumeEffect(premeeting, routeId)
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LobbyForm(premeeting, key, cache, status, onBack,
            Modifier.focusProperties { onEnter = { if (showsWaiting) cancelFocusChange() } }.focusGroup()
                .then(if (showsWaiting) Modifier.clearAndSetSemantics { } else Modifier))
        AnimatedVisibility(visible = showsWaiting, enter = fadeIn(ConclaveMotion.crossFade()), exit = fadeOut(ConclaveMotion.crossFade())) {
            if (status != null) LobbyWaiting(premeeting, status, isActive = showsWaiting)
        }
        if (status != null) EntryStatusAnnouncer(premeeting, status)
    }
}

@Composable
private fun LobbyForm(
    premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, cache: LobbyUiCache, status: LobbyStatusUi?, onBack: () -> Unit,
    modifier: Modifier,
) {
    val routeId = key.routeId
    val snackbarHostState = remember { SnackbarHostState() }
    val joinsInScroll = LocalDensity.current.fontScale > LOBBY_SCROLLED_ACTION_FONT_SCALE
    val background = MaterialTheme.colorScheme.background
    Scaffold(
        topBar = { LobbyTopBar(premeeting, key, onBack) },
        bottomBar = {
            if (status != null && !joinsInScroll) {
                Box(
                    Modifier.fillMaxWidth().background(background)
                        .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)),
                    contentAlignment = Alignment.TopCenter,
                ) {
                    EntryStatusBlock(premeeting, status, Modifier.lobbyActionWidth().padding(top = 12.dp, bottom = 8.dp))
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
        containerColor = background,
        contentWindowInsets = WindowInsets.safeDrawing.only(
            if (joinsInScroll) WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom else WindowInsetsSides.Horizontal),
        modifier = modifier.dismissKeyboardOnInteraction().testTag("lobby"),
    ) { padding ->
        BoxWithConstraints(Modifier.fillMaxSize().padding(padding)) {
            val wide = maxWidth >= 640.dp
            val visibleHeight = maxHeight
            val action: @Composable () -> Unit = {
                if (status != null && joinsInScroll) {
                    EntryStatusBlock(premeeting, status, Modifier.lobbyActionWidth().padding(vertical = 8.dp))
                }
            }
            if (wide) {
                Row(
                    modifier = Modifier.fillMaxSize().padding(start = ConclaveBrandMetrics.margin),
                    horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
                ) {
                    Column(Modifier.weight(1f, fill = false).widthIn(max = 560.dp).verticalScroll(rememberScrollState())) {
                        LobbyCardSlot(premeeting, routeId, cache, wide = true, visibleHeight = visibleHeight, bandCover = 0.dp,
                            modifier = Modifier.padding(vertical = lobbyWideCardInset))
                    }
                    Column(
                        modifier = Modifier.width(400.dp).verticalScroll(rememberScrollState()).padding(vertical = lobbyWideCardInset),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        LobbyControls(premeeting, key, snackbarHostState)
                        action()
                    }
                }
            } else {
                Column(
                    modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 4.dp, bottom = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    LobbyCardSlot(premeeting, routeId, cache, wide = false, visibleHeight = visibleHeight,
                        modifier = Modifier.padding(horizontal = ConclaveBrandMetrics.margin).padding(bottom = 6.dp))
                    LobbyControls(premeeting, key, snackbarHostState)
                    action()
                }
            }
        }
    }
}

@Composable
private fun Modifier.lobbyActionWidth(): Modifier =
    widthIn(max = if (entryStatusSideBySide()) 760.dp else 480.dp).fillMaxWidth().padding(horizontal = ConclaveBrandMetrics.margin)

@Composable
private fun LobbyWaiting(premeeting: PremeetingPresenter, status: LobbyStatusUi, isActive: Boolean) {
    val current = rememberEntryStatusWords(premeeting, status)
    val shown = remember { arrayOf(current) }
    if (isActive) shown[0] = current
    val words = shown[0]
    ConclaveFullScreenStatus(
        title = words.title,
        message = words.line,
        titleIdentifier = "lobby.waiting.title",
        messageIdentifier = LobbyStatusPolicy.lineIdentifier(words.lineKind),
        announcesMessage = LobbyStatusPolicy.announcesLine(words.lineKind),
        modifier = Modifier.testTag("lobby.waiting"),
    ) {
        ConclaveButton(conclaveString("ds_cancel"), ConclaveButtonRole.Tonal, "lobby.cancel", onClick = {
            if (status.intent == LobbyIntent.promotion) premeeting.cancelPromotion() else premeeting.cancelJoin()
        })
    }
}

@Composable
private fun LobbyCardSlot(premeeting: PremeetingPresenter, routeId: Int, cache: LobbyUiCache, wide: Boolean, visibleHeight: Dp,
                          bandCover: Dp? = null, modifier: Modifier) {
    val media = premeeting.lobbyMedia?.takeIf { it.routeId == routeId } ?: return
    val card = cache.card(media)
    val anchors = LocalEntryTransitionAnchors.current
    var showsEffectsSheet by remember { mutableStateOf(false) }
    val lobbyEffects = remember { EffectsPresenter(scope = EffectsScope.lobby, defaults = skip.foundation.UserDefaults.standard) }
    HostingTheme(inCall = true) {
        LobbyPreviewCard(
            card = card,
            wide = wide,
            visibleHeight = visibleHeight,
            bandCover = bandCover,
            onMic = { premeeting.setMicIntent(it) },
            onCamera = { premeeting.setCameraIntent(it) },
            onAudioOnly = if (premeeting.lobbyStatus?.intent == LobbyIntent.promotion) null else { on -> premeeting.setAudioOnlyIntent(on) },
            onFlip = { premeeting.flipCamera() },
            onEffects = {
                premeeting.openEffects()
                if (media.showsEffects) showsEffectsSheet = true
            },
            modifier = modifier.entryTransitionAnchor(anchors, routeId),
        )
        if (showsEffectsSheet) {
            EffectsLobbySheet(lobbyEffects, onClosed = { showsEffectsSheet = false },
                preview = { LocalPreviewSurface(card.previewSessionId) })
        }
    }
}

@Composable
private fun LobbyControls(premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, snackbarHostState: SnackbarHostState) {
    val routeId = key.routeId
    val isPromotion = premeeting.lobbyStatus?.takeIf { it.routeId == routeId }?.intent == LobbyIntent.promotion
    val identity = if (isPromotion) null else premeeting.lobbyIdentity?.takeIf { it.routeId == routeId }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LobbyHeading(premeeting, key, isGuest = identity != null && !identity.isSignedIn)
        LobbyStatusRows(premeeting, routeId)
    }
    ConclaveCard(Modifier.padding(horizontal = ConclaveBrandMetrics.margin)) {
        if (identity != null) {
            if (identity.isSignedIn) LobbyAccountRow(identity.accountName) { premeeting.openAccount() }
            else LobbyGuestNameRow(premeeting, routeId, identity)
        }
        LobbyAudioRow(premeeting, showsDivider = identity != null)
        if (!isPromotion) MeetingLinkRow(premeeting, snackbarHostState)
    }
    if (identity != null && identity.needsInviteCode) LobbyInviteCode(premeeting, routeId, identity)
}

@Composable
private fun LobbyTopBar(premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, onBack: () -> Unit) {
    val status = premeeting.lobbyStatus?.takeIf { it.routeId == key.routeId }
    val busy = status != null && (status.mode == LobbyMode.connecting || status.mode == LobbyMode.waiting)
    val share = rememberLobbyShare(premeeting)
    ConclaveTopBar(
        leading = {
            if (busy) {
                ConclaveIconButton(conclaveString("pm_cancel_joining"), ConclaveIcons.CloseFill0, "lobby.cancel",
                    onClick = { premeeting.cancelJoin() })
            } else {
                ConclaveBackButton(toCall = false, onClick = onBack, identifier = "lobby.back")
            }
        },
        trailing = {
            if (share != null) {
                ConclaveIconButton(conclaveString("ds_share_invite"), ConclaveIcons.ShareFill0, "lobby.share", onClick = share)
            }
        },
    )
}

@Composable
private fun LobbyHeading(premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, isGuest: Boolean) {
    val scheme = MaterialTheme.colorScheme
    val link = premeeting.lobbyLink?.takeIf { it.routeId == key.routeId }
    val presence = premeeting.lobbyPresence?.takeIf { it.routeId == key.routeId }
    val status = premeeting.lobbyStatus?.takeIf { it.routeId == key.routeId }
    val isNewMeeting = status?.intent == LobbyIntent.newMeeting
    val here = when (status?.mode) {
        LobbyMode.connecting, LobbyMode.waiting, LobbyMode.failed -> ""
        else -> when (presence?.kind) {
            PresenceKind.checking -> conclaveString("pm_presence_checking")
            PresenceKind.empty -> conclaveString("pm_presence_none")
            PresenceKind.count -> conclavePlural("pm_presence_count", presence?.count ?: 0, presence?.count ?: 0)
            else -> ""
        }
    }
    val title = when {
        status?.intent == LobbyIntent.promotion -> conclaveString("pm_join_as_speaker")
        isNewMeeting -> conclaveString("pm_new_meeting")
        else -> conclaveString("pm_ready_to_join")
    }
    val subtitle = if (isNewMeeting) "" else listOf(link?.roomLabel ?: key.roomId, here).filter { it.isNotEmpty() }.joinToString(" · ")
    FlowRow(
        modifier = Modifier.fillMaxWidth().padding(horizontal = ConclaveBrandMetrics.margin),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(12.dp),
        itemVerticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.padding(end = 12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(title, style = conclaveHeadingStyle(23), modifier = Modifier.semantics { heading() }.testTag("lobby.title"))
            if (subtitle.isNotEmpty()) {
                Text(subtitle, style = MaterialTheme.typography.bodyLarge.copy(letterSpacing = 0.sp), color = scheme.onSurfaceVariant,
                    modifier = Modifier.testTag("lobby.presence"))
            }
        }
        if (isGuest) {
            ConclaveSignInButton("lobby.signIn", onClick = { premeeting.openAccount() }, modifier = Modifier.offset(y = (-9).dp))
        }
    }
}

@Composable
private fun LobbyAudioRow(premeeting: PremeetingPresenter, showsDivider: Boolean) {
    val audio = premeeting.lobbyAudio ?: return
    val scheme = MaterialTheme.colorScheme
    val context = LocalContext.current
    var showRoutes by remember { mutableStateOf(false) }
    val routeName = if (audio.routeName.isNotEmpty()) audio.routeName
    else conclaveString(LobbyRouteRows.resourceName(audio.routeKind))
    if (showsDivider) ConclaveCardDivider()
    LobbyDetailRow(
        title = conclaveString("pm_audio"),
        value = routeName,
        modifier = Modifier
            .clickable(role = Role.Button, onClickLabel = conclaveString("pm_choose_audio")) { showRoutes = true }
            .testTag("lobby.audio"),
    ) {
        LobbyRowIcon(conclaveRouteIcon(audio.routeKind), tint = scheme.onSurfaceVariant)
    }
    if (showRoutes) {
        val rows = LobbyRouteRows.rows(audio) { kind -> conclaveStringOf(context, LobbyRouteRows.resourceName(kind)) }
        RouteDialog(
            rows = rows,
            onSelect = { kind ->
                premeeting.selectAudioOutput(kind = kind)
                showRoutes = false
            },
            onDismiss = { showRoutes = false },
        )
    }
}

@Composable
private fun LobbyAccountRow(name: String, onSwitch: () -> Unit) {
    LobbyDetailRow(title = conclaveString("pm_name"), value = name, modifier = Modifier.testTag("lobby.identity"), endPadding = 4.dp) {
        TextButton(onClick = onSwitch, modifier = Modifier.testTag("lobby.identity.switch")) {
            Text(conclaveString("pm_switch"), fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun LobbyGuestNameRow(premeeting: PremeetingPresenter, routeId: Int, identity: LobbyIdentitySnapshot) {
    val scheme = MaterialTheme.colorScheme
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    var name by remember(routeId) { mutableStateOf(identity.guestName) }
    val dismissKeyboard = rememberKeyboardDismissal()
    val label = conclaveString("pm_your_name")
    LobbyDetailRow(
        title = conclaveString("pm_name"),
        modifier = Modifier.pointerInput(focus) { detectTapGestures { focus.requestFocus() } },
        content = { align, slot ->
            BasicTextField(
                value = name,
                onValueChange = { raw ->
                    val capped = DisplayNamePolicy.capped(raw)
                    name = capped
                    premeeting.setGuestName(capped)
                },
                singleLine = true,
                textStyle = lobbyRowStyle().copy(color = if (focused) scheme.onSurface else scheme.onSurfaceVariant, textAlign = align),
                cursorBrush = SolidColor(scheme.primary),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { dismissKeyboard() }),
                decorationBox = { field ->
                    Box(contentAlignment = if (align == TextAlign.End) Alignment.CenterEnd else Alignment.CenterStart) {
                        if (name.isEmpty()) Text(label, style = lobbyRowStyle(), color = scheme.onSurfaceVariant)
                        field()
                    }
                },
                modifier = slot.focusRequester(focus).onFocusChanged { focused = it.isFocused }
                    .heightIn(min = 48.dp).wrapContentHeight().testTag("lobby.name").semantics { contentDescription = label },
            )
        },
    ) {
        ConclaveCharacterCounter(count = name.length, limit = identity.nameLimit,
            visibleFrom = DisplayNamePolicy.counterThreshold, identifier = "lobby.name.counter")
        LobbyRowIcon(ConclaveIcons.EditFill0, tint = scheme.onSurfaceVariant)
    }
}

@Composable
private fun LobbyInviteCode(premeeting: PremeetingPresenter, routeId: Int, identity: LobbyIdentitySnapshot) {
    var code by remember(routeId) { mutableStateOf(premeeting.inviteCode) }
    val reveal = remember { BringIntoViewRequester() }
    val mode = premeeting.lobbyStatus?.takeIf { it.routeId == routeId }?.mode
    LaunchedEffect(identity.inviteCodeInvalid, mode) {
        if (identity.inviteCodeInvalid && mode != LobbyMode.connecting && mode != LobbyMode.waiting) {
            withFrameNanos { }
            reveal.bringIntoView()
        }
    }
    Column(Modifier.padding(horizontal = ConclaveBrandMetrics.margin).bringIntoViewRequester(reveal)) {
        ConclaveTextField(
            label = conclaveString("pm_invite_code"),
            value = code,
            onValueChange = { raw ->
                code = raw
                premeeting.setInviteCode(raw)
            },
            kind = ConclaveTextFieldKind.Code,
            identifier = "lobby.invite",
            error = if (identity.inviteCodeInvalid) conclaveString("pm_invite_code_wrong") else null,
            onSubmit = { premeeting.startOrJoin() },
        )
        if (!identity.inviteCodeInvalid) {
            Text(conclaveString("pm_invite_footer"), style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 16.dp, top = 4.dp))
        }
    }
}
