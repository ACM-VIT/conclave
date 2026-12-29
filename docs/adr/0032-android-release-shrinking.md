# 0032. Shrink Android releases while preserving crash frame names

- Status: Accepted
- Date: 2026-12-23

## Context

The Android app hashes each compiled Conclave and Skip class name together with its source filename before R8 runs. The crash reporter redacts frames that miss this list on the device. Retracing on a server cannot recover a redacted frame.

With renaming enabled, R8 replaced source filenames with mapping IDs even when we kept the source attribute. The DEX in that release matched zero of 14,341 hashes. In R8 9.2.14, [source file rewriting](https://r8.googlesource.com/r8/+/refs/tags/9.2.14/src/main/java/com/android/tools/r8/naming/SourceFileRewriter.java#23) and [line number optimization](https://r8.googlesource.com/r8/+/refs/tags/9.2.14/src/main/java/com/android/tools/r8/R8Command.java#1454) depend on both optimization and renaming.

## Decision

Shrink code and resources in Android release builds with the existing Skip, WebRTC and native bridge rules, keep SourceFile and LineNumberTable, and disable both optimization and obfuscation. Require Gradle to check the packaged crash frame hashes before either release command can succeed. The check fails when a listed class is not in the DEX, when a Conclave or Skip class in the DEX is not listed, and when a method has lost the line numbers it was compiled with.

## Consequences

- Matched local universal release APKs went from 140,965,325 to 84,142,968 bytes. Both matched all 14,341 hashes. Play download sizes depend on device splits and compression.
- Direct Gradle builds and Fastlane use the same checks. Each release command reads its own variant outputs and runs `dexdump` from the configured Android SDK build tools. Debug builds skip this work.
- R8 writes no positions for a method that cannot throw, even with LineNumberTable kept. The line check therefore covers only methods with an `invoke` instruction in the output of `dexdump -d`. The argument count `outs` is not enough, because a call to a static function without arguments leaves it at zero. The build compares them with the line tables in the class files through a second list of hashes, which is not packaged.
- R8 names the source of the classes it creates `$$SyntheticClass`. Their names are not in our class files, so the reporter redacts them and the check for unlisted classes skips them.
- Kotlin inline and synthetic code can still have different position tables. Check actual crash locations again when changing R8, Kotlin, Skip or the keep rules.
- The nine Compose group mapping warnings also occur when parsing the input classes before shrinking. They can omit locations in Compose hierarchy traces. The crash reporter checks Java stack frames separately.

## Verification

In a disposable checkout without Android upload signing files, run both release tasks from `apps/conclave-skip/Android`.

```sh
test ! -e app/keystore.properties && test ! -L app/keystore.properties &&
  ALLOW_DEBUG_RELEASE_SIGNING=true ./gradlew :app:assembleRelease :app:bundleRelease
```

Expect a full match count for each APK and the signed bundle. Gradle reads the APK's DEX files and `assets/crash-code-frames.bin` together. For a bundle it compares `base/dex/` against `base/assets/crash-code-frames.bin`. A missing or incomplete manifest, an unmatched hash, an unlisted class or a lost line table fails the build. These artifacts use production routing. Keep them off test devices.

To test rejection in that disposable checkout, make one of these changes at a time. Repeat the two tasks with `--continue` so Gradle reports both failures. Undo the change and confirm both succeed again.

- Remove `-dontobfuscate` from `app/proguard-rules.pro`. Hashes no longer match.
- Copy a finished APK or bundle with `debug_info_off` set to zero in the code items of its DEX files, and point `archives` of the check at the copy. The methods have lost their line numbers. Removing `LineNumberTable` from `-keepattributes` does not show this: R8 9.3.28 keeps line tables while `-dontobfuscate` and `-dontoptimize` are set.
- Change `ScopedArtifacts.Scope.ALL` to `ScopedArtifacts.Scope.PROJECT` in `app/build.gradle.kts`. The manifest then lists only the app module, and the classes of the other modules are unlisted.

For a device comparison, make two isolated, debug-signed release probes with local auth, SFU, analytics, crash receiver and media fixtures. Override release URL selectors and fallbacks in both probes. Changing the bundled URL alone leaves release routing on production. Confirm the packaged URLs before installing, monitor outbound hosts and stop on any production contact. Disable shrinking in the control. Keep the probes and forced crash out of distribution builds.

Trigger the same exception in MainActivity.handleIncomingDeepLink and compare the receiver's class, method, Main.kt filename and throw line with the probe source. Compare screens and behavior on API 36 and smoke test API 28. Include calls, sharing, background service, picture in picture, notifications, chat, apps, games, settings, credentials and a local transcript socket. Verify on physical hardware before store release.

## Alternatives considered

- Keeping source attributes alone still lost every frame in the renaming build.
- Accepting frames by package name alone would weaken the crash reporter's privacy check.
- Leaving shrinking off keeps unused code and resources in the release.

## Code

- [Release build, CrashCodeManifestTask and VerifyCrashCodeFramesTask](../../apps/conclave-skip/Android/app/build.gradle.kts)
- [Rules for R8](../../apps/conclave-skip/Android/app/proguard-rules.pro)
