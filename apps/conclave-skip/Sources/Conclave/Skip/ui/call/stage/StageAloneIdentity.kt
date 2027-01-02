package conclave.module

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun StageAloneIdentity(alone: StageAloneSnapshot, viewport: StageViewport, modifier: Modifier = Modifier) {
    val identity = remember(alone.seed) { ConclaveAvatarIdentity.fromSeed(alone.seed) }
    val density = LocalDensity.current
    val titleLine = with(density) { StageAlonePolicy.titleLineHeight.sp.toDp().value.toDouble() }
    val statusLine = with(density) { StageAlonePolicy.statusLineHeight.sp.toDp().value.toDouble() }
    val compact = StageAlonePolicy.usesCompactLayout(viewport, titleLine = titleLine, statusLine = statusLine)
    val titleLines = StageAlonePolicy.titleLineLimit(viewport, titleLine = titleLine, statusLine = statusLine)
    Box(modifier.fillMaxSize()) {
        val placement = Modifier.align(Alignment.BottomStart)
            .padding(
                start = (viewport.insetLeading + StageAlonePolicy.edgeInset).dp,
                top = StageAlonePolicy.topPadding(viewport).dp,
                end = (viewport.insetTrailing + StageAlonePolicy.edgeInset).dp,
                bottom = StageAlonePolicy.bottomPadding(viewport).dp,
            )
            .testTag("stage.alone")
        if (compact) {
            Row(placement, horizontalArrangement = Arrangement.spacedBy(StageAlonePolicy.avatarSpacing.dp),
                verticalAlignment = Alignment.CenterVertically) {
                ConclaveAvatar(identity, StageAlonePolicy.compactAvatarDiameter.dp)
                StageAloneLabels(alone, titleLines, Modifier.weight(1f, fill = false))
                StageAloneActions(alone.inviteLink)
            }
        } else {
            Column(placement, verticalArrangement = Arrangement.spacedBy(StageAlonePolicy.avatarSpacing.dp)) {
                ConclaveAvatar(identity, StageAlonePolicy.avatarDiameter.dp)
                StageAloneLabels(alone, titleLines)
                StageAloneActions(alone.inviteLink)
            }
        }
    }
}

@Composable
internal fun stageAloneStatus(phase: StageAlonePhase): String =
    if (phase == StageAlonePhase.everyoneLeft) conclaveString("stg_alone_everyone_left") else conclaveString("stg_alone_nobody_yet")

@Composable
private fun StageAloneActions(link: String) {
    val controls = LocalCallControls.current ?: return
    val more = controls.more
    if (link.isEmpty()) return
    val context = LocalContext.current
    val haptics = rememberConclaveHaptics()
    val clipLabel = conclaveString("pm_clip_label")
    val largeText = PanelPresentationPolicy.androidIsAccessibilitySize(fontScale = LocalDensity.current.fontScale.toDouble())
    Row(horizontalArrangement = Arrangement.spacedBy(DesignTokens.space8.dp)) {
        if (!largeText) {
            ConclaveButton(conclaveString("ctl_copy_link"), ConclaveButtonRole.Tonal, "stage.alone.copyLink",
                enabled = more.item(MoreItemID.copyLink)?.isEnabled == true, maxLines = 1, onClick = {
                    meetingDetailsCopy(context, link, clipLabel)
                    val postsToast = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                    if (controls.copyLink(postsToast = postsToast) == ControlTapResult.dispatched) haptics.gesture(FeedbackKind.linkCopied)
                })
        }
        ConclaveButton(conclaveString("ctl_invite"), ConclaveButtonRole.Tonal, "stage.alone.invite",
            maxLines = 1, onClick = { NativeMeetingShare.shareMeetingLink(link = link, roomId = more.roomLabel) })
    }
}

@Composable
private fun StageAloneLabels(alone: StageAloneSnapshot, titleLines: Int, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    Column(modifier.semantics(mergeDescendants = true) { }, verticalArrangement = Arrangement.spacedBy(StageAlonePolicy.lineSpacing.dp)) {
        ConclaveText(alone.roomLabel, line = "stage.alone.title", style = MaterialTheme.typography.titleLarge,
            color = scheme.onSurface, maxLines = titleLines, overflow = TextOverflow.Ellipsis)
        ConclaveText(stageAloneStatus(alone.phase), line = "stage.alone.status", style = MaterialTheme.typography.bodyMedium,
            color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
