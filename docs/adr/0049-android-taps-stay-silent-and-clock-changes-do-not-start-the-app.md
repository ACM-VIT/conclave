# 0049. Android taps stay silent, and clock changes do not start the app

- Status: Accepted
- Date: 2026-12-23

## Context

Since Compose 1.12 every clickable plays the system click sound when the phone's touch sounds are on. SkipUI 1.69 brings in Compose 1.13, so every tap in the app started to click, also during a call, where an open microphone can pick it up.

SkipUI 1.69 also declares `skip.ui.NotificationTimeChangeReceiver`. It starts the app on every time zone or clock change to set `UNUserNotificationCenter` calendar notifications again. The Android app schedules none.

SkipUI 1.69.5 adds `skip.ui.NotificationAlarmReceiver`, which starts the app after a phone restart or an app update to set exact notification alarms again. The Android app sets none.

## Decision

The app theme sets `android:soundEffectsEnabled` to `false`, and the app manifest removes both receivers.

## Consequences

- Taps are silent in every window made from the app theme, including sheets and dialogs. Sounds the app plays itself are not affected.
- If Android code starts to schedule calendar notifications through `UNUserNotificationCenter`, the time change receiver must come back. If it starts to use exact alarms, the alarm receiver must.

## Alternatives considered

- **`SoundEffectOnInteraction(enabled = false)` around the root view:** each sheet and dialog window provides its own sound effect, so taps there would still click.
- **Holding SkipUI at 1.66:** keeps silent taps, but gives up its crash fixes for lists and sheets.

## Code

- `apps/conclave-skip/Android/app/src/main/res/values/themes.xml`: `Base.Theme.Conclave`
- `apps/conclave-skip/Android/app/src/main/AndroidManifest.xml`: `skip.ui.NotificationAlarmReceiver`, `skip.ui.NotificationTimeChangeReceiver`
