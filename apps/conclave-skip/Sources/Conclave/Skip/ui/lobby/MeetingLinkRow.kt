package conclave.module

import android.os.Build
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

internal fun lobbyShowsCopySnackbar(sdk: Int = Build.VERSION.SDK_INT): Boolean = sdk in 28..32

@Composable
internal fun MeetingLinkRow(premeeting: PremeetingPresenter, snackbarHostState: SnackbarHostState) {
    val link = premeeting.lobbyLink
    val scheme = MaterialTheme.colorScheme
    val haptics = rememberConclaveHaptics()
    val scope = rememberCoroutineScope()
    val copiedMessage = conclaveString("pm_link_copied")
    val clipLabel = conclaveString("pm_clip_label")
    if (link == null || !link.canShare || link.meetingLink.isEmpty()) {
        return
    }
    val url = link.meetingLink
    ConclaveCardDivider()
    LobbyDetailRow(
        title = conclaveString("pm_link"),
        value = MeetingLinkBuilder.displayText(url),
        maxLines = 1,
        endPadding = 4.dp,
        modifier = Modifier.testTag("lobby.link"),
    ) {
        IconButton(
            onClick = {
                ClipboardHelper.copyToClipboard(text = url, label = clipLabel)
                haptics.gesture(FeedbackKind.linkCopied)
                if (lobbyShowsCopySnackbar()) {
                    scope.launch { snackbarHostState.showSnackbar(copiedMessage) }
                }
            },
            modifier = Modifier.testTag("lobby.link.copy"),
        ) {
            Icon(ConclaveIcons.ContentCopyFill0, contentDescription = conclaveString("pm_copy_link"),
                tint = scheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun rememberLobbyShare(premeeting: PremeetingPresenter): (() -> Unit)? {
    val link = premeeting.lobbyLink ?: return null
    if (!link.canShare || link.meetingLink.isEmpty()) return null
    val subject = conclaveString("ds_share_subject")
    val text = conclaveString("ds_share_text", link.meetingLink)
    val url = link.meetingLink
    val title = link.roomLabel
    return {
        NativeMeetingShare.shareMeetingLink(link = url, subject = subject, text = text, title = title)
        Unit
    }
}
