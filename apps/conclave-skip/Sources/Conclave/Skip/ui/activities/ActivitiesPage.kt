package conclave.module

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.HowToVote
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

internal data class ActivitiesKey(val route: ActivitiesRoute, val id: String) {
    fun encoded(): String = route.rawValue + "|" + id

    companion object {
        fun decode(raw: String?): ActivitiesKey? {
            if (raw == null) return null
            val parts = raw.split("|", limit = 2)
            val route = ActivitiesRoute.init(rawValue = parts[0]) ?: return null
            return ActivitiesKey(route, if (parts.size > 1) parts[1] else "")
        }

        fun from(landing: ActivitiesLanding): ActivitiesKey? =
            if (landing.route == ActivitiesRoute.root || !ActivitiesDestinationPolicy.isRenderable(landing.route)) null
            else ActivitiesKey(landing.route, landing.id)
    }
}

@Composable
internal fun ActivitiesPage(
    session: ActivitySession,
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
    val key = ActivitiesKey.decode(pages?.top)
    val snackbars = remember { SnackbarHostState() }
    val title = when (key?.route) {
        ActivitiesRoute.setup -> session.activities.setup?.name ?: conclaveString("stg_panel_activities")
        ActivitiesRoute.browser -> conclaveString("br_title")
        ActivitiesRoute.wheel -> appHostName("wheel")
        ActivitiesRoute.watch -> appHostName("watch")
        else -> conclaveString("stg_panel_activities")
    }
    InCallPage(
        title = title,
        variant = variant,
        appearance = appearance,
        hasComposer = false,
        miniTile = miniTile,
        onClose = onClose,
        onMounted = {
            onMounted()

            session.activities.refresh()
            val landing = ActivitiesDestinationPolicy.landing(destination = request.destination, targetId = request.targetId)
            ActivitiesKey.from(landing)?.let { pages?.push(it.encoded()) }
        },
        onDisposed = onDisposed,
        miniTileVideo = miniTileVideo,
        contentMode = InCallPageContent.lazyList,
        snackbarHost = { SnackbarHost(snackbars) },
        hideMiniTileWithIme = true,
        isNested = pages?.isNested == true,
        onBack = { pages?.pop() },
    ) { reservation ->
        ActivitiesPageEffects(session, request, pages, snackbars, onClose)
        when (key?.route) {
            ActivitiesRoute.setup -> GameSetupPage(session.activities, key.id, reservation)
            ActivitiesRoute.browser -> BrowserLauncherPage(session.activities, reservation)

            ActivitiesRoute.wheel -> AppWheelPage(session.appHost, reservation)
            ActivitiesRoute.watch -> AppWatchPage(session.appHost, reservation)
            else -> ActivitiesRoot(session, reservation, onPush = { pages?.push(it.encoded()) }, onClose = onClose)
        }
    }
}

@Composable
private fun ActivitiesPageEffects(
    session: ActivitySession, request: PanelRequest, pages: PanelPageStack?, snackbars: SnackbarHostState, onClose: () -> Unit,
) {
    val activities = session.activities
    val dismissSignal = activities.dismissSignal
    val initialDismiss = remember { dismissSignal }
    LaunchedEffect(dismissSignal) {
        if (dismissSignal != initialDismiss) onClose()
    }
    val destination = session.shell.panels.latestDestination(request.presentationID)
    LaunchedEffect(destination?.sequence ?: 0) {
        val next = destination ?: return@LaunchedEffect
        val landing = ActivitiesDestinationPolicy.landing(destination = next.destination, targetId = next.targetId)
        pages?.popToRoot()
        ActivitiesKey.from(landing)?.let { pages?.push(it.encoded()) }
    }
    val snapshot = activities.snapshot
    val endFailed = snapshot.nowPlaying.toList().firstOrNull { it.endFailed }
    val endMessage = conclaveString("act_end_failed")
    val retry = conclaveString("ds_try_again")
    LaunchedEffect(endFailed?.id) {
        val item = endFailed ?: return@LaunchedEffect
        val result = snackbars.showSnackbar(endMessage, actionLabel = retry, duration = SnackbarDuration.Long)
        if (result == SnackbarResult.ActionPerformed) {
            activities.dismissInlineError()
            activities.requestEnd(item.id)
        } else {
            activities.dismissInlineError()
        }
    }
    val inline = activitiesReason(snapshot.inlineError, serverText = snapshot.inlineErrorServerText)
    LaunchedEffect(inline) {
        val message = inline ?: return@LaunchedEffect
        snackbars.showSnackbar(message, duration = SnackbarDuration.Long)
        activities.dismissInlineError()
    }
}

@Composable
private fun ActivitiesRoot(session: ActivitySession, reservation: PaddingValues, onPush: (ActivitiesKey) -> Unit, onClose: () -> Unit) {
    val activities = session.activities
    val s = activities.snapshot
    val haptics = rememberConclaveHaptics()
    var endTarget by remember { mutableStateOf<NowPlayingModel?>(null) }
    var replaceTarget by remember { mutableStateOf<String?>(null) }
    val showsSections = s.role == ActivityRole.host || !s.isVoteOpen
    LazyColumn(Modifier.fillMaxSize().testTag("activities.panel"), contentPadding = reservation) {
        val nowPlaying = s.nowPlaying.toList()
        if (nowPlaying.isNotEmpty()) {
            item(key = "h:now") { GroupedRowHeader(conclaveString("act_now_playing"), "activities.header.now", opensPage = true) }
            groupedRows {
                for (item in nowPlaying) {
                    row("np:" + item.id, "nowPlaying") {
                        NowPlayingItem(item, onShow = {
                            onClose()
                            session.stage.showActivity(kind = item.id)
                        }, onEnd = { endTarget = item })
                    }
                }
            }
        }
        if (s.isVoteOpen) {
            item(key = "h:vote") {
                Column {
                    GroupedRowHeader(conclaveString("act_vote_title"), "activities.header.vote", opensPage = nowPlaying.isEmpty())
                    Text(activitiesVoteCount(s.voteCast, s.votePlayers), style = rememberTabular(MaterialTheme.typography.bodySmall),
                        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 10.dp))
                }
            }
            groupedRows {
                row("vote", "vote") {
                    GroupedRowStack(Modifier.selectableGroup()) {
                        for (candidate in s.vote) {
                            VoteItem(candidate) {
                                if (activities.castVote(candidate.id) == ActivityTapResult.dispatched) haptics.gesture(FeedbackKind.voteCast)
                            }
                        }
                    }
                }
            }
            if (s.role == ActivityRole.host) {
                item(key = "vote.host") { VoteHostActions(s, activities) }
            }
        }
        if (showsSections && !s.isVoteOpen) {
            item(key = "h:games") { GroupedRowHeader(conclaveString("act_games"), "activities.header.games", opensPage = nowPlaying.isEmpty()) }
            groupedRows {
                if (s.role == ActivityRole.host) {
                    if (s.catalogLoading) row("games.loading", "note") { GamesLoadingRow() }
                    else if (s.games.count == 0) row("games.empty", "note") { GamesNoteRow(conclaveString("act_no_games")) }
                    for (game in s.games) {
                        row("g:" + game.id, "game") { GameRow(game) { onPush(ActivitiesKey(ActivitiesRoute.setup, game.id)) } }
                    }
                    if (s.canOpenVote) {
                        row("games.vote", "action") {
                            GroupedActionRow(conclaveString("act_put_to_vote"), "activities.openVote", { activities.openVote() },
                                icon = Icons.Rounded.HowToVote)
                        }
                    }
                } else {
                    row("games.participant", "note") { GamesNoteRow(conclaveString("act_host_picking")) }
                }
            }
            item(key = "f:games") {
                val reason = activitiesReason(s.catalogReason)
                if (reason != null) GroupedRowFooter(reason, "activities.footer.games")
            }
        }
        if (showsSections) {
            item(key = "h:apps") { GroupedRowHeader(conclaveString("act_apps"), "activities.header.apps") }
            groupedRows {
                for (app in s.apps) {
                    row("a:" + app.id, "app") {
                        AppItem(app) {
                            if (s.nowPlayingItem(kind = ActivityKind.app) != null) replaceTarget = app.id else activities.openApp(app.id)
                        }
                    }
                }
                if (s.canLockApps) {
                    row("apps.lock", "switch") {
                        GroupedSwitchRow(conclaveString("act_lock_apps"), s.appsLocked, "activities.lockApps", icon = ConclaveIcons.LockFill1,
                            enabled = s.appsLockPending || ActivitiesSectionPolicy.canToggleAppsLock(s), pending = s.appsLockPending) { locked ->
                            activities.setAppsLocked(locked)
                        }
                    }
                }
            }
            item(key = "f:apps") {
                val footer = when (s.appsReason) {
                    ActivitiesReason.hostOnly -> conclaveString("act_host_only_apps")
                    ActivitiesReason.noAppOpen -> if (s.canLockApps) conclaveString("act_no_app_open") else null
                    else -> null
                }
                if (footer != null) GroupedRowFooter(footer, "activities.footer.apps")
            }
            if (ActivitiesSectionPolicy.showsBrowserSection(s)) {
                item(key = "h:browser") { GroupedRowHeader(conclaveString("act_browser"), "activities.header.browser") }
                groupedRows {
                    if (s.role == ActivityRole.host) {
                        row("browser.row", "action") {
                            GroupedActionRow(conclaveString("br_title"), "activities.browser", { onPush(ActivitiesKey(ActivitiesRoute.browser, "")) },
                                value = if (s.browser.isActive && s.browser.hostLabel.isNotEmpty()) s.browser.hostLabel else conclaveString("br_detail"),
                                icon = activityGlyphIcon(ActivityGlyph.browser), enabled = s.browser.isAvailable)
                        }
                    }
                    if (s.browser.hasAudio) {
                        row("browser.audio", "switch") {
                            GroupedSwitchRow(conclaveString("br_play_audio"), !s.browser.isAudioMuted, "activities.browserAudio",
                                icon = ConclaveIcons.VolumeUpFill1) { activities.toggleBrowserAudio() }
                        }
                    }
                }
            }
        }
    }
    val end = endTarget
    if (end != null) {
        val scheme = MaterialTheme.colorScheme
        AlertDialog(
            onDismissRequest = { endTarget = null },
            title = { Text(activitiesEndDialogTitle(end)) },
            text = { Text(activitiesEndDialogMessage(end)) },
            confirmButton = {
                TextButton(onClick = { endTarget = null; activities.requestEnd(end.id) },
                    colors = ButtonDefaults.textButtonColors(contentColor = scheme.error)) { Text(activitiesEndConfirm(end)) }
            },
            dismissButton = { TextButton(onClick = { endTarget = null }) { Text(conclaveString("ds_cancel")) } },
        )
    }
    val replace = replaceTarget
    if (replace != null) {
        val openApp = s.nowPlayingItem(kind = ActivityKind.app)
        val openName = activitiesAppName(openApp?.appId ?: "")
        val scheme = MaterialTheme.colorScheme
        AlertDialog(
            onDismissRequest = { replaceTarget = null },
            title = { Text(conclaveString("act_replace_title", openName)) },
            text = {
                val effect = openApp?.closeEffect ?: AppCloseEffect.returnsToMeeting
                Text(if (effect == AppCloseEffect.clearsBoard) conclaveString("act_replace_message", openName) else activitiesCloseMessage(effect))
            },
            confirmButton = {
                TextButton(onClick = { replaceTarget = null; activities.openApp(replace) },
                    colors = ButtonDefaults.textButtonColors(contentColor = scheme.error)) { Text(conclaveString("act_replace")) }
            },
            dismissButton = { TextButton(onClick = { replaceTarget = null }) { Text(conclaveString("ds_cancel")) } },
        )
    }
}

@Composable
private fun NowPlayingItem(item: NowPlayingModel, onShow: () -> Unit, onEnd: () -> Unit) {
    val identifier = "activities.nowPlaying.${item.id}"
    GroupedRow(
        Modifier.testTag(identifier),
        leading = { GroupedRowIcon(activityStageIcon(item.id, item.appId)) },
        trailing = if (item.isOnStage) null else ({
            TextButton(onClick = onShow, modifier = Modifier.heightIn(min = 48.dp).testTag("$identifier.show")) {
                Text(conclaveString("act_show"))
            }
        }),
    ) { GroupedRowText(activitiesNowPlayingTitle(item), identifier, activitiesNowPlayingStatus(item)) }
    if (item.canEnd || item.endPending) {
        GroupedActionRow(activitiesEndTitle(item), "activities.end.${item.id}", onEnd, icon = ConclaveIcons.CloseFill0,
            pending = item.endPending, isDestructive = true)
    }
}

@Composable
private fun VoteItem(candidate: VoteCandidateModel, onCast: () -> Unit) {
    val votes = activitiesVotes(candidate.count)
    val scheme = MaterialTheme.colorScheme
    GroupedRow(
        Modifier.testTag("activities.vote.${candidate.id}")
            .semantics { contentDescription = candidate.name + ", " + votes }
            .selectable(selected = candidate.isMine, role = Role.RadioButton, onClick = onCast),
        leading = { GroupedRowIcon(gameGlyphIcon(candidate.id)) },
        trailing = {
            Text(candidate.count.toString(), style = rememberTabular(groupedRowValueStyle), color = scheme.onSurfaceVariant)
            RadioButton(selected = candidate.isMine, onClick = null)
        },
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(candidate.name, style = groupedRowTitleStyle, color = scheme.onSurface)
            if (candidate.isLeader) GameKitTag(conclaveString("act_leading"))
        }
        if (candidate.detail.isNotEmpty()) Text(candidate.detail, style = groupedRowValueStyle, color = scheme.onSurfaceVariant)
    }
}

@Composable
private fun VoteHostActions(s: ActivitiesSnapshot, activities: ActivitiesPresenter) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Button(
            onClick = { activities.startLeader() },
            enabled = s.canStartLeader,
            colors = ButtonDefaults.buttonColors(containerColor = scheme.primaryContainer, contentColor = scheme.onPrimaryContainer),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("activities.vote.startLeader"),
        ) { Text(activitiesStartLeaderTitle(s)) }
        Text(if (s.leaderVotes == 0) conclaveString("act_no_votes") else "", style = MaterialTheme.typography.bodySmall,
            color = scheme.onSurfaceVariant)
        TextButton(onClick = { activities.cancelVote() }, enabled = s.canCancelVote,
            modifier = Modifier.heightIn(min = 48.dp).testTag("activities.vote.cancel")) { Text(conclaveString("act_cancel_vote")) }
    }
}

@Composable
private fun GameRow(row: GameCatalogRow, onOpen: () -> Unit) {
    GroupedActionRow(row.name, "activities.game.${row.id}", onOpen,
        value = if (row.isPlayable) row.detail else (activitiesReason(row.reason) ?: row.detail),
        icon = gameGlyphIcon(row.id), enabled = row.isPlayable)
}

@Composable
private fun AppItem(app: AppRowModel, onOpen: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val identifier = "activities.app.${app.id}"
    val usable = app.canOpen || app.isOpen || app.isPending
    GroupedRow(
        Modifier.testTag(identifier).then(if (app.canOpen) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier),
        leading = { GroupedRowIcon(activityStageIcon(ActivityKind.app.rawValue, app.id), scheme.dimmed(scheme.onSurface, usable)) },
        trailing = {
            if (app.isOpen && !app.isPending) Text(conclaveString("act_open"), style = MaterialTheme.typography.labelLarge, color = scheme.onSurface)
            else GroupedRowSpinner(app.isPending)
        },
    ) { GroupedRowText(activitiesAppName(app.id), identifier, activitiesAppDetail(app.id), enabled = usable) }
}

@Composable
private fun GamesLoadingRow() {
    GroupedRow(leading = { GroupedRowIcon(ConclaveIcons.SportsEsportsFill1) }, trailing = { GroupedRowSpinner(shown = true) }) {
        Text(conclaveString("act_loading_games"), style = groupedRowTitleStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun GamesNoteRow(text: String) {
    GroupedRow(leading = { GroupedRowIcon(ConclaveIcons.SportsEsportsFill1) }) {
        Text(text, style = groupedRowTitleStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun GameSetupPage(activities: ActivitiesPresenter, gameId: String, reservation: PaddingValues) {
    LaunchedEffect(gameId) { activities.beginSetup(gameId) }
    val setup = activities.setup
    val scheme = MaterialTheme.colorScheme
    val density = LocalDensity.current
    var startHeightPx by remember(gameId) { mutableIntStateOf(0) }
    val hasSetup = setup != null && setup.gameId == gameId
    val startClearance = if (hasSetup) {
        if (startHeightPx > 0) with(density) { startHeightPx.toDp() } else 64.dp
    } else 0.dp
    Box(Modifier.fillMaxSize().testTag("activities.setup")) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(
            top = reservation.calculateTopPadding(),
            bottom = reservation.calculateBottomPadding() + startClearance + 8.dp,
        )) {
            if (setup != null && setup.gameId == gameId) {
                if (setup.detail.isNotEmpty()) {
                    item(key = "detail") {
                        Text(setup.detail, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurface,
                            modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 16.dp))
                    }
                }
                groupedRows {
                    row("players", "value") {
                        GroupedValueRow(conclaveString("act_players"), activitiesPlayerRange(setup.minPlayers, setup.maxPlayers),
                            "activities.setup.players", ConclaveIcons.GroupsFill1)
                    }
                    for (option in setup.options) {
                        if (option.isVisible) row("o:" + option.id, option.kind) {
                            GameOptionControl(option, initialText = activities.draftText(option.id),
                                enabled = setup.phase != SetupPhase.starting && setup.phase != SetupPhase.slow,
                                onSelect = { value -> activities.setOption(option.id, value = value) },
                                onText = { text -> activities.setText(option.id, text = text) })
                        }
                    }
                }
            } else {
                groupedRows { row("loading", "note") { GamesLoadingRow() } }
            }
        }
        if (setup != null && setup.gameId == gameId) {
            SetupStartBar(activities, setup, modifier = Modifier.align(Alignment.BottomCenter)
                .padding(bottom = reservation.calculateBottomPadding()).onSizeChanged { size ->
                    if (startHeightPx != size.height) startHeightPx = size.height
                })
        }
    }
}

@Composable
private fun SetupStartBar(activities: ActivitiesPresenter, setup: GameSetupModel, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    val starting = setup.phase == SetupPhase.starting || setup.phase == SetupPhase.slow
    Box(modifier.fillMaxWidth().testTag("activities.setup.bar")) {
        ConclaveFloatingActionScrim(Modifier.matchParentSize())
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Button(
                onClick = { activities.startGame() },
                enabled = setup.canStart && !starting,
                colors = ButtonDefaults.buttonColors(containerColor = scheme.primaryContainer, contentColor = scheme.onPrimaryContainer),
                modifier = Modifier.heightIn(min = 48.dp).testTag("activities.setup.start"),
            ) {
                if (starting) {
                    CircularProgressIndicator(Modifier.size(18.dp), color = scheme.onPrimaryContainer, strokeWidth = 2.dp)
                    Spacer(Modifier.size(8.dp))
                }
                Text(activitiesStartTitle(setup), textAlign = TextAlign.Center)
            }
            val footer = activitiesSetupFooter(setup)
            if (footer != null) {
                Text(footer, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, textAlign = TextAlign.Center,
                    modifier = Modifier.testTag("activities.setup.footer"))
            }
        }
    }
}

@Composable
private fun BrowserLauncherPage(activities: ActivitiesPresenter, reservation: PaddingValues) {
    var url by rememberSaveable { mutableStateOf("") }
    val browser = activities.snapshot.browser
    val message = activitiesBrowserMessage(browser)
    val scheme = MaterialTheme.colorScheme
    val density = LocalDensity.current
    var primaryHeightPx by remember { mutableIntStateOf(0) }
    val primaryClearance = if (primaryHeightPx > 0) with(density) { primaryHeightPx.toDp() } else 64.dp
    Box(Modifier.fillMaxSize().testTag("activities.browser.page")) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(
            top = reservation.calculateTopPadding(),
            bottom = reservation.calculateBottomPadding() + primaryClearance + 8.dp,
        )) {
            item(key = "url") {
                OutlinedTextField(
                    value = url,
                    onValueChange = { url = it; activities.clearBrowserValidation() },
                    label = { Text(conclaveString("br_website")) },
                    singleLine = true,
                    isError = message != null,
                    supportingText = if (message != null) ({ Text(message) }) else null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false, imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { activities.submitBrowserURL(url) }),
                    modifier = Modifier.fillMaxWidth().padding(16.dp).testTag("activities.browser.url"),
                )
            }
            if (browser.isActive) {
                groupedRows {
                    row("session", "value") {
                        GroupedValueRow(conclaveString("br_session"), activitiesProviderTitle(browser.provider), "activities.browser.session",
                            activityGlyphIcon(ActivityGlyph.browser))
                    }
                }
            }
        }
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(bottom = reservation.calculateBottomPadding())
            .onSizeChanged { size -> if (primaryHeightPx != size.height) primaryHeightPx = size.height }
            .testTag("activities.browser.bar")) {
            ConclaveFloatingActionScrim(Modifier.matchParentSize())
            Button(
                onClick = { activities.submitBrowserURL(url) },
                enabled = browser.phase == BrowserPhase.idle && browser.isAvailable,
                colors = ButtonDefaults.buttonColors(containerColor = scheme.primaryContainer, contentColor = scheme.onPrimaryContainer),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).heightIn(min = 48.dp)
                    .testTag("activities.browser.primary"),
            ) {
                if (browser.phase != BrowserPhase.idle) {
                    CircularProgressIndicator(Modifier.size(18.dp), color = scheme.onPrimaryContainer, strokeWidth = 2.dp)
                    Spacer(Modifier.size(8.dp))
                }
                Text(activitiesBrowserPrimary(browser))
            }
        }
    }
}
