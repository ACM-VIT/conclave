# Native builds and releases

`apps/conclave-skip` is one Swift package: iOS compiles it and Skip Lite transpiles it to Kotlin for Android. CI builds none of it; `pnpm native:gates` runs `swift build`, `swift test` and the Android Kotlin compile in order.

## Swift package

From `apps/conclave-skip` (default Swift 6.4 build engine; Skip Lite only, do not re-add `skip-fuse`):

```sh
swift build
swift test -q
```

## Android

Requires JDK 21, as the README and CONTRIBUTING say (AGP 9.3 needs 17 or newer), and Android SDK Platform 37.1 (`platforms;android-37.1`, which Skip compiles against). Pin `JAVA_HOME` before `pnpm native:gates` or any Gradle command, so Gradle does not pick up the machine's default JDK. On a fresh clone, run `swift build` first so Gradle's prebuild can pick up the pinned `skip` CLI from `.build/artifacts`; if the prebuild fails, rerun `swift build` to see the error.

```sh
cd apps/conclave-skip/Android
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
./gradlew :Conclave:compileDebugKotlin --console=plain
ALLOW_DEBUG_RELEASE_SIGNING=true ./gradlew :app:assembleRelease --console=plain
```

- Output APK: `apps/conclave-skip/.build/Android/app/outputs/apk/release/app-release.apk`.
- `ALLOW_DEBUG_RELEASE_SIGNING=true` signs with the debug key when `Android/app/keystore.properties` is absent. Use it only for local throwaway builds.
- Both `Android/fastlane` and Xcode's "Run skip gradle" phase invoke the checked-in Gradle wrapper and use Homebrew JDK 21 when `JAVA_HOME` is unset and it is installed, so a separate Gradle install is not required.
- Run one Gradle invocation per checkout at a time, counting `pnpm native:gates` and Xcode builds that run the "Run skip gradle" phase: concurrent runs share the Skip prebuild and `.build` outputs and fail spuriously.
- Robolectric tests in `Tests/ConclaveTests/Skip` run only through `:Conclave:testDebugUnitTest` with an init script adding that folder, or `CONCLAVE_RUN_SKIP_GRADLE_TESTS=1` for `XCSkipTests`.

## iOS

`SKIP_ACTION=none` prevents Xcode's "Run skip gradle" build phase from launching Gradle during iOS-only builds. From `apps/conclave-skip`:

```sh
xcodebuild -project Darwin/Conclave.xcodeproj -scheme "Conclave App" -configuration Debug -destination 'platform=iOS Simulator,name=iPhone 17' -skipPackagePluginValidation -skipMacroValidation CODE_SIGNING_ALLOWED=NO build SKIP_ZERO=1 SKIP_ACTION=none
xcodebuild -project Darwin/Conclave.xcodeproj -scheme "Conclave App" -configuration Release -destination generic/platform=iOS -skipPackagePluginValidation -skipMacroValidation CODE_SIGNING_ALLOWED=NO build SKIP_ZERO=1 SKIP_ACTION=none
```

## Releases

Use `apps/conclave-skip/Darwin/fastlane` and `apps/conclave-skip/Android/fastlane`. Release builds must point to the production Conclave host in `apps/conclave-skip/Skip.env`, never emulator loopback URLs.

## Smoke test

Debug simulator builds join `http://127.0.0.1:3000/api/sfu/join` unless the launch sets `SFU_JOIN_URL` (`resolveDebugJoinURL` in `SfuJoinService.swift`), so start the local stack first, or point the simulator at production on purpose:

```bash
xcrun simctl terminate <SIMULATOR_UDID> com.acmvit.conclave
SIMCTL_CHILD_SFU_JOIN_URL="https://conclave.acmvit.in/api/sfu/join" xcrun simctl launch <SIMULATOR_UDID> com.acmvit.conclave
```

Debug builds on a device and all Release builds join production.

For meeting changes, with a simulator or device open, verify:

- Solo join renders one participant with no duplicate self tile.
- A second participant joins with the expected display name.
- Mic and camera toggles recover cleanly after permission denial or audio route changes.
- Leaving and rejoining tears down and recreates producers, consumers, transports, and room UI state.
