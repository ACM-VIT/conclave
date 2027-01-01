#if os(iOS) && !SKIP
import SwiftUI

struct MessageNotificationsRow: View {
    let notifications: SystemNotifications

    var body: some View {
        let snapshot = notifications.snapshot
        Toggle(SettingsCopy.rowTitle(.messageNotifications), isOn: isOn)
            .disabled(snapshot.isRequesting || snapshot.offersOpenSettings)
            .accessibilityIdentifier("settings.row.messageNotifications")
            .task { notifications.refreshStatus() }
        if snapshot.offersOpenSettings {
            Button(ConclaveStrings.text("Open Settings")) { notifications.openSystemSettings(channel: "") }
                .tint(HostingTheme.coralText)
                .accessibilityIdentifier("settings.row.messageNotifications.openSettings")
        }
    }

    private var isOn: Binding<Bool> {
        Binding(get: { notifications.snapshot.messageNotificationsOn },
                set: { notifications.setMessageNotifications($0) })
    }
}

struct MessageNotificationsFooter: View {
    let notifications: SystemNotifications

    var body: some View {
        if notifications.snapshot.offersOpenSettings {
            Text(ConclaveStrings.text("Notifications are off for Conclave."))
                .accessibilityIdentifier("settings.row.messageNotifications.footer")
        }
    }
}
#endif
