package conclave.module

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
internal fun EntryStatusBlock(premeeting: PremeetingPresenter, status: LobbyStatusSnapshot, modifier: Modifier = Modifier) {
    val haptics = rememberConclaveHaptics()
    val context = LocalContext.current
    val card = status.card
    val failed = status.mode == LobbyMode.failed
    val retryFocus = remember { FocusRequester() }
    LaunchedEffect(status.routeId, failed) {
        if (failed) runCatching { retryFocus.requestFocus() }
    }
    val titles = remember(context, status.intent) {
        EntryCardButton.possible(status.intent).toList().map { conclaveStringOf(context, LobbyCardCopy.buttonName(it)) }
    }
    val agreement = LegalLinks.agreement(lobbyIntent = status.intent)
    val button: @Composable (Modifier) -> Unit = { slot ->
        ConclaveBrandButton(
            title = conclaveString(LobbyCardCopy.buttonName(card.button)),
            isMain = card.button != EntryCardButton.cancel,
            identifier = LobbyCardCopy.buttonIdentifier(card.button),
            modifier = slot.focusRequester(retryFocus),
            enabled = card.isButtonEnabled,
            pending = card.button.isPending,
            reservedTitles = titles,
            onClick = {
                if (card.button != EntryCardButton.cancel) haptics.gesture(FeedbackKind.primaryActionPressed)
                premeeting.pressCardButton()
            },
        )
    }
    if (entryStatusSideBySide()) {
        Row(modifier, horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            if (agreement != null) LegalAgreementLine(agreement, Modifier.weight(1f))
            button(Modifier.weight(1f))
        }
    } else {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            button(Modifier)
            if (agreement != null) LegalAgreementLine(agreement)
        }
    }
}

@Composable
internal fun EntryStatusAnnouncer(premeeting: PremeetingPresenter, status: LobbyStatusSnapshot) {
    val context = LocalContext.current
    var previous by remember(status.routeId) { mutableStateOf(status) }
    var announcement by remember(status.routeId) { mutableStateOf("") }
    LaunchedEffect(status) {
        val spoken = LobbyCardCopy.announcement(context, from = previous, to = status, room = premeeting.lobbyLink?.roomLabel ?: "")
        previous = status
        if (spoken.isNotEmpty()) announcement = spoken
    }
    if (announcement.isNotEmpty()) {
        val text = announcement
        Box(Modifier.size(1.dp).testTag("lobby.announcement").semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = text
        })
    }
}

@Composable
internal fun LobbyBusyBackHandler(premeeting: PremeetingPresenter, routeId: Int, onBack: () -> Unit) {
    val status = premeeting.lobbyStatus
    BackHandler(enabled = status != null && status.routeId == routeId && status.card.isBusy) { onBack() }
}

@Composable
internal fun StopAskingDialog(premeeting: PremeetingPresenter) {
    AlertDialog(
        onDismissRequest = { premeeting.keepWaiting() },
        title = { Text(conclaveString("pm_stop_asking_title")) },
        text = { Text(conclaveString("pm_stop_asking_body")) },
        confirmButton = {
            TextButton(onClick = { premeeting.stopAsking() }, modifier = Modifier.testTag("lobby.stopAsking.confirm")) {
                Text(conclaveString("pm_stop_asking_confirm"))
            }
        },
        dismissButton = {
            TextButton(onClick = { premeeting.keepWaiting() }, modifier = Modifier.testTag("lobby.stopAsking.keep")) {
                Text(conclaveString("pm_keep_waiting"))
            }
        },
        modifier = Modifier.testTag("lobby.stopAsking"),
    )
}

@Composable
internal fun entryStatusSideBySide(): Boolean {
    val configuration = LocalConfiguration.current
    return configuration.screenHeightDp < 480 && configuration.screenWidthDp >= 600
}

internal object LobbyCardCopy {

    fun titleName(title: EntryCardTitle): String = when (title) {
        EntryCardTitle.readyToJoin -> "pm_ready_to_join"
        EntryCardTitle.newMeeting -> "pm_new_meeting"
        EntryCardTitle.joinAsSpeaker -> "pm_join_as_speaker"
        EntryCardTitle.stillJoining -> "pm_card_still_joining"
        EntryCardTitle.stillStarting -> "pm_card_still_starting"
        EntryCardTitle.couldNotJoin -> "pm_couldnt_join"
        EntryCardTitle.couldNotStart -> "pm_couldnt_start"
        EntryCardTitle.askingToJoin -> "pm_asking_to_join"
        EntryCardTitle.nobodyHere -> "pm_card_nobody_here"
        EntryCardTitle.notLetIn -> "pm_card_not_let_in"
        EntryCardTitle.offline -> "ds_offline_title"
        EntryCardTitle.reconnecting -> "pm_reconnecting"
        EntryCardTitle.updateNeeded -> "pm_card_update_needed"
        EntryCardTitle.signInToJoin -> "pm_card_sign_in"
        EntryCardTitle.notFound -> "pm_card_not_found"
        EntryCardTitle.inviteCode -> "pm_card_invite_code"
    }

    fun detailName(detail: EntryCardDetail): String = when (detail) {
        EntryCardDetail.roomAndPeople, EntryCardDetail.roomCode, EntryCardDetail.serverText -> ""
        EntryCardDetail.hostCanLetIn -> "pm_card_host_can_let_in"
        EntryCardDetail.hostDeclined -> "pm_card_host_declined"
        EntryCardDetail.nameMissing -> "pm_card_name_missing"
        EntryCardDetail.takingLonger -> "pm_card_taking_longer"
        EntryCardDetail.checkConnection -> "pm_card_check_connection"
        EntryCardDetail.someoneCanLetIn -> "pm_card_someone_can_let_in"
        EntryCardDetail.askWhenSomeoneArrives -> "pm_card_ask_when_someone_arrives"
        EntryCardDetail.declined -> "pm_card_declined"
        EntryCardDetail.askAgainLater -> "pm_card_ask_again_later"
        EntryCardDetail.connectToJoin -> "pm_card_connect_to_join"
        EntryCardDetail.keepsPlace -> "pm_card_keeps_place"
        EntryCardDetail.versionTooOld -> "pm_card_version_too_old"
        EntryCardDetail.noGuests -> "pm_card_no_guests"
        EntryCardDetail.checkCode -> "pm_card_check_code"
        EntryCardDetail.codeNeeded -> "pm_card_code_needed"
        EntryCardDetail.codeWrong -> "pm_card_code_wrong"
        EntryCardDetail.mediaFailed -> "pm_card_media_failed"
        EntryCardDetail.serverBusy -> "pm_card_server_busy"
        EntryCardDetail.meetingEnded -> "pm_card_meeting_ended"
        EntryCardDetail.appPaused -> "pm_card_app_paused"
    }

    fun buttonName(button: EntryCardButton): String = when (button) {
        EntryCardButton.join -> "pm_join"
        EntryCardButton.start -> "pm_start_meeting"
        EntryCardButton.joinAsSpeaker -> "pm_join_as_speaker"
        EntryCardButton.joining -> "pm_joining"
        EntryCardButton.starting -> "pm_starting"
        EntryCardButton.cancel -> "ds_cancel"
        EntryCardButton.tryAgain -> "ds_try_again"
        EntryCardButton.askAgain -> "pm_card_ask_again"
        EntryCardButton.signIn -> "pm_sign_in"
        EntryCardButton.update -> "pm_update_title"
        EntryCardButton.openSettings -> "ds_open_settings"
    }

    fun buttonIdentifier(button: EntryCardButton): String = when (button) {
        EntryCardButton.cancel -> "lobby.cancel"
        EntryCardButton.tryAgain, EntryCardButton.askAgain -> "lobby.retry"
        else -> "lobby.primary"
    }

    fun detail(context: Context, card: EntryCard, place: String): String = when (card.detail) {
        EntryCardDetail.roomAndPeople -> place
        EntryCardDetail.roomCode, EntryCardDetail.serverText -> card.detailText
        EntryCardDetail.hostCanLetIn, EntryCardDetail.hostDeclined ->
            conclaveStringOf(context, detailName(card.detail), card.detailText)
        else -> conclaveStringOf(context, detailName(card.detail))
    }

    fun fixedDetails(context: Context): List<String> =
        EntryCardDetail.allCases.toList().filter { it.hasFixedWords }.map { conclaveStringOf(context, detailName(it)) }

    fun titles(context: Context): List<String> =
        EntryCardTitle.allCases.toList().map { conclaveStringOf(context, titleName(it)) }

    fun place(context: Context, room: String, presence: LobbyPresenceSnapshot?): String {
        val people = when (presence?.kind) {
            PresenceKind.checking -> conclaveStringOf(context, "pm_presence_checking")
            PresenceKind.empty -> conclaveStringOf(context, "pm_presence_none")
            PresenceKind.count -> conclavePluralOf(context, "pm_presence_count", presence?.count ?: 0, presence?.count ?: 0)
            else -> ""
        }
        return listOf(room, people).filter { it.isNotEmpty() }.joinToString(" · ")
    }

    fun announcement(context: Context, from: LobbyStatusSnapshot, to: LobbyStatusSnapshot, room: String): String =
        when (EntryCardPolicy.announcement(from = from, to = to)) {
            EntryCardAnnouncement.none -> ""
            EntryCardAnnouncement.joining -> conclaveStringOf(context, "pm_announce_joining", room)
            EntryCardAnnouncement.letIn -> conclaveStringOf(context, "pm_admitted")
            EntryCardAnnouncement.words ->
                conclaveStringOf(context, titleName(to.card.title)) + ". " + detail(context, to.card, place = room)
        }
}
