package conclave.module

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext

internal fun hostPolicyTitleOf(context: Context, raw: String): String = when (raw) {
    HostPolicyID.lockMeeting.rawValue -> conclaveStringOf(context, "hst_lock")
    HostPolicyID.blockGuests.rawValue -> conclaveStringOf(context, "hst_block_guests")
    HostPolicyID.allowUnmute.rawValue -> conclaveStringOf(context, "hst_allow_unmute")
    HostPolicyID.allowVideo.rawValue -> conclaveStringOf(context, "hst_allow_video")
    HostPolicyID.allowScreenShare.rawValue -> conclaveStringOf(context, "hst_allow_screen_share")
    HostPolicyID.allowChat.rawValue -> conclaveStringOf(context, "hst_allow_chat")
    HostPolicyID.directMessages.rawValue -> conclaveStringOf(context, "hst_allow_private_messages")
    HostPolicyID.photos.rawValue -> conclaveStringOf(context, "hst_allow_images")
    HostPolicyID.readAloud.rawValue -> conclaveStringOf(context, "hst_allow_voice_messages")
    HostPolicyID.reactions.rawValue -> conclaveStringOf(context, "hst_allow_reactions")
    HostPolicyID.webinarMode.rawValue -> conclaveStringOf(context, "hst_webinar_mode")
    HostPolicyID.webinarPublic.rawValue -> conclaveStringOf(context, "hst_public")
    HostPolicyID.webinarLocked.rawValue -> conclaveStringOf(context, "hst_stop_attendees")
    HostPolicyID.webinarQa.rawValue -> conclaveStringOf(context, "hst_attendee_qa")
    else -> conclaveStringOf(context, "ppl_host_controls")
}

internal fun hostPolicyRowOf(context: Context, policy: HostPolicyID): String = when (policy) {
    HostPolicyID.allowUnmute -> conclaveStringOf(context, "hst_can_unmute")
    HostPolicyID.allowVideo -> conclaveStringOf(context, "hst_can_video")
    HostPolicyID.allowScreenShare -> conclaveStringOf(context, "hst_can_share_screen")
    HostPolicyID.allowChat -> conclaveStringOf(context, "hst_can_chat")
    HostPolicyID.directMessages -> conclaveStringOf(context, "hst_can_message_privately")
    HostPolicyID.photos -> conclaveStringOf(context, "hst_can_send_images")
    HostPolicyID.readAloud -> conclaveStringOf(context, "hst_can_read_aloud")
    HostPolicyID.reactions -> conclaveStringOf(context, "hst_can_react")
    else -> hostPolicyTitleOf(context, policy.rawValue)
}

internal fun hostPolicyIcon(policy: HostPolicyID, on: Boolean): ImageVector = when (policy) {
    HostPolicyID.lockMeeting, HostPolicyID.webinarLocked -> if (on) ConclaveIcons.LockFill1 else ConclaveIcons.LockOpenFill1
    HostPolicyID.blockGuests -> ConclaveIcons.PersonRemoveFill1
    HostPolicyID.allowUnmute -> ConclaveIcons.MicFill1
    HostPolicyID.allowVideo -> ConclaveIcons.VideocamFill1
    HostPolicyID.allowScreenShare -> ConclaveIcons.PresentToAllFill1
    HostPolicyID.allowChat -> ConclaveIcons.ChatBubbleFill1
    HostPolicyID.directMessages -> ConclaveIcons.AccountCircleFill1
    HostPolicyID.photos -> ConclaveIcons.ImageFill1
    HostPolicyID.readAloud -> ConclaveIcons.VolumeUpFill1
    HostPolicyID.reactions -> ConclaveIcons.AddReactionFill1
    HostPolicyID.webinarMode -> ConclaveIcons.PodcastsFill0
    HostPolicyID.webinarPublic -> ConclaveIcons.PublicFill1
    HostPolicyID.webinarQa -> ConclaveIcons.QuizFill1
}

internal fun hostReasonOf(context: Context, raw: String): String? = when (raw) {
    PeopleActionReason.reconnecting, PeopleActionReason.notJoined -> conclaveStringOf(context, "ds_unavailable_reconnecting")
    PeopleActionReason.offline -> conclaveStringOf(context, "ds_unavailable_offline")
    else -> null
}

internal fun hostBulkTitleOf(context: Context, row: HostBulkRow): String = when (row.bulk) {
    HostBulkID.muteAll -> conclaveStringOf(context, if (row.isPending) "hst_muting_all" else "hst_mute_all")
    HostBulkID.camerasOff -> conclaveStringOf(context, if (row.isPending) "hst_cameras_off_pending" else "hst_cameras_off")
    HostBulkID.stopAllShares -> conclaveStringOf(context, if (row.isPending) "hst_stopping_shares" else "hst_stop_shares")
    HostBulkID.lowerAllHands -> conclaveStringOf(context, if (row.isPending) "hst_lowering_hands" else "hst_lower_hands")
}

internal fun hostBulkIcon(bulk: HostBulkID): ImageVector = when (bulk) {
    HostBulkID.muteAll -> ConclaveIcons.MicOffFill1
    HostBulkID.camerasOff -> ConclaveIcons.VideocamOffFill1
    HostBulkID.stopAllShares -> ConclaveIcons.CancelPresentationFill1
    HostBulkID.lowerAllHands -> ConclaveIcons.DoNotTouchFill1
}

@Composable
internal fun HostPolicySwitchRow(people: PeoplePresenter, policy: HostPolicyID) {
    val context = LocalContext.current
    val row = people.host.snapshot.policy(policy) ?: return
    GroupedSwitchRow(
        title = hostPolicyRowOf(context, policy),
        checked = row.shownOn,
        identifier = "host.policy.${policy.rawValue}",
        icon = hostPolicyIcon(policy, row.shownOn),
        enabled = row.isEnabled || row.isPending,
        pending = row.isPending,
        pendingState = conclaveString("hst_updating"),
        spokenTitle = hostPolicyTitleOf(context, policy.rawValue),
    ) { people.host.setPolicy(policy, on = it) }
}

@Composable
internal fun HostBulkRowItem(people: PeoplePresenter, row: HostBulkRow) {
    GroupedActionRow(hostBulkTitleOf(LocalContext.current, row), "host.bulk.${row.bulk.rawValue}", icon = hostBulkIcon(row.bulk),
        enabled = row.isEnabled || row.isPending, pending = row.isPending, onClick = { people.host.requestBulk(row.bulk) })
}

@Composable
internal fun HostConfirmationHost(people: PeoplePresenter) {
    val confirmation = people.confirmation ?: return
    if (confirmation.source != PeopleActionSource.hostControls) return
    PeopleConfirmationDialog(people, confirmation)
}
