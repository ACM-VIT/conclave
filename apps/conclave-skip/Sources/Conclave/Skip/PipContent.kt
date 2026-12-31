package conclave.module

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.concurrent.atomic.AtomicBoolean
import org.webrtc.VideoFrame
import org.webrtc.VideoSink

internal fun pipCallStatus(shell: MeetingShellPresenter): PipStatus {
    val snapshot = CallActionDispatcher.attachedPresence()?.snapshot
    return PipContentPolicy.status(
        phase = snapshot?.phase ?: CallPresencePhasePolicy.phase(sessionPhase = shell.session.phase, interruption = AudioInterruptionKind.none),
        interruption = snapshot?.interruption ?: AudioInterruptionKind.none,
    )
}

@Composable
internal fun NativePipOverlay(stage: StagePresenter, status: PipStatus, modifier: Modifier = Modifier, rendersVideo: Boolean = true) {
    val pip = stage.pip
    val choice = pip.shown
    val person = if (choice.isEmpty || choice.isPage) null else stage.tileChrome.entry(choice.userId).model
    val videoKey = pip.shownVideoKey
    stage.frameSizes.revision
    val pictureRatio = stage.frameSizes.size(choice.slotId).ratio
    val isDrawn = choice.isPage || !choice.isShare || pictureRatio > 0.0
    val isReceiving = isReceivingStageVideo(choice.userId, isLocal = choice.isLocal, isShare = choice.isShare, videoKey = videoKey)
    val isWaiting = person != null && !choice.isShare && stage.tileChrome.entry(choice.userId).picture.isWaiting
    val hasPicture = rendersVideo && isDrawn && !isWaiting && (choice.isPage || (isReceiving && videoKey.isNotEmpty()))
    val density = LocalDensity.current
    BoxWithConstraints(modifier.fillMaxSize()) {
        val width = maxWidth.value.toDouble()
        val height = maxHeight.value.toDouble()
        val shortSidePixels = minOf(constraints.maxWidth, constraints.maxHeight).toDouble()
        LaunchedEffect(shortSidePixels) {
            pip.setWindow(shortSidePixels = shortSidePixels)
            PipManager.windowSized()
        }
        val content = PipContentPolicy.content(
            choice = choice,
            person = person?.displayName ?: "",
            page = pip.page,
            hasPicture = hasPicture,
            isGroup = pip.isGroup,
            isYouMuted = pip.isYouMuted,
            asking = pip.asking,
            status = status,
            windowWidth = width,
        )
        val avatar = PipContentPolicy.avatarDiameter(windowWidth = width, windowHeight = height)
        CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale = 1f)) {
            val labelHeight = PipStageLayoutPolicy.labelHeight(choice, pictureRatio = pictureRatio, width = width, height = height)
            NativePipContentLayer(content, person?.avatarSeed ?: content.name, avatarDiameter = avatar, windowWidth = width,
                labelHeight = labelHeight)
        }
    }
}

@Composable
private fun NativePipContentLayer(
    content: PipContentModel, avatarSeed: String, avatarDiameter: Double, windowWidth: Double, labelHeight: Double,
) {
    val ext = LocalConclaveExtendedColors.current
    val label = content.label
    val title = pipLabelTitle(label, label.title)
    val description = if (title != null && label.title != PipTitleKind.person) title
        else if (content.kind == PipContentKind.picture) conclaveString("sys_pip_content", content.name) else content.name
    val muted = conclaveString("ds_you") + ", " + conclaveString("stg_pip_muted")
    Box(
        Modifier.fillMaxSize().testTag("pip.content").clearAndSetSemantics {
            contentDescription = description
            if (label.showsYouAreMuted) stateDescription = muted
        },
    ) {
        if (content.kind != PipContentKind.picture) Box(Modifier.fillMaxSize().background(ext.stage))
        if (content.kind == PipContentKind.avatar) {
            Box(Modifier.fillMaxSize().padding(bottom = if (label.isEmpty) 0.dp else labelHeight.dp),
                contentAlignment = Alignment.Center) {
                ConclaveAvatar(ConclaveAvatarIdentity.fromSeed(avatarSeed), avatarDiameter.dp)
            }
        }
        if (!label.isEmpty) PipLabel(label, title, pipLabelTitle(label, label.shortTitle), windowWidth, labelHeight,
            Modifier.align(Alignment.BottomCenter))
    }
}

@Composable
private fun PipLabel(
    label: PipLabelModel, title: String?, shortTitle: String?, windowWidth: Double, height: Double, modifier: Modifier,
) {
    val ink = MaterialTheme.colorScheme.onSurface
    val style = LocalTextStyle.current.merge(TextStyle(color = ink, fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold))
    val you = conclaveString("ds_you")
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val mark = if (label.showsYouAreMuted) labelGap + labelIcon else 0.dp
    val room = with(density) { (windowWidth.dp - labelInset * 2 - mark).roundToPx() }
    val titleWidth = measurer.measure(title ?: "", style).size.width
    val youWidth = measurer.measure(you, style).size.width + with(density) { labelIconGap.roundToPx() }
    val saysYou = label.saysYou && titleWidth + youWidth <= room
    Row(
        modifier.fillMaxWidth().height(height.dp).background(LocalConclaveExtendedColors.current.stage)
            .padding(horizontal = labelInset),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(labelGap),
    ) {
        Text((if (titleWidth <= room) title else shortTitle) ?: "", Modifier.weight(1f), style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (label.showsYouAreMuted) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(labelIconGap)) {
                Icon(ConclaveIcons.MicOffFill1, contentDescription = null, modifier = Modifier.size(labelIcon), tint = ink)
                if (saysYou) Text(you, style = style, maxLines = 1)
            }
        }
    }
}

private val labelInset = 10.dp
private val labelGap = 6.dp
private val labelIcon = 14.dp
private val labelIconGap = 3.dp

@Composable
private fun pipLabelTitle(label: PipLabelModel, kind: PipTitleKind): String? = when (label.status) {
    PipStatus.reconnecting -> conclaveString("sys_pip_reconnecting")
    PipStatus.onHold -> conclaveString("sys_pip_on_hold")
    PipStatus.audioPaused -> conclaveString("sys_pip_audio_paused")
    PipStatus.none -> when (kind) {
        PipTitleKind.none -> null
        PipTitleKind.person -> label.name
        PipTitleKind.presenter -> conclaveString("ds_is_presenting", label.name)
        PipTitleKind.pageSharer -> conclaveString("br_shared_by", label.name)
        PipTitleKind.yourPage -> conclaveString("br_you_sharing")
        PipTitleKind.alone -> conclaveString("stg_just_you")
        PipTitleKind.asking -> conclaveString("stg_banner_knock_one", label.name)
        PipTitleKind.askingMany -> conclavePlural("ctl_waiting_count", label.count, label.count)
        PipTitleKind.waiting -> conclaveString("stg_pip_waiting", label.count)
    }
}

private class FirstPictureSink(private val onPicture: () -> Unit) : VideoSink {
    private val isWaiting = AtomicBoolean(true)
    private val report = Runnable { onPicture() }

    override fun onFrame(frame: VideoFrame) {
        if (isWaiting.compareAndSet(true, false)) videoHostMain.post(report)
    }

    fun cancel() {
        isWaiting.set(false)
        videoHostMain.removeCallbacks(report)
    }
}

@Composable
internal fun PipNextPicture(stage: StagePresenter) {
    val next = stage.pip.next
    if (next.isEmpty || next.isPage) return
    val videoKey = stage.pip.nextVideoKey
    DisposableEffect(next, videoKey) {
        val sink = FirstPictureSink { stage.pip.pictureReady(slotId = next.slotId, videoKey = videoKey) }
        val attachment = VideoSinkAttachment.attach(stageLiveTrack(next.userId, next.isLocal, next.isShare, videoKey), sink)
        onDispose {
            attachment.detach()
            sink.cancel()
        }
    }
}

@Composable
internal fun PipFixtureReadouts(modifier: Modifier = Modifier) {
    val params = PipController.paramsReadout
    val suppressions = PipController.suppressionReadout
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(params, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.testTag("sys.pip"))
        Text(suppressions, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.testTag("sys.pipSuppressions"))
    }
}
