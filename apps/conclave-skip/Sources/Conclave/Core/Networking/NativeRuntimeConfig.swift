import Foundation

enum NativeRuntimeConfig {
    static let debugViewerProfileKey = "CONCLAVE_DEBUG_VIEWER_PROFILE"

    static var usesDebugViewerProfile: Bool {
        #if SKIP
        return isDebugViewerProfileEnabled(
            configuredValue: bundledString(forKey: debugViewerProfileKey),
            debugEligible: AndroidRuntimeConfig.isDebuggable()
        )
        #elseif DEBUG
        return isDebugViewerProfileEnabled(
            configuredValue: bundledString(forKey: debugViewerProfileKey),
            debugEligible: true
        )
        #else
        return false
        #endif
    }

    static let silentAudioKey = "CONCLAVE_SILENT_AUDIO"

    static var silentAudio: Bool {
        #if DEBUG && !SKIP
        return isDebugViewerProfileEnabled(configuredValue: debugLaunchValue(forKey: silentAudioKey), debugEligible: true)
        #else
        return false
        #endif
    }

    #if DEBUG && os(iOS) && targetEnvironment(simulator) && !SKIP
    private static let fakeCameraKey = "CONCLAVE_FAKE_CAMERA"
    static let usesFakeCamera = isDebugViewerProfileEnabled(
        configuredValue: debugLaunchValue(forKey: fakeCameraKey), debugEligible: true
    )
    private static let fakeCameraClipKey = "CONCLAVE_FAKE_CAMERA_CLIP"
    static let fakeCameraClipPath = debugLaunchValue(forKey: fakeCameraClipKey)
    private static let fakeCameraStopsInBackgroundKey = "CONCLAVE_FAKE_CAMERA_STOPS_IN_BACKGROUND"
    static let fakeCameraStopsInBackground = isDebugViewerProfileEnabled(
        configuredValue: debugLaunchValue(forKey: fakeCameraStopsInBackgroundKey), debugEligible: true
    )
    private static let fakeSlowWindowStopKey = "CONCLAVE_FAKE_SLOW_WINDOW_STOP"
    static let fakeSlowWindowStop = isDebugViewerProfileEnabled(
        configuredValue: debugLaunchValue(forKey: fakeSlowWindowStopKey), debugEligible: true
    )
    private static let ignoreSystemDataSaverKey = "CONCLAVE_IGNORE_SYSTEM_DATA_SAVER"
    static let ignoresSystemDataSaver = isDebugViewerProfileEnabled(
        configuredValue: debugLaunchValue(forKey: ignoreSystemDataSaverKey), debugEligible: true
    )
    #endif

    #if !SKIP
    static func playbackVolume(_ volume: Float) -> Float {
        silentAudio ? 0 : volume
    }
    #endif

    static func isDebugViewerProfileEnabled(configuredValue: String?, debugEligible: Bool) -> Bool {
        guard debugEligible, let value = configuredValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else {
            return false
        }
        return value == "yes" || value == "true" || value == "1"
    }

    static func debugViewerRoutes(explicitValue: String?, premeetingFixture: String?, profileEnabled: Bool) -> String? {
        if let explicitValue { return explicitValue }
        guard profileEnabled,
              (premeetingFixture ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return "premeeting,call"
    }

    #if DEBUG && !SKIP
    private static let debugArgumentKeys: [String] = {
        let keys = [
            "CONCLAVE_NATIVE_ROUTES", "CONCLAVE_PREMEETING_FIXTURE", "SFU_JOIN_URL", "CONCLAVE_AUTH_BASE_URL",
            "CONCLAVE_HOSTING_PREVIEW", "CONCLAVE_SYSTEM_FIXTURE", "CONCLAVE_SYSTEM_FIXTURE_PROVIDER",
            "CONCLAVE_STAGE_FIXTURE", "CONCLAVE_STAGE_FIXTURE_PATTERN", "CONCLAVE_STAGE_FORCE_SCREEN_READER",
            "CONCLAVE_PEOPLE_FIXTURE", "CONCLAVE_CHAT_FIXTURE", "CONCLAVE_TRANSCRIPT_FIXTURE", "CONCLAVE_SILENT_AUDIO",
            CrashReportingPolicy.projectKeyKey, CrashReportingPolicy.hostKey, CrashReportingPolicy.debugOptInKey,
        ]
        #if DEBUG && os(iOS) && targetEnvironment(simulator) && !SKIP
        return keys + [fakeCameraKey, fakeCameraClipKey, fakeCameraStopsInBackgroundKey, fakeSlowWindowStopKey, ignoreSystemDataSaverKey]
        #else
        return keys
        #endif
    }()

    static func debugLaunchValue(
        forKey key: String,
        environment: [String: String] = ProcessInfo.processInfo.environment,
        arguments: [String] = ProcessInfo.processInfo.arguments
    ) -> String? {
        if let value = environment[key] {
            return value
        }
        guard debugArgumentKeys.contains(key) else { return nil }
        let prefix = "--conclave-config=\(key)="
        for argument in arguments.dropFirst() where argument.hasPrefix(prefix) {
            if let value = normalizedString(String(argument.dropFirst(prefix.count))) {
                return value
            }
        }
        return nil
    }

    static func debugLaunchEnvironment(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        arguments: [String] = ProcessInfo.processInfo.arguments
    ) -> [String: String] {
        var resolved = environment
        for key in debugArgumentKeys where resolved[key] == nil {
            if let value = debugLaunchValue(forKey: key, environment: environment, arguments: arguments) {
                resolved[key] = value
            }
        }
        return resolved
    }
    #endif

    static func isCurrentAppSuspendedBySystem() -> Bool {
        #if SKIP
        return AndroidRuntimeConfig.isCurrentPackageSuspended()
        #else
        return false
        #endif
    }

    static func bundledString(forKey key: String) -> String? {
        #if SKIP
        guard let value = AndroidRuntimeConfig.metadataValue(forKey: key) else {
            return nil
        }
        return normalizedString(value)
        #else
        guard let value = Bundle.main.object(forInfoDictionaryKey: key) as? String else {
            return nil
        }
        return normalizedString(value)
        #endif
    }

    private static func normalizedString(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
