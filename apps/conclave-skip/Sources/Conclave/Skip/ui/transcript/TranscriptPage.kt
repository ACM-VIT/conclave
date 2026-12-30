package conclave.module

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
internal fun TranscriptPage(
    presenter: TranscriptPresenter,
    panels: PanelCoordinator,
    request: PanelRequest,
    variant: InCallPageVariant,
    appearance: PanelAppearance,
    miniTile: CallMiniTileModel?,
    miniTileVideo: (@Composable () -> Unit)?,
    onMounted: () -> Unit,
    onDisposed: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbars = remember { SnackbarHostState() }
    val page = remember(presenter) { TranscriptPageState(presenter) }
    LaunchedEffect(request.presentationID) {
        presenter.panelDidOpen(destination = request.destination)
        page.seed()
    }
    DisposableEffect(presenter) {
        onDispose { presenter.panelDidClose() }
    }

    val destination = panels.destinationRequest
    LaunchedEffect(destination?.sequence) {
        val latest = panels.latestDestination(request.presentationID) ?: return@LaunchedEffect
        presenter.panelDidOpen(destination = latest.destination)
    }
    val snapshot = presenter.snapshot
    val tab = presenter.tab
    val copiedText = conclaveString("trn_copied")
    val shareSubject = conclaveString("trn_share_subject")
    val recapPosted = conclaveString("trn_recap_posted")
    val recapFailed = conclaveString("trn_recap_failed")
    val tryAgain = conclaveString("ds_try_again")
    val showsStartBar = TranscriptViewPolicy.showsStartBar(body = snapshot.body, offersStart = snapshot.offersStart)
    val waitsForHost = TranscriptViewPolicy.waitsForHost(body = snapshot.body, isViewOnly = snapshot.isViewOnly)
    val showsRestart = snapshot.body == TranscriptBody.content && snapshot.status == TranscriptStatusKind.ended && snapshot.offersStart
    val showsAskComposer = snapshot.body == TranscriptBody.content &&
        TranscriptViewPolicy.showsAskComposer(tab = tab, canAsk = snapshot.canAsk, phase = snapshot.phase)

    val announcement = presenter.announcement
    LaunchedEffect(announcement?.id) {
        val kind = announcement?.kind ?: return@LaunchedEffect
        if (kind == TranscriptAnnouncementKind.recapPosted) {
            snackbars.showSnackbar(recapPosted)
        } else if (kind == TranscriptAnnouncementKind.recapFailed) {
            val result = snackbars.showSnackbar(recapFailed, actionLabel = tryAgain, duration = SnackbarDuration.Long)
            if (result == SnackbarResult.ActionPerformed) presenter.postRecapToChat()
        }
    }
    val titleStatus = if (snapshot.body == TranscriptBody.content) TranscriptViewPolicy.titleStatus(snapshot.status) else TranscriptStatusKind.none
    val titleNote = TranscriptCopy.status(titleStatus)?.let { conclaveString(it) } ?: ""
    InCallPage(
        title = conclaveString("trn_title"),
        note = titleNote,
        variant = variant,
        appearance = appearance,
        hasComposer = showsAskComposer || showsStartBar || waitsForHost || showsRestart,
        miniTile = miniTile,
        onClose = { panels.dismiss(cancelPending = true) },
        onMounted = onMounted,
        onDisposed = onDisposed,
        miniTileVideo = miniTileVideo,
        composer = {
            if (showsAskComposer) {
                TranscriptAskComposer(presenter, snapshot, page)
            } else if (showsStartBar) {
                TranscriptStartBar(presenter, snapshot.startKind, "transcript.start")
            } else if (waitsForHost) {
                TranscriptWaitingBar()
            } else if (showsRestart) {
                TranscriptStartBar(presenter, TranscriptStartKind.start, "transcript.status.start")
            }
        },
        miniTileAtBottom = true,
        contentMode = InCallPageContent.lazyList,
        snackbarHost = { SnackbarHost(snackbars) },
        actions = {
            TranscriptOverflowMenu(presenter, snapshot, page,
                onExport = {
                    val file = TranscriptExport.build(context, presenter)
                    scope.launch {
                        val written = TranscriptExport.write(context, file) ?: return@launch
                        TranscriptExport.share(context, written, shareSubject)
                    }
                },
                onCopy = {
                    val text = presenter.copyText(labels = TranscriptExport.labels(context, presenter.inputs.roomId),
                        timeLabel = { millis -> TranscriptExport.clock(context, millis) })
                    presenter.noteCopied()
                    if (TranscriptExport.copy(context, shareSubject, text)) {
                        scope.launch { snackbars.showSnackbar(copiedText) }
                    }
                })
        },
    ) { reservation ->
        Box(Modifier.fillMaxSize().testTag("transcript.panel")) {
            Column(Modifier.fillMaxSize()) {
                when (snapshot.body) {
                    TranscriptBody.loading -> ConclaveLoadingStatus("transcript.loading", label = conclaveString("trn_loading"),
                        modifier = Modifier.fillMaxSize().padding(reservation))
                    TranscriptBody.unavailable -> ConclaveErrorStatus(
                        title = conclaveString("trn_unavailable_title"), body = conclaveString("trn_unavailable_body"),
                        icon = ConclaveIcons.ErrorFill1, identifier = "transcript.unavailable", onRetry = { presenter.retryConnection() },
                        modifier = Modifier.fillMaxSize().padding(reservation))
                    TranscriptBody.relayUnavailable -> ConclaveEmptyStatus(
                        title = conclaveString("trn_relay_unavailable_title"), body = conclaveString("trn_relay_unavailable_body"),
                        icon = ConclaveIcons.ClosedCaptionFill0, identifier = "transcript.relayUnavailable",
                        modifier = Modifier.fillMaxSize().padding(reservation))
                    TranscriptBody.startCard -> TranscriptStartPage(presenter, snapshot, reservation)
                    TranscriptBody.content -> {
                        TranscriptSessionHeader(presenter, snapshot, tab)
                        when (tab) {
                            TranscriptTab.transcript -> TranscriptFeedList(presenter.feed,
                                isListening = snapshot.status == TranscriptStatusKind.live, reservation = reservation)
                            TranscriptTab.ask -> TranscriptAskList(presenter, reservation)
                            TranscriptTab.minutes -> TranscriptMinutesList(presenter, snapshot, reservation)
                        }
                    }
                }
            }
            TranscriptAnnouncementRegion(presenter)
            if (snapshot.body == TranscriptBody.content && tab == TranscriptTab.transcript && rememberSystemAccessibility().touchExploration) {
                TranscriptFinalizedRegion(presenter.feed)
            }
        }
    }
    if (snapshot.stop == StopPhase.confirming) {
        TranscriptStopDialog(presenter)
    }
    AIKeySheetHost(presenter.roomAI, AIConsentHost.transcript)
    AIConsentSheetHost(presenter.aiConsent, AIConsentHost.transcript)
}

internal class TranscriptPageState(val presenter: TranscriptPresenter) {
    var askDraft by mutableStateOf("")
    var menuOpen by mutableStateOf(false)

    fun seed() {
        askDraft = presenter.drafts.ask
    }

    fun updateAsk(value: String) {
        askDraft = value
        presenter.drafts.ask = value
    }
}

@Composable
private fun TranscriptOverflowMenu(
    presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, page: TranscriptPageState, onExport: () -> Unit, onCopy: () -> Unit,
) {
    val enabled = TranscriptViewPolicy.menuEnabled(hasContent = snapshot.hasContent, canStop = snapshot.canStop,
        offersRecap = snapshot.offersRecapToChat)
    val fixtures = TranscriptDiagnostics.driver != null
    if (!enabled && !fixtures) return
    val scheme = MaterialTheme.colorScheme
    Box {
        IconButton(onClick = { page.menuOpen = true }, modifier = Modifier.testTag("transcript.menu")) {
            Icon(ConclaveIcons.MoreVertFill0, contentDescription = conclaveString("trn_more_actions"), tint = scheme.onSurfaceVariant)
        }
        ConclaveDropdownMenu(expanded = page.menuOpen, onDismissRequest = { page.menuOpen = false }, identifier = "transcript.menu") {
            if (snapshot.canPause) {
                val paused = snapshot.phase == LiveNotesPhase.paused
                ConclaveMenuItem(
                    title = conclaveString(if (paused) "trn_resume_live_notes" else "trn_pause_live_notes"),
                    identifier = "transcript.menu.pause",
                    onClick = {
                        page.menuOpen = false
                        if (paused) presenter.resume() else presenter.pause()
                    },
                    leadingIcon = if (paused) ConclaveIcons.PlayArrowFill1 else ConclaveIcons.PauseFill1,
                    enabled = !snapshot.controlsDisabled,
                )
            }
            if (snapshot.hasContent) {
                ConclaveMenuItem(
                    title = conclaveString("trn_export"),
                    identifier = "transcript.menu.export",
                    onClick = {
                        page.menuOpen = false
                        onExport()
                    },
                    leadingIcon = ConclaveIcons.ShareFill0,
                )
                ConclaveMenuItem(
                    title = conclaveString("trn_copy"),
                    identifier = "transcript.menu.copy",
                    onClick = {
                        page.menuOpen = false
                        onCopy()
                    },
                    leadingIcon = ConclaveIcons.ContentCopyFill0,
                )
            }
            if (snapshot.offersRecapToChat) {
                ConclaveMenuItem(
                    title = conclaveString("trn_post_recap"),
                    identifier = "transcript.menu.recap",
                    onClick = {
                        page.menuOpen = false
                        presenter.postRecapToChat()
                    },
                    leadingIcon = ConclaveIcons.DescriptionFill0,
                    enabled = snapshot.recap != RecapPhase.posting,
                )
            }
            if (snapshot.canStop) {
                if (snapshot.hasContent || snapshot.offersRecapToChat) ConclaveMenuDivider()
                ConclaveMenuItem(
                    title = conclaveString("trn_stop_menu"),
                    identifier = "transcript.menu.stop",
                    onClick = {
                        page.menuOpen = false
                        presenter.requestStop()
                    },
                    role = ConclaveMenuRole.Destructive,
                    leadingIcon = ConclaveIcons.StopFill1,
                    enabled = !snapshot.controlsDisabled,
                )
            }
            if (fixtures) TranscriptFixtureMenuItems(onRun = { page.menuOpen = false })
        }
    }
}

@Composable
private fun TranscriptStopDialog(presenter: TranscriptPresenter) {
    val title = conclaveString("trn_stop_title")
    val message = conclaveString("trn_stop_message")
    val confirm = conclaveString("trn_stop_confirm")
    val model = remember(title, message, confirm) {
        ConclaveDialogModel(kind = ConclaveDialogKind.confirmation, title = title, message = message, confirmTitle = confirm,
            confirmRole = ConclaveDialogRole.destructive)
    }
    ConclaveDialog(model = model, identifier = "transcript.stopDialog", onConfirm = { presenter.confirmStop() },
        onDismiss = { presenter.cancelStop() })
}

@Composable
private fun TranscriptSessionHeader(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, tab: TranscriptTab) {
    val tabs = snapshot.tabs.toList()
    if (tabs.isNotEmpty()) {
        val options = tabs.map { ConclaveSegmentModel(id = it.rawValue, title = conclaveString(TranscriptCopy.tab(it)), isEnabled = true) }
        ConclaveTabSwitch(options = options, selectedId = tab.rawValue, identifier = "transcript.tabs",
            onSelect = { raw -> presenter.select(TranscriptTab.init(rawValue = raw) ?: TranscriptTab.transcript) })
    }
    TranscriptIssueBanner(presenter, snapshot)
}

@Composable
private fun TranscriptIssueBanner(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, insets: Dp = 16.dp) {
    val tryAgain = conclaveString("ds_try_again")
    if (snapshot.stop == StopPhase.failed) {
        ConclaveBanner(kind = ConclaveBannerKind.Error, text = conclaveString("trn_issue_stop_failed"), identifier = "transcript.stopFailed",
            inCall = false, modifier = Modifier.padding(horizontal = insets, vertical = 8.dp),
            actions = listOf(ConclaveBannerAction(tryAgain, "transcript.stopFailed.retry") { presenter.confirmStop() }))
        return
    }
    if (snapshot.issue == TranscriptIssue.none) return
    val name = TranscriptCopy.issue(snapshot.issue)
    val text = if (name != null) conclaveString(name) else snapshot.issueServerText
    if (text.isEmpty()) return
    val actions = if (snapshot.issue == TranscriptIssue.relayFailed) {
        listOf(ConclaveBannerAction(tryAgain, "transcript.issue.retry") { presenter.retryConnection() })
    } else emptyList()
    ConclaveBanner(
        kind = if (snapshot.issue == TranscriptIssue.controlsReconnecting) ConclaveBannerKind.Reconnecting else ConclaveBannerKind.Warning,
        text = text, identifier = "transcript.issue", inCall = false, maxLines = 4, actions = actions,
        modifier = Modifier.padding(horizontal = insets, vertical = 8.dp),
    )
}

private fun transcriptTabIcon(tab: TranscriptTab): ImageVector = when (tab) {
    TranscriptTab.transcript -> ConclaveIcons.ClosedCaptionFill0
    TranscriptTab.ask -> ConclaveIcons.QuizFill0
    TranscriptTab.minutes -> ConclaveIcons.DescriptionFill0
}

@Composable
private fun TranscriptStartPage(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, reservation: PaddingValues) {
    LazyColumn(modifier = Modifier.fillMaxSize().testTag("transcript.startCard"), contentPadding = reservation) {
        if (snapshot.issue != TranscriptIssue.none) {
            item(key = "issue", contentType = "banner") { TranscriptIssueBanner(presenter, snapshot) }
        }
        groupedRows {
            for (tab in TranscriptViewPolicy.aboutTabs(isViewOnly = snapshot.isViewOnly, canAsk = snapshot.canAsk)) {
                row(tab.rawValue, "about") {
                    GroupedValueRow(conclaveString(TranscriptCopy.tab(tab)), conclaveString(TranscriptCopy.about(tab)),
                        "transcript.about.${tab.rawValue}", transcriptTabIcon(tab))
                }
            }
        }
    }
}

@Composable
private fun TranscriptStartBar(presenter: TranscriptPresenter, kind: TranscriptStartKind, identifier: String) {
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        ConclaveButton(
            modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth(),
            title = conclaveString(TranscriptCopy.startButton(kind)),
            role = ConclaveButtonRole.Primary,
            identifier = identifier,
            onClick = { presenter.start() },
        )
    }
}

@Composable
private fun TranscriptWaitingBar() {
    Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), contentAlignment = Alignment.Center) {
        ConclaveText(conclaveString("trn_waiting_for_host"), line = "transcript.viewOnly",
            style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun TranscriptAnnouncementRegion(presenter: TranscriptPresenter) {
    val announcement = presenter.announcement ?: return
    val name = TranscriptCopy.announcement(announcement.kind) ?: return
    val text = conclaveString(name)
    Box(Modifier.size(1.dp).semantics {
        liveRegion = LiveRegionMode.Polite
        contentDescription = text
    })
}

@Composable
private fun TranscriptFinalizedRegion(feed: TranscriptFeed) {
    var spoken by remember { mutableStateOf("") }
    var lastSpokenAt by remember { mutableStateOf(0L) }
    val line = feed.finalized
    val speaker = if (line.speakerName.isEmpty()) conclaveString("trn_speaker") else line.speakerName
    LaunchedEffect(line.serial) {
        if (line.serial <= 0 || line.text.isEmpty()) return@LaunchedEffect
        val wait = 2_000L - (System.currentTimeMillis() - lastSpokenAt)
        if (wait > 0) delay(wait)
        lastSpokenAt = System.currentTimeMillis()
        spoken = speaker + ": " + line.text
    }
    if (spoken.isEmpty()) return
    Box(Modifier.size(1.dp).semantics {
        liveRegion = LiveRegionMode.Polite
        contentDescription = spoken
    })
}

@Composable
private fun TranscriptFixtureMenuItems(onRun: () -> Unit) {
    ConclaveMenuDivider()
    for (script in TranscriptFixtureScriptName.allCases) {
        ConclaveMenuItem(
            title = script.rawValue,
            identifier = "transcript.fixture." + script.rawValue,
            onClick = {
                TranscriptDiagnostics.driver?.run(script)
                onRun()
            },
        )
    }
    ConclaveMenuItem(title = TranscriptDiagnostics.readout(), identifier = "transcript.calls", onClick = {}, enabled = false)
}
