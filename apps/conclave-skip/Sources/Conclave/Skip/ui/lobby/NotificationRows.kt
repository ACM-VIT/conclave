package conclave.module

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag

@Composable
internal fun MessageNotificationsItem(identifier: String) {
    val notifications = SystemNotifications.shared
    val snapshot = notifications.snapshot
    LaunchedEffect(Unit) { notifications.refreshStatus() }
    val off = snapshot.offersOpenSettings
    val channelOff = !off && snapshot.permission == NotificationPermissionState.granted && !snapshot.messagesChannelEnabled
    val note = when {
        off -> conclaveString("sys_notif_off")
        channelOff -> conclaveString("sys_notif_messages_channel_off")
        else -> null
    }
    GroupedSwitchRow(
        conclaveString("set_message_notifications"),
        snapshot.messageNotificationsOn,
        identifier,
        note = note,
        icon = settingsRowIcon(SettingsRowID.messageNotifications),
        enabled = !snapshot.isRequesting && !off,
    ) { on -> notifications.setMessageNotifications(on) }
    if (off || channelOff) {
        GroupedActionRow(conclaveString("ds_open_settings"), "$identifier.openSettings", icon = ConclaveIcons.SettingsFill1, onClick = {
            notifications.openSystemSettings(channel = if (channelOff) LocalNotificationChannel.messages.rawValue else "")
        })
    }
}

@Composable
internal fun CallNotificationStatusItem(identifier: String) {
    val notifications = SystemNotifications.shared
    val snapshot = notifications.snapshot
    LaunchedEffect(Unit) { notifications.refreshStatus() }
    val title = conclaveString("sys_call_notif_title")
    val icon = settingsRowIcon(SettingsRowID.callNotification)
    if (snapshot.callNotificationOn) {
        GroupedValueRow(title, conclaveString("sys_call_notif_on"), identifier, icon)
        return
    }
    GroupedActionRow(title, identifier, value = conclaveString("sys_call_notif_off"), icon = icon, onClick = {
        val channel = if (snapshot.permission == NotificationPermissionState.granted) NotificationChannelMigrationPolicy.channelId else ""
        notifications.openSystemSettings(channel = channel)
    })
}

@Composable
internal fun NotificationFixtureReadouts() {
    val notifications = SystemNotifications.shared
    val snapshot = notifications.snapshot
    val context = LocalContext.current
    var fixturePosts by remember { mutableStateOf(0) }
    LaunchedEffect(Unit) { notifications.refreshStatus() }
    Text(
        text = snapshot.permission.rawValue + "/" + (if (snapshot.showsPrimingBanner) "1" else "0") + "/" +
            (notifications.postedCount + fixturePosts),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onBackground,
        modifier = Modifier.testTag("sys.notifications"),
    )
    OutlinedButton(onClick = {
        LocalNotifications.postForFixture(context, LocalNotificationPostPolicy.admissionRequest(
            roomId = FIXTURE_ROOM, roomLabel = FIXTURE_ROOM, callSession = 1, presenceSession = 1,
            timeMillis = System.currentTimeMillis().toDouble()))
        fixturePosts += 1
    }, modifier = Modifier.testTag("sys.notifications.postAdmission")) {
        Text(text = conclaveString("sys_channel_admission"))
    }
    OutlinedButton(onClick = {
        val now = System.currentTimeMillis()
        val message = LocalChatMessageInput.make(messageId = "fixture-$now", senderId = "avery", senderName = "Avery Lee",
            text = "@you the deck is ready", timeMillis = now.toDouble(), isMention = true)
        LocalNotifications.postForFixture(context, LocalNotificationPostPolicy.messageRequest(kind = LocalNotificationKind.mention,
            message = message, roomId = FIXTURE_ROOM, roomLabel = FIXTURE_ROOM, callSession = 1, presenceSession = 1,
            previousSenderId = ""))
        fixturePosts += 1
    }, modifier = Modifier.testTag("sys.notifications.postMessage")) {
        Text(text = conclaveString("sys_channel_messages"))
    }
    OutlinedButton(onClick = {
        LocalNotifications.removeDelivered(context, FIXTURE_ROOM, emptyList())
    }, modifier = Modifier.testTag("sys.notifications.clear")) {
        Text(text = conclaveString("sys_fixture_clear_notifications"))
    }
}

private const val FIXTURE_ROOM = "lily-zoro-iris"
