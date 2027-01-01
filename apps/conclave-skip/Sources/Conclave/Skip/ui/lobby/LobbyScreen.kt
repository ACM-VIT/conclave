package conclave.module

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.foundation.text.TextAutoSize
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val LOBBY_SCROLLED_ACTION_FONT_SCALE = 1.5f
private const val LOBBY_CARD_LINE_MINIMUM = 0.55f
private const val LOBBY_DETAIL_LINES = 2

@Composable
internal fun LobbyScreen(premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, onBack: () -> Unit) {
    val routeId = key.routeId
    DisposableEffect(premeeting, routeId) {
        premeeting.lobbyDidAppear(routeId = routeId)
        onDispose { premeeting.lobbyDidDisappear(routeId = routeId) }
    }
    val cache = remember(routeId) { LobbyUiCache() }
    val status = premeeting.lobbyStatus?.takeIf { it.routeId == routeId }
    val busy = status?.card?.isBusy ?: false
    val dismissKeyboard = rememberKeyboardDismissal()
    LaunchedEffect(busy) { if (busy) dismissKeyboard() }
    LobbyBusyBackHandler(premeeting, routeId, onBack)
    PermissionPrimingResumeEffect(premeeting, routeId)
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LobbyForm(premeeting, key, cache, status, onBack)
        if (status != null) EntryStatusAnnouncer(premeeting, status)
    }
}

@Composable
private fun LobbyForm(
    premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, cache: LobbyUiCache, status: LobbyStatusSnapshot?, onBack: () -> Unit,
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
        modifier = Modifier.dismissKeyboardOnInteraction().testTag("lobby"),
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
    val status = premeeting.lobbyStatus?.takeIf { it.routeId == routeId } ?: return
    val isPromotion = status.intent == LobbyIntent.promotion
    val enabled = !status.card.isBusy
    val identity = if (isPromotion) null else premeeting.lobbyIdentity?.takeIf { it.routeId == routeId }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LobbyHeading(premeeting, key, status.card, isGuest = identity != null && !identity.isSignedIn)
        LobbyStatusRows(premeeting, routeId)
    }
    ConclaveCard(Modifier.padding(horizontal = ConclaveBrandMetrics.margin)) {
        if (identity != null) {
            if (identity.isSignedIn) LobbyAccountRow(identity.accountName, enabled) { premeeting.openAccount() }
            else LobbyGuestNameRow(premeeting, routeId, identity, enabled)
        }
        LobbyAudioRow(premeeting, showsDivider = identity != null)
        if (identity != null && identity.needsInviteCode) {
            LobbyInviteCodeRow(premeeting, routeId, isAsked = status.card.title == EntryCardTitle.inviteCode, enabled = enabled)
        } else if (!isPromotion) {
            MeetingLinkRow(premeeting, snackbarHostState)
        }
    }
}

@Composable
private fun LobbyTopBar(premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, onBack: () -> Unit) {
    val card = premeeting.lobbyStatus?.takeIf { it.routeId == key.routeId }?.card
    val share = rememberLobbyShare(premeeting)
    ConclaveTopBar(
        leading = {
            if (card?.leading == EntryCardLeading.cancel) {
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
internal fun LobbyHeading(premeeting: PremeetingPresenter, key: PremeetingKey.LobbyKey, card: EntryCard, isGuest: Boolean) {
    val context = LocalContext.current
    val room = premeeting.lobbyLink?.takeIf { it.routeId == key.routeId }?.roomLabel ?: key.roomId
    val place = LobbyCardCopy.place(context, room, premeeting.lobbyPresence?.takeIf { it.routeId == key.routeId })
    val stacked = LocalDensity.current.fontScale > LOBBY_SCROLLED_ACTION_FONT_SCALE
    val reveal = remember { BringIntoViewRequester() }
    LaunchedEffect(stacked, card.title, card.detail) {
        if (stacked && !EntryCardPolicy.isReady(card.title) && card.title != EntryCardTitle.inviteCode) reveal.bringIntoView()
    }
    val signIn: @Composable () -> Unit = {
        ConclaveSignInButton(
            "lobby.signIn",
            onClick = { premeeting.openAccount() },
            enabled = card.showsSignIn,
            modifier = if (card.showsSignIn) Modifier else Modifier.alpha(0f).clearAndSetSemantics { },
        )
    }
    Column(
        modifier = Modifier.fillMaxWidth().bringIntoViewRequester(reveal).padding(horizontal = ConclaveBrandMetrics.margin),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LobbyCardLine(
                text = conclaveString(LobbyCardCopy.titleName(card.title)),
                others = LobbyCardCopy.titles(context),
                style = conclaveHeadingStyle(23),
                wraps = stacked,
                modifier = Modifier.weight(1f),
                textModifier = Modifier.semantics { heading() }.testTag("lobby.title"),
            )
            if (isGuest && !stacked) Box(Modifier.height(29.dp).wrapContentHeight(unbounded = true)) { signIn() }
        }
        LobbyCardLine(
            text = LobbyCardCopy.detail(context, card, place),
            others = LobbyCardCopy.fixedDetails(context) + place,
            style = MaterialTheme.typography.bodyLarge.copy(letterSpacing = 0.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                .let { if (stacked) it else it.copy(lineHeight = 20.sp) },
            wraps = stacked,
            lines = if (card.detail == EntryCardDetail.serverText) LOBBY_DETAIL_LINES else 1,
            reservedLines = LOBBY_DETAIL_LINES,
            textModifier = Modifier.testTag("lobby.detail"),
        )
        if (isGuest && stacked) signIn()
    }
}

@Composable
internal fun LobbyCardLine(
    text: String, others: List<String>, style: TextStyle, wraps: Boolean, modifier: Modifier = Modifier, textModifier: Modifier = Modifier,
    lines: Int = 1, reservedLines: Int = 1,
) {
    ReservedHeight(
        others = if (wraps) others else listOf("\n".repeat(reservedLines - 1)), style = style, modifier = modifier,
        contentAlignment = Alignment.TopStart, grows = wraps,
    ) {
        if (wraps) {
            Text(text, style = style, modifier = textModifier)
        } else {
            Text(text, style = style, maxLines = lines, softWrap = lines > 1, overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = style.fontSize * LOBBY_CARD_LINE_MINIMUM, maxFontSize = style.fontSize),
                modifier = textModifier)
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
        LobbyRouteSheet(rows, onSelect = { kind -> premeeting.selectAudioOutput(kind = kind) }, onDismiss = { showRoutes = false })
    }
}

@Composable
private fun LobbyAccountRow(name: String, enabled: Boolean, onSwitch: () -> Unit) {
    LobbyDetailRow(title = conclaveString("pm_name"), value = name, modifier = Modifier.testTag("lobby.identity"), endPadding = 4.dp) {
        TextButton(onClick = onSwitch, enabled = enabled, modifier = Modifier.testTag("lobby.identity.switch")) {
            Text(conclaveString("pm_switch"), fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun LobbyGuestNameRow(premeeting: PremeetingPresenter, routeId: Int, identity: LobbyIdentitySnapshot, enabled: Boolean) {
    val scheme = MaterialTheme.colorScheme
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    var name by remember(routeId) { mutableStateOf(identity.guestName) }
    val dismissKeyboard = rememberKeyboardDismissal()
    val label = conclaveString("pm_your_name")
    LobbyDetailRow(
        title = conclaveString("pm_name"),
        modifier = if (enabled) Modifier.pointerInput(focus) { detectTapGestures { focus.requestFocus() } } else Modifier,
        content = { align, slot ->
            BasicTextField(
                value = name,
                onValueChange = { raw ->
                    val capped = DisplayNamePolicy.capped(raw)
                    name = capped
                    premeeting.setGuestName(capped)
                },
                enabled = enabled,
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
private fun LobbyInviteCodeRow(premeeting: PremeetingPresenter, routeId: Int, isAsked: Boolean, enabled: Boolean) {
    val scheme = MaterialTheme.colorScheme
    val focus = remember { FocusRequester() }
    val reveal = remember { BringIntoViewRequester() }
    var focused by remember { mutableStateOf(false) }
    var code by remember(routeId) { mutableStateOf(premeeting.inviteCode) }
    val dismissKeyboard = rememberKeyboardDismissal()
    val label = conclaveString("pm_invite_code")
    LaunchedEffect(isAsked) {
        if (isAsked) {
            withFrameNanos { }
            reveal.bringIntoView()
        }
    }
    ConclaveCardDivider()
    LobbyDetailRow(
        title = label,
        modifier = Modifier.bringIntoViewRequester(reveal)
            .then(if (enabled) Modifier.pointerInput(focus) { detectTapGestures { focus.requestFocus() } } else Modifier),
        content = { align, slot ->
            BasicTextField(
                value = code,
                onValueChange = { raw ->
                    code = raw
                    premeeting.setInviteCode(raw)
                },
                enabled = enabled,
                singleLine = true,
                textStyle = lobbyRowStyle().copy(color = if (focused) scheme.onSurface else scheme.onSurfaceVariant, textAlign = align),
                cursorBrush = SolidColor(scheme.primary),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = {
                    dismissKeyboard()
                    premeeting.pressCardButton()
                }),
                modifier = slot.focusRequester(focus).onFocusChanged { focused = it.isFocused }
                    .heightIn(min = 48.dp).wrapContentHeight().testTag("lobby.invite").semantics { contentDescription = label },
            )
        },
    ) {
        LobbyRowIcon(ConclaveIcons.EditFill0, tint = scheme.onSurfaceVariant)
    }
}
