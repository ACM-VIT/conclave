# 0057. A Gradle run builds the Swift package once

- Status: Accepted
- Date: 2026-12-25

## Context

`apps/conclave-skip/Android/settings.gradle.kts` runs `skip plugin --prebuild` before Gradle configures. That command builds the Swift package for iOS into `.build`, and the build writes the Kotlin that Gradle compiles.

Until now the script then ran a second build, `swift build --scratch-path .build/index-build`, for macOS. It pointed the Skip library projects at the Kotlin in that folder. Both folders hold the same Kotlin, so every Gradle run compiled the Swift package twice. The second copy also took 1.4 to 1.9 GB in each worktree.

`skip plugin --prebuild` prints a Swift compile error but exits with success. So only the macOS build could stop Gradle on an error in Swift that never becomes Kotlin, such as `#if !SKIP` code. An error in iOS-only code stopped nothing, not even `pnpm native:gates`.

## Decision

The script runs the iOS `swift build` itself, with the same target, SDK, and `SKIP_DYNAMIC_LIBRARIES=1` setting as Skip 1.9.27. It then runs `skip plugin --no-prebuild` to write the Gradle plugin. A Swift error now fails the Gradle run. The script prints the output before it checks the exit code, because Gradle would otherwise hide the compiler message.

Every module comes from `.build/plugins/outputs`, as in Skip's own project template.

When Xcode starts Gradle, the script still calls `skip plugin --prebuild`. Skip starts no Swift build then, and Xcode compiles the Swift code itself.

The script turns project paths that still name `index-build` back into relative ones. Skip leaves the generated `settings.gradle.kts` as it finds it, so a worktree built before this change would otherwise keep compiling the old copy of the Skip libraries, which nothing updates any more.

## Consequences

- An error in iOS-only code now fails `pnpm native:gates` and any Gradle run outside Xcode.
- Gradle on its own no longer compiles macOS-only code. `pnpm native:gates` does, in its first step.
- An old `.build/index-build` folder is unused and can be deleted.

## Alternatives considered

- **Keep the macOS build and drop the iOS one:** it would share work with `swift build`, but nothing in `native:gates` would compile iOS-only code.
- **Keep `skip plugin --prebuild` as the only build:** a Swift error would be printed and ignored, and Gradle would go on.
- **Run no Swift build from Gradle:** Gradle on its own would then compile whatever Kotlin the last Swift build left behind.

## Code

- `apps/conclave-skip/Android/settings.gradle.kts`: `skipPluginResult`, `skipstoneSettings`
