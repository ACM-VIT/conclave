import com.android.build.api.artifact.SingleArtifact
import java.io.DataInputStream
import java.io.DataOutputStream
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.Properties
import java.util.zip.ZipFile

val skipEnvValues: Map<String, String> = rootDir.parentFile
    .resolve("Skip.env")
    .takeIf { it.isFile }
    ?.readLines()
    ?.mapNotNull { rawLine ->
        val line = rawLine.trim()
        if (line.isEmpty() || line.startsWith("//")) {
            return@mapNotNull null
        }
        val separator = line.indexOf("=")
        if (separator <= 0) {
            return@mapNotNull null
        }
        val key = line.substring(0, separator).trim()
        val value = line.substring(separator + 1)
            .trim()
            .removeSurrounding("\"")
            .removeSurrounding("'")
        key to value
    }
    ?.toMap()
    ?: emptyMap()

fun configuredValue(vararg keys: String): String {
    var provider = providers.gradleProperty(keys.first())
        .orElse(providers.environmentVariable(keys.first()))
    for (key in keys.drop(1)) {
        provider = provider
            .orElse(providers.gradleProperty(key))
            .orElse(providers.environmentVariable(key))
    }
    val configured = provider.getOrElse("").trim()
    if (configured.isNotEmpty()) {
        return configured
    }
    for (key in keys) {
        val skipEnvValue = skipEnvValues[key]?.trim()
        if (!skipEnvValue.isNullOrEmpty()) {
            return skipEnvValue
        }
    }
    return ""
}

val googleSignInWebClientId = configuredValue(
    "GOOGLE_SIGN_IN_WEB_CLIENT_ID",
    "GOOGLE_WEB_CLIENT_ID",
    "GOOGLE_CLIENT_ID",
    "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID"
)

val conclaveAuthBaseUrl = configuredValue(
    "CONCLAVE_AUTH_BASE_URL",
    "AUTH_BASE_URL",
    "BETTER_AUTH_BASE_URL",
    "BETTER_AUTH_URL",
    "APP_BASE_URL",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SITE_URL"
)

val productionConclaveBaseUrl = "https://conclave.acmvit.in"
val productionSfuJoinUrl = "$productionConclaveBaseUrl/api/sfu/join"
val debugViewerProfile = configuredValue("CONCLAVE_DEBUG_VIEWER_PROFILE").lowercase() in setOf("yes", "true", "1")
val sfuJoinUrl = configuredValue("SFU_JOIN_URL").ifBlank { productionSfuJoinUrl }
val postHogProjectKey = configuredValue("POSTHOG_PROJECT_KEY")
val postHogHost = configuredValue("POSTHOG_HOST")
val crashReportsInDebug = configuredValue("CONCLAVE_CRASH_REPORTS_IN_DEBUG").lowercase() in setOf("yes", "true", "1")
val releaseArtifactRequested = gradle.startParameter.taskNames.any { taskName ->
    val lower = taskName.substringAfterLast(":").lowercase()
    lower in setOf("assemble", "bundle", "build") ||
        ("release" in lower && (
            "assemble" in lower ||
                "bundle" in lower ||
                "package" in lower ||
                "install" in lower ||
                "publish" in lower ||
                "upload" in lower
        ))
}
val allowDebugReleaseSigning = configuredValue("ALLOW_DEBUG_RELEASE_SIGNING")
    .equals("true", ignoreCase = true)

plugins {
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.android.application)
    id("skip-build-plugin")
}

skip {
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.fromTarget(libs.versions.jvm.get())
    }
}

tasks.configureEach {
    outputs.doNotCacheIf("app outputs carry configured URLs and keys") { true }
}

android {
    namespace = group as String

    compileSdk = libs.versions.android.sdk.compile.get().toInt()
    compileOptions {
        sourceCompatibility = JavaVersion.toVersion(libs.versions.jvm.get())
        targetCompatibility = JavaVersion.toVersion(libs.versions.jvm.get())
    }
    packaging {
        jniLibs {
            keepDebugSymbols.add("**/*.so")
            pickFirsts.add("**/*.so")
            useLegacyPackaging = true
        }
    }

    defaultConfig {
        minSdk = libs.versions.android.sdk.min.get().toInt()
        targetSdk = 36
        manifestPlaceholders["GOOGLE_SIGN_IN_WEB_CLIENT_ID"] = googleSignInWebClientId
        manifestPlaceholders["CONCLAVE_AUTH_BASE_URL"] = conclaveAuthBaseUrl
        manifestPlaceholders["SFU_JOIN_URL"] = sfuJoinUrl
        manifestPlaceholders["CONCLAVE_DEBUG_VIEWER_PROFILE"] = "false"
        manifestPlaceholders["USES_CLEARTEXT_TRAFFIC"] = "true"
        manifestPlaceholders["POSTHOG_PROJECT_KEY"] = postHogProjectKey
        manifestPlaceholders["POSTHOG_HOST"] = postHogHost
        manifestPlaceholders["CONCLAVE_CRASH_REPORTS_IN_DEBUG"] = "false"

    }

    buildFeatures {
        buildConfig = true
    }

    androidResources {
        generateLocaleConfig = true
    }

    lint {
        disable.add("Instantiatable")
        disable.add("MissingPermission")
    }

    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }

    signingConfigs {
        val keystorePropertiesFile = file("keystore.properties")
        create("release") {
            if (keystorePropertiesFile.isFile) {
                val keystoreProperties = Properties()
                keystoreProperties.load(keystorePropertiesFile.inputStream())
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            } else {
                if (releaseArtifactRequested && !allowDebugReleaseSigning) {
                    throw GradleException(
                        "Missing Android/app/keystore.properties for release signing. " +
                            "Set ALLOW_DEBUG_RELEASE_SIGNING=true only for local throwaway release artifacts."
                    )
                }
                keyAlias = signingConfigs.getByName("debug").keyAlias
                keyPassword = signingConfigs.getByName("debug").keyPassword
                storeFile = signingConfigs.getByName("debug").storeFile
                storePassword = signingConfigs.getByName("debug").storePassword
            }
        }
    }

    buildTypes {
        debug {
            isPseudoLocalesEnabled = true
            manifestPlaceholders["CONCLAVE_DEBUG_VIEWER_PROFILE"] = debugViewerProfile.toString()
            manifestPlaceholders["CONCLAVE_CRASH_REPORTS_IN_DEBUG"] = crashReportsInDebug.toString()
        }
        release {
            signingConfig = signingConfigs.findByName("release")

            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            isDebuggable = false
            manifestPlaceholders["CONCLAVE_DEBUG_VIEWER_PROFILE"] = "false"
            manifestPlaceholders["CONCLAVE_AUTH_BASE_URL"] = productionConclaveBaseUrl
            manifestPlaceholders["SFU_JOIN_URL"] = productionSfuJoinUrl
            manifestPlaceholders["USES_CLEARTEXT_TRAFFIC"] = "false"
        }
    }
}

/**
 * Writes `crash-code-frames.bin` into the APK's assets: for every class the app compiles under `conclave/` and
 * `skip/`, the first 8 bytes of SHA-256 of `class<TAB>source file` (the file its class file names), as sorted
 * big-endian longs. Crash reports keep one of our Java or Kotlin frames only when its pair's hash is listed, so a
 * parsed frame can never carry an arbitrary name. CrashCodeManifest.kt hashes the same way.
 */
abstract class CrashCodeManifestTask : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val classJars: ListProperty<RegularFile>

    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val classDirectories: ListProperty<Directory>

    @get:OutputDirectory
    abstract val outputDirectory: DirectoryProperty

    @get:OutputFile
    abstract val numberedMethods: RegularFileProperty

    @TaskAction
    fun write() {
        val hashes = sortedSetOf<Long>()
        val numbered = sortedSetOf<Long>()
        fun add(path: String, bytes: () -> ByteArray) {
            if (!path.endsWith(".class") || OWN_PREFIXES.none { path.startsWith(it) }) return
            val debug = debugInfo(bytes())
            val source = debug.source ?: return
            val name = path.removeSuffix(".class")
            hashes.add(frameHash(name, source))
            for (method in debug.numberedMethods) numbered.add(frameHash("$name.$method", source))
        }
        for (jar in classJars.get()) {
            ZipFile(jar.asFile).use { zip ->
                for (entry in zip.entries()) {
                    if (!entry.isDirectory) add(entry.name) { zip.getInputStream(entry).use { it.readBytes() } }
                }
            }
        }
        for (directory in classDirectories.get()) {
            val root = directory.asFile
            root.walkTopDown().filter { it.isFile }.forEach { file ->
                add(file.relativeTo(root).invariantSeparatorsPath) { file.readBytes() }
            }
        }
        val output = outputDirectory.get().asFile
        output.deleteRecursively()
        output.mkdirs()
        writeHashes(output.resolve("crash-code-frames.bin"), hashes)
        writeHashes(numberedMethods.get().asFile, numbered)
    }

    private fun writeHashes(file: File, hashes: Set<Long>) {
        DataOutputStream(file.outputStream().buffered()).use { out ->
            for (hash in hashes) out.writeLong(hash)
        }
    }

    private class DebugInfo(val source: String?, val numberedMethods: Set<String>)

    private fun debugInfo(bytes: ByteArray): DebugInfo {
        val none = DebugInfo(null, emptySet())
        val input = DataInputStream(bytes.inputStream())
        if (input.readInt() != 0xCAFEBABE.toInt()) return none
        input.skipBytes(4)
        val constantCount = input.readUnsignedShort()
        val utf8 = arrayOfNulls<String>(constantCount)
        var index = 1
        while (index < constantCount) {
            when (input.readUnsignedByte()) {
                1 -> utf8[index] = input.readUTF()
                3, 4, 9, 10, 11, 12, 17, 18 -> input.skipBytes(4)
                5, 6 -> { input.skipBytes(8); index += 1 }
                7, 8, 16, 19, 20 -> input.skipBytes(2)
                15 -> input.skipBytes(3)
                else -> return none
            }
            index += 1
        }
        var source: String? = null
        val numberedMethods = mutableSetOf<String>()
        fun readAttributes(member: String) {
            repeat(input.readUnsignedShort()) {
                val name = utf8.getOrNull(input.readUnsignedShort())
                val length = input.readInt()
                when (name) {
                    "Code" -> {
                        input.skipBytes(4)
                        input.skipBytes(input.readInt())
                        input.skipBytes(8 * input.readUnsignedShort())
                        readAttributes(member)
                    }
                    "SourceFile" -> source = utf8.getOrNull(input.readUnsignedShort())
                    else -> {
                        if (name == "LineNumberTable") numberedMethods.add(member)
                        input.skipBytes(length)
                    }
                }
            }
        }
        input.skipBytes(6)
        input.skipBytes(2 * input.readUnsignedShort())
        repeat(2) {
            repeat(input.readUnsignedShort()) {
                input.skipBytes(2)
                val name = utf8.getOrNull(input.readUnsignedShort())
                val descriptor = utf8.getOrNull(input.readUnsignedShort())
                readAttributes("$name$descriptor")
            }
        }
        readAttributes("")
        return DebugInfo(source, numberedMethods)
    }

    companion object {
        val OWN_PREFIXES = listOf("conclave/", "skip/")

        fun frameHash(internalName: String, source: String): Long {
            val entry = internalName.replace('/', '.') + "\t" + source
            val digest = MessageDigest.getInstance("SHA-256").digest(entry.toByteArray(Charsets.UTF_8))
            return ByteBuffer.wrap(digest).long
        }
    }
}

abstract class VerifyCrashCodeFramesTask : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NAME_ONLY)
    abstract val archives: ConfigurableFileCollection

    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val dexdump: RegularFileProperty

    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val numberedMethods: RegularFileProperty

    @TaskAction
    fun verify() {
        check(!archives.isEmpty) { "No release artifacts to check" }
        for (archive in archives) {
            ZipFile(archive).use { verifyArchive(archive, it) }
        }
    }

    private fun verifyArchive(archive: File, zip: ZipFile) {
        val bundle = archive.extension == "aab"
        val manifest = if (bundle) "base/assets/crash-code-frames.bin" else "assets/crash-code-frames.bin"
        val entry = checkNotNull(zip.getEntry(manifest)) { "${archive.name} is missing $manifest" }
        val bytes = zip.getInputStream(entry).use { it.readBytes() }
        val report = FrameReport(
            listed = hashes(bytes, "$manifest in ${archive.name}"),
            numbered = numberedMethods.get().asFile.let { hashes(it.readBytes(), it.name) },
        )

        val dexPath = Regex(if (bundle) """base/dex/classes\d*\.dex""" else """classes\d*\.dex""")
        val dex = temporaryDir.resolve("classes.dex")
        try {
            for (file in zip.entries()) {
                if (!dexPath.matches(file.name)) continue
                zip.getInputStream(file).use { input -> dex.outputStream().use { input.copyTo(it) } }
                checkDex(dex, report)
            }
        } finally {
            dex.delete()
        }
        val result = "${archive.name} matches ${report.found.size} of ${report.listed.size} crash frame hashes"
        val problems = listOfNotNull(
            "Release DEX lost class names or source files from $manifest".takeIf { report.found.size < report.listed.size },
            problem("classes are missing from $manifest", report.unlisted),
            problem("methods lost the line numbers they were compiled with", report.unnumbered),
            "No method was checked for line numbers".takeIf { report.numberedCalls + report.unnumbered.size == 0 },
        )
        check(problems.isEmpty()) { "$result. ${problems.joinToString(". ")}" }
        logger.lifecycle("$result and has line numbers in ${report.numberedCalls} methods")
    }

    private fun hashes(bytes: ByteArray, name: String): Set<Long> {
        check(bytes.isNotEmpty() && bytes.size % Long.SIZE_BYTES == 0) { "Invalid $name" }
        val buffer = ByteBuffer.wrap(bytes).asLongBuffer()
        return buildSet { while (buffer.hasRemaining()) add(buffer.get()) }
    }

    private fun problem(description: String, names: Set<String>): String? {
        if (names.isEmpty()) return null
        return "${names.size} $description, such as ${names.take(3).joinToString()}"
    }

    private class FrameReport(val listed: Set<Long>, val numbered: Set<Long>) {
        val found = mutableSetOf<Long>()
        val unlisted = sortedSetOf<String>()
        val unnumbered = sortedSetOf<String>()
        var numberedCalls = 0
    }

    private fun checkDex(dex: File, report: FrameReport) {
        val process = ProcessBuilder(dexdump.get().asFile.absolutePath, "-d", dex.absolutePath)
            .redirectError(ProcessBuilder.Redirect.INHERIT)
            .start()
        val numberedPosition = Regex(""" {8}0x[0-9a-f]+ line=[1-9]\d*""")
        var name: String? = null
        var method = ""
        var makesCalls = false
        val calls = mutableMapOf<String, Boolean>()
        fun quoted(line: String) = line.substringAfter('\'').substringBeforeLast('\'')
        process.inputStream.bufferedReader().forEachLine { line ->
            if (line.startsWith("  Class descriptor")) {
                name = line.substringAfter("'L").substringBefore(";'")
                calls.clear()
            } else if (line.startsWith("      name  ")) {
                method = quoted(line)
                makesCalls = false
            } else if (line.startsWith("      type  ")) {
                method += quoted(line)
            } else if (line.startsWith(": invoke-", line.indexOf('|') + 5)) {
                makesCalls = true
            } else if (line.startsWith("      positions  ")) {
                if (makesCalls) calls[method] = false
            } else if (calls[method] == false && numberedPosition.matches(line)) {
                calls[method] = true
            } else if (line.startsWith("  source_file_idx")) {
                val owner = name ?: return@forEachLine
                name = null
                if (CrashCodeManifestTask.OWN_PREFIXES.none { owner.startsWith(it) }) return@forEachLine
                val source = line.substringAfter('(').substringBeforeLast(')')
                val hash = CrashCodeManifestTask.frameHash(owner, source)
                if (hash in report.listed) {
                    report.found.add(hash)
                } else if (!line.contains(": -1 (") && !source.endsWith("\$\$SyntheticClass")) {
                    report.unlisted.add(owner)
                }
                for ((call, hasLineNumbers) in calls) {
                    if (CrashCodeManifestTask.frameHash("$owner.$call", source) !in report.numbered) continue
                    if (hasLineNumbers) report.numberedCalls += 1 else report.unnumbered.add("$owner.$call")
                }
            }
        }
        check(process.waitFor() == 0) { "dexdump failed on $dex" }
    }
}

androidComponents {
    onVariants { variant ->
        val name = variant.name.replaceFirstChar { it.uppercase() }
        val manifest = tasks.register<CrashCodeManifestTask>("generate${name}CrashCodeManifest")
        variant.artifacts.forScope(com.android.build.api.variant.ScopedArtifacts.Scope.ALL)
            .use(manifest)
            .toGet(
                com.android.build.api.artifact.ScopedArtifact.CLASSES,
                CrashCodeManifestTask::classJars,
                CrashCodeManifestTask::classDirectories,
            )
        variant.sources.assets?.addGeneratedSourceDirectory(manifest, CrashCodeManifestTask::outputDirectory)
        manifest.configure {
            numberedMethods.set(layout.buildDirectory.file("intermediates/crash_code_numbered_methods/${variant.name}/hashes.bin"))
        }
    }

    onVariants(selector().withBuildType("release")) { variant ->
        val name = variant.name.replaceFirstChar { it.uppercase() }
        val buildTools = android.buildToolsVersion
        val tool = sdkComponents.sdkDirectory.map { it.file("build-tools/$buildTools/dexdump") }
        val numbered = tasks.named<CrashCodeManifestTask>("generate${name}CrashCodeManifest").flatMap { it.numberedMethods }
        val loader = variant.artifacts.getBuiltArtifactsLoader()
        val apks = variant.artifacts.get(SingleArtifact.APK).map { directory ->
            val outputs = checkNotNull(loader.load(directory)) { "Missing APK metadata in $directory" }
            outputs.elements.map { File(it.outputFile) }
        }
        val verifyApks = tasks.register<VerifyCrashCodeFramesTask>("verify${name}PackageCrashFrames") {
            archives.from(apks)
            dexdump.set(tool)
            numberedMethods.set(numbered)
        }
        val bundle = variant.artifacts.get(SingleArtifact.BUNDLE)
        val verifyBundle = tasks.register<VerifyCrashCodeFramesTask>("verify${name}BundleCrashFrames") {
            archives.from(bundle)
            dexdump.set(tool)
            numberedMethods.set(numbered)
        }
        tasks.named { it == "assemble$name" }.configureEach { dependsOn(verifyApks) }
        tasks.named { it == "bundle$name" }.configureEach { dependsOn(verifyBundle) }
    }
}

dependencies {
    implementation(platform("com.squareup.okhttp3:okhttp-bom:5.5.1"))
    implementation("com.squareup.okhttp3:okhttp")

    implementation("com.google.android.material:material:1.14.0")
}
