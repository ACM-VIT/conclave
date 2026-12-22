# 0032. Shrink Android releases while preserving crash frame names

- Status: Accepted
- Date: 2026-12-23

## Context

The Android app hashes each compiled Conclave and Skip class name together with its source filename before R8 runs. The crash reporter redacts frames that miss this list on the device. Retracing on a server cannot recover a redacted frame.

With renaming enabled, R8 replaced source filenames with mapping IDs even when we kept the source attribute. The DEX in that release matched zero of 14,341 hashes. In R8 9.2.14, [source file rewriting](https://r8.googlesource.com/r8/+/refs/tags/9.2.14/src/main/java/com/android/tools/r8/naming/SourceFileRewriter.java#23) and [line number optimization](https://r8.googlesource.com/r8/+/refs/tags/9.2.14/src/main/java/com/android/tools/r8/R8Command.java#1454) depend on both optimization and renaming.

## Decision

Enable code and resource shrinking for Android release builds. Apply the existing Skip, WebRTC and native bridge rules, keep SourceFile and LineNumberTable, and disable both optimization and obfuscation.

## Consequences

- Matched local universal release APKs went from 140,965,325 to 84,142,968 bytes. Both matched all 14,341 hashes. Play download sizes depend on device splits and compression.
- Kotlin inline and synthetic code can still have different position tables. Check actual crash locations again when changing R8, Kotlin, Skip or the keep rules.
- The nine Compose group mapping warnings also occur when parsing the input classes before shrinking. They can omit locations in Compose hierarchy traces. The crash reporter checks Java stack frames separately.

## Verification

In a disposable checkout without Android upload signing files, run the following from `apps/conclave-skip/Android` with the Android SDK build tools on PATH.

```sh
test ! -e app/keystore.properties && test ! -L app/keystore.properties &&
  ALLOW_DEBUG_RELEASE_SIGNING=true ./gradlew :app:assembleRelease &&
  python3 check-release-frames.py ../.build/Android/app/outputs/apk/release/app-release.apk
```

Every hash in the packaged manifest must match. This command builds a production-linked APK for static inspection only. Keep it off test devices.

For a device comparison, make two isolated, debug-signed release probes with local auth, SFU, analytics, crash receiver and media fixtures. Override release URL selectors and fallbacks in both probes. Changing the bundled URL alone leaves release routing on production. Confirm the packaged URLs before installing, monitor outbound hosts and stop on any production contact. Disable shrinking in the control. Keep the probes and forced crash out of distribution builds.

Trigger the same exception in MainActivity.handleIncomingDeepLink and compare the receiver's class, method, Main.kt filename and throw line with the probe source. Compare screens and behavior on API 36 and smoke test API 28. Include calls, sharing, background service, picture in picture, notifications, chat, apps, games, settings, credentials and a local transcript socket. Verify on physical hardware before store release.

## Alternatives considered

- Keeping source attributes alone still lost every frame in the renaming build.
- Accepting frames by package name alone would weaken the crash reporter's privacy check.
- Leaving shrinking off keeps unused code and resources in the release.

## Code

- [Release build and crash manifest](../../apps/conclave-skip/Android/app/build.gradle.kts)
- [Rules for R8](../../apps/conclave-skip/Android/app/proguard-rules.pro)
- [Packaged frame check](../../apps/conclave-skip/Android/check-release-frames.py)
