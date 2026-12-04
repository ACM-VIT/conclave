# Conclave native (apps/conclave-skip)

One Swift package: iOS compiles it and Skip Lite transpiles it to Kotlin. Judge every change on iOS and Android.

Shipping UI: SwiftUI from `Sources/Conclave/Features/Home/PremeetingRoot+iOS.swift` and `Sources/Conclave/Features/Meeting/Stage/CallRoot+iOS.swift`; hand-written Compose from `Sources/Conclave/Skip/ui/AppRoot.kt`; both over shared presenters and `MeetingViewModel`. `ContentView`, `JoinView` and `MeetingView` (SkipUI) run only under the debug CONCLAVE_NATIVE_ROUTES override; do not extend them. Hand-written Kotlin is never transpiled: a new wire field also goes into `Sources/Conclave/Skip/SocketIOManager+Android.kt`.

## Gates

CI builds none of these. Run them one at a time (concurrent Gradle or Xcode builds fail spuriously) and read exit codes directly, never through tail or grep.

```sh
cd apps/conclave-skip && swift build && swift test
cd Android && ./gradlew :Conclave:compileDebugKotlin --console=plain
```

- Gradle needs `JAVA_HOME` on a JDK 17 or newer (Homebrew openjdk@17 works).
- Fresh clone: `swift build` before Gradle; if the Gradle prebuild fails, rerun `swift build` to see the error.
- Robolectric tests in `Tests/ConclaveTests/Skip` hold most Android media rules and nothing runs them automatically. Run them when you touch `Sources/Conclave/Skip`: `:Conclave:testDebugUnitTest` with an init script adding that folder, or CONCLAVE_RUN_SKIP_GRADLE_TESTS=1 for `XCSkipTests`.
- `pnpm check` at the repo root runs the native lint, generated tokens and icons, and the test-store guard.

## Judgment

- Behaviour and protocol follow `apps/web`; read the matching web code first and record any platform-forced difference.
- Only tiny leaf views read high-frequency state (speaker, levels, quality, reactions). No sorting, formatting or parsing in a body or composable: derive it in presenters and policies, and pass primitives, not the view model.
- Timeouts and overlays are pure policies over observable timestamps, like `ConnectionRecoveryWatchdogPolicy`; tasks only polish timing. A new recovery path stamps real progress and never relies only on in-flight flags.
- After every media await, re-check call generation, intent revision and producer identity before committing; the newest local intent wins and a mute is never dropped. Media clients fence their own late acks. Never add or remove a video sink inside a frame callback.
- A new ack event matches the SFU handler arity: `emitAckOnly` for `(callback)`, `EmptySocketPayload` for `(_data, callback)`. A 30 s timeout reported as a generic failure means the shape is wrong.
- `canImport` is true on the macOS transpile host; gate iOS-only third-party frameworks with `os(iOS) && !SKIP`.
- Android never disposes a mediasoup transport or Device outside `RetiredTransportReaper`.
- Android video: a surface cannot fade or zoom, so tiles that do stay TextureView (`StageVideoBackingPolicy`). GPU load, overlays and battery need a phone.
- `Android/app/src/main/kotlin/Main.kt` keeps `SideEffect { saveableStateHolder.removeState(...) }` inside the root `SaveableStateProvider`, or state restore crashes after PiP or activity recreation.
- Code has no comments; record a non-obvious why in an ADR under `docs/adr`.
- Design: flat surfaces, 1 px borders, one coral accent and functional state colours; iOS glass is the one exception. Text fits a compact phone at large Dynamic Type, and icon-only controls keep accessibility labels.
- During a game the local user is a strip tile, never a floating self view over game input.
- Android screen share starts capture only after the MediaProjection foreground service runs; audio route changes never drop microphone capture.

## Proof

- Runtime proof or it did not happen. Report exactly where: Android device, iOS simulator, iOS device or build only.
- Simulator: `agent-device` (snapshot, then click @ref), not coordinate taps. Debug simulator builds join the local stack; for production relaunch with SIMCTL_CHILD_SFU_JOIN_URL. Production throttles room creation, so reuse one room.
- Android: `adb install -r` the APK, then `adb shell pm compile -m speed` before measuring; dump UI to /sdcard and pull it (never /dev/tty).
