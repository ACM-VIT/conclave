package conclave.module

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.clip
import androidx.compose.material3.MaterialTheme
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow

internal class StageChromeVisibilityState {
    var state by mutableStateOf(ChromeVisibilityState.initial)
        private set
    var canAutoHide: Boolean = false
        private set
    var capsuleWidth by mutableStateOf(0.dp)

    fun send(event: ChromeVisibilityEvent) {
        val next = ChromeAutoHidePolicy.reduce(state, event = event, canAutoHide = canAutoHide)
        if (next != state) state = next
    }

    fun setCanAutoHide(value: Boolean) {
        if (canAutoHide == value) return
        canAutoHide = value
        send(ChromeVisibilityEvent.blockerChanged)
    }
}

private class StageChromeAccess(
    val system: ConclaveSystemAccessibility, val screenReader: Boolean, val blocker: AutoHideBlocker, val timeoutMillis: Double,
) {
    val canAutoHideHeader: Boolean
        get() = ChromeAutoHidePolicy.canAutoHideHeader(blocker = blocker, voiceOver = screenReader, switchControl = false, focusInChrome = false)

    fun controlsHidden(state: ChromeVisibilityState): Boolean = ChromeAutoHidePolicy.controlsHidden(state, canAutoHide =
        ChromeAutoHidePolicy.canAutoHide(blocker = blocker, voiceOver = screenReader, switchControl = false, focusInChrome = false))

    val enter: EnterTransition
        get() = if (system.removeAnimations) EnterTransition.None else fadeIn(animationSpec = ConclaveMotion.chromeFade())
    val exit: ExitTransition
        get() = if (system.removeAnimations) ExitTransition.None else fadeOut(animationSpec = ConclaveMotion.chromeFade())
}

@Composable
private fun rememberStageChromeAccess(stage: StagePresenter, forceScreenReader: Boolean): StageChromeAccess {
    val access = rememberSystemAccessibility()
    val accessState = access.state()
    val screenReader = forceScreenReader || accessState.isScreenReaderRunning
    val blocker = ChromeAutoHidePolicy.effectiveBlocker(presenter = stage.autoHideBlocker, screenReader = screenReader, focusInChrome = false)
    return StageChromeAccess(access, screenReader, blocker, accessState.recommendedTimeoutMillis)
}

@Composable
internal fun StageControls(shell: MeetingShellPresenter, stage: StagePresenter, chrome: StageChromeVisibilityState, forceScreenReader: Boolean) {
    val access = rememberStageChromeAccess(stage, forceScreenReader)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val windowWidth = maxWidth
        val windowHeight = maxHeight
        AnimatedVisibility(
            visible = !access.controlsHidden(chrome.state), enter = access.enter, exit = access.exit,

            modifier = Modifier.align(Alignment.BottomCenter)
                .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout)
                    .only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal))
                .padding(bottom = 12.dp),
        ) {
            StageBarSlot(shell, stage, windowWidth, windowHeight)
        }
    }
}

@Composable
internal fun StageChrome(
    shell: MeetingShellPresenter, stage: StagePresenter, chrome: StageChromeVisibilityState, forceScreenReader: Boolean,
    onMinimize: () -> Unit, onRoute: () -> Unit, modifier: Modifier = Modifier,
) {
    val access = rememberStageChromeAccess(stage, forceScreenReader)
    val screenReader = access.screenReader
    val canAutoHide = access.canAutoHideHeader
    SideEffect { chrome.setCanAutoHide(canAutoHide) }
    val state = chrome.state
    val armed = ChromeAutoHidePolicy.shouldArm(state, canAutoHide = canAutoHide)

    val timeout = access.timeoutMillis
    LaunchedEffect(state.armSerial, armed) {
        if (!armed) return@LaunchedEffect
        val delayMillis = ChromeAutoHidePolicy.hideDelayMillis(timeoutMillis = timeout, holdUntilMillis = stage.recentJoinHoldUntilMillis,
            nowMillis = System.currentTimeMillis().toDouble())
        delay(delayMillis.toLong())
        chrome.send(ChromeVisibilityEvent.timerFired)
    }
    LaunchedEffect(screenReader) {
        if (screenReader) chrome.send(ChromeVisibilityEvent.screenReaderOn)
    }
    StageChromeRevealObserver(shell, chrome)
    val controls = LocalCallControls.current
    var routeSheetOpen by remember { mutableStateOf(false) }
    val routeAction: () -> Unit = {
        if (controls != null) {
            routeSheetOpen = true
        } else {
            onRoute()
        }
    }
    val visible = !state.isHidden
    val enter = access.enter
    val exit = access.exit
    BoxWithConstraints(modifier.fillMaxSize()) {
        val capsuleMax = if (maxWidth >= 600.dp) 360.dp else maxWidth * ConclaveChromeMetrics.CAPSULE_MAX_WIDTH_FRACTION
        Column(
            Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                .padding(12.dp).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {

            Box(Modifier.heightIn(min = ConclaveChromeMetrics.HEIGHT_DP.dp)) {
                androidx.compose.animation.AnimatedVisibility(visible = visible, enter = enter, exit = exit) {
                    StageTopRow(stage, chrome, capsuleMax, onMinimize, routeAction)
                }
            }
            androidx.compose.animation.AnimatedVisibility(visible = stage.chrome.isWatchTogetherHidden, enter = enter,
                exit = exit, modifier = Modifier.fillMaxWidth()) {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    StageWatchTogetherPill(stage)
                }
            }
        }
    }
    if (routeSheetOpen && controls != null) {
        AudioRouteSheet(controls, stage, onDismiss = { routeSheetOpen = false })
    }
}

@Composable
private fun StageChromeRevealObserver(shell: MeetingShellPresenter, chrome: StageChromeVisibilityState) {
    var microphoneOn = false
    for (row in shell.controls.rows) {
        if (row.id == MeetingControlID.microphone.rawValue) microphoneOn = row.isOn
    }
    val panelOpen = shell.panels.snapshot.current != null
    var seenMicrophone by remember { mutableStateOf<Boolean?>(null) }
    var seenPanel by remember { mutableStateOf(panelOpen) }
    LaunchedEffect(microphoneOn) {
        if (seenMicrophone != null && seenMicrophone != microphoneOn) chrome.send(ChromeVisibilityEvent.muteChanged)
        seenMicrophone = microphoneOn
    }
    LaunchedEffect(panelOpen) {
        if (seenPanel && !panelOpen) chrome.send(ChromeVisibilityEvent.panelClosed)
        seenPanel = panelOpen
    }
}

@Composable
private fun StageTopRow(
    stage: StagePresenter, chrome: StageChromeVisibilityState, capsuleMax: Dp, onMinimize: () -> Unit, onRoute: () -> Unit,
) {
    val snapshot = stage.chrome
    val density = LocalDensity.current
    val haptics = rememberConclaveHaptics()
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        ConclaveMinimizeButton(onClick = onMinimize, identifier = "stage.minimize")
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f)) {
            StageCapsule(stage, capsuleMax, Modifier.onSizeChanged { chrome.capsuleWidth = with(density) { it.width.toDp() } })
        }
        Spacer(Modifier.width(8.dp))
        val playing = snapshot.nowPlaying
        if (playing != null) {
            StageActivityButton(stage, playing)
            Spacer(Modifier.width(8.dp))
        }
        ConclaveRouteButton(routeKind = snapshot.routeKind, routeName = snapshot.routeName, onClick = onRoute, identifier = "stage.route")
        if (snapshot.canFlipCamera) {
            Spacer(Modifier.width(8.dp))
            ConclaveFlipCameraButton(isFront = snapshot.isFrontCamera, onClick = {

                if (StageCameraFlip.perform(stage)) haptics.gesture(FeedbackKind.selectionChanged)
            }, identifier = "stage.flip")
        }
    }
}

@Composable
private fun StageCapsule(stage: StagePresenter, maxWidth: Dp, modifier: Modifier) {
    val model = stage.capsule
    val title = if (model.subtitleKind == AttendeeViewerPolicy.capsuleLiveKind) attendeeTitle(model.title) else model.title
    ConclaveMeetingCapsule(title = title, subtitle = stageCapsuleSubtitle(model), identifier = "stage.capsule",
        onClick = { stage.openMeetingInfo() }, modifier = modifier, locked = model.isLocked, captionsOn = model.captionsOn,
        live = model.subtitleKind == AttendeeViewerPolicy.capsuleLiveKind, maxWidth = maxWidth)
}

@Composable
internal fun stageCapsuleSubtitle(model: StageCapsuleModel): String = when (model.subtitleKind) {
    StageCapsuleModel.youPresentingKind -> conclaveString("stg_you_presenting")
    StageCapsuleModel.presentingKind -> conclaveString("ds_is_presenting", model.subtitleName)

    AttendeeViewerPolicy.capsuleLiveKind -> attendeeCapsuleSubtitle()
    StageCapsuleModel.aloneKind -> conclaveString("stg_just_you")
    else -> conclavePlural("stg_participants_count", model.count, model.count)
}

@Composable
private fun StageWatchTogetherPill(stage: StagePresenter) {
    val scheme = MaterialTheme.colorScheme
    val ext = LocalConclaveExtendedColors.current
    val rejoinLabel = conclaveString("stg_rejoin_watch_together")
    Row(
        Modifier.clip(CircleShape).background(scheme.surfaceContainerHigh).border(1.dp, ext.border, CircleShape)
            .padding(start = 12.dp, end = 4.dp).testTag("stage.watchTogether"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(ConclaveIcons.SmartDisplayFill0, contentDescription = null, tint = scheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
        Text(conclaveString("stg_watch_together_playing"), style = MaterialTheme.typography.labelLarge, color = scheme.onSurfaceVariant,
            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        Button(
            onClick = { stage.rejoinWatchTogether() },
            contentPadding = PaddingValues(horizontal = 14.dp),
            modifier = Modifier.heightIn(min = 32.dp).testTag("stage.watchTogether.rejoin")
                .semantics { contentDescription = rejoinLabel },
        ) {
            Text(conclaveString("pm_rejoin"), style = MaterialTheme.typography.labelLarge, maxLines = 1)
        }
    }
}

@Composable
private fun StageActivityButton(stage: StagePresenter, playing: NowPlayingChip) {
    val name = activityStageDisplayName(playing.kind, playing.name)
    val icon = when (playing.kind) {
        "app" -> ConclaveIcons.AppsFill0
        "browser" -> ConclaveIcons.PublicFill0
        else -> ConclaveIcons.SportsEsportsFill0
    }
    Box {
        ConclaveChromeButton(description = conclaveString("stg_show_activity", name), icon = icon, identifier = "stage.activity",
            onClick = { stage.showHiddenActivity() }, stateText = conclaveString("stg_activity_running", name))
        Box(Modifier.align(Alignment.TopEnd).size(10.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary)
            .border(2.dp, LocalConclaveExtendedColors.current.stage, CircleShape))
    }
}

@Composable
private fun StageBarSlot(shell: MeetingShellPresenter, stage: StagePresenter, windowWidth: Dp, windowHeight: Dp) {
    val controls = LocalCallControls.current
    if (controls == null) {
        Box(Modifier) {}
        return
    }
    CallControlBar(controls, windowWidth = windowWidth, windowHeight = windowHeight)
}
