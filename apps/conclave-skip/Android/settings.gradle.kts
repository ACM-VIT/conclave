
pluginManagement {

    val pluginPath = File.createTempFile("skip-plugin-path", ".tmp")

    val packagePath = settings.rootDir.parentFile.absolutePath

    val pinnedSkipBinDir = settings.rootDir.parentFile
        .resolve(".build/artifacts/skip/skip/skip.artifactbundle/macos")
        .absolutePath
    val isXcodeDriven = !System.getenv("BUILT_PRODUCTS_DIR").isNullOrBlank()
    val inheritedPath = "${System.getenv("PATH")}:/opt/homebrew/bin"
    val skipPluginResult = providers.exec {
        isIgnoreExitValue = true
        commandLine(
            "/bin/sh",
            "-c",
            if (isXcodeDriven) {
                "skip plugin --prebuild --package-path '${packagePath}' --plugin-ref '${pluginPath.absolutePath}'"
            } else {
                "sdk=\$(xcrun --sdk iphoneos --show-sdk-path)" +
                    " && SKIP_DYNAMIC_LIBRARIES=1 xcrun swift build --triple arm64-apple-ios --sdk \"\$sdk\" --package-path '${packagePath}'" +
                    " && skip plugin --no-prebuild --package-path '${packagePath}' --plugin-ref '${pluginPath.absolutePath}'"
            }
        )
        environment("PATH", if (isXcodeDriven) inheritedPath else "${pinnedSkipBinDir}:${inheritedPath}")
    }
    val skipPluginOutput = skipPluginResult.standardOutput.asText.get()
    print(skipPluginOutput)
    val skipPluginError = skipPluginResult.standardError.asText.get()
    print(skipPluginError)
    skipPluginResult.result.get().assertNormalExitValue()

    val packageRoot = settings.rootDir.parentFile
    val skipstoneSettings = packageRoot
        .resolve(".build/plugins/outputs/conclave-skip/Conclave/destination/skipstone/settings.gradle.kts")

    fun writeIfChanged(settingsFile: File, settingsText: String) {
        if (settingsText != settingsFile.readText()) {
            settingsFile.setWritable(true)
            settingsFile.writeText(settingsText)
        }
    }

    if (skipstoneSettings.isFile) {
        val settingsText = skipstoneSettings.readText()
            .replace(Regex("""file\("[^"]*/\.build/index-build/plugins/outputs/[^"]*/([^"/]+)"\)""")) { match ->
                "file(\"${match.groupValues[1]}\")"
            }

        writeIfChanged(skipstoneSettings, settingsText)
    }

    val rootLocalProperties = settings.rootDir.resolve("local.properties")
    val skipstoneLocalProperties = settings.rootDir.parentFile
        .resolve(".build/plugins/outputs/conclave-skip/Conclave/destination/skipstone/local.properties")
    if (rootLocalProperties.isFile && skipstoneSettings.isFile) {
        val localPropertiesText = rootLocalProperties.readText()
        if (!skipstoneLocalProperties.isFile || skipstoneLocalProperties.readText() != localPropertiesText) {
            skipstoneLocalProperties.writeText(localPropertiesText)
        }
    }

    includeBuild(pluginPath.readText()) {
        name = "skip-plugins"
    }
}

dependencyResolutionManagement {
    repositories {
        mavenCentral()
        google()
    }
}

plugins {
    id("skip-plugin") apply true
}
