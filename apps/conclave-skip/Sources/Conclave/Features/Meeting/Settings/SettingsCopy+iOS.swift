#if os(iOS) && !SKIP
import Foundation

enum SettingsCopy {
    static func panelTitle() -> String { ConclaveStrings.text("Settings") }

    static func sectionTitle(_ section: SettingsSection) -> String? {
        switch section {
        case .plain: return nil
        case .you: return ConclaveStrings.text("Just You")
        case .everyone: return ConclaveStrings.text("Everyone in the Meeting")
        }
    }

    static func rowTitle(_ row: SettingsRowID) -> String {
        switch row {
        case .microphone: return ConclaveStrings.text("Microphone")
        case .output: return ConclaveStrings.text("Sound")
        case .camera, .cameraFacing: return ConclaveStrings.text("Camera")
        case .screenSharing: return ConclaveStrings.text("Screen Sharing")
        case .voiceMessages: return ConclaveStrings.text("Voice Messages")
        case .notifications: return ConclaveStrings.text("Notifications")
        case .connection: return ConclaveStrings.text("Connection")
        case .account, .identity: return ConclaveStrings.text("Account")
        case .general: return ConclaveStrings.text("General")
        case .hostControls: return ConclaveStrings.text("Host Controls")
        case .aiProviders: return ConclaveStrings.text("AI Providers")
        case .noiseSuppression: return ConclaveStrings.text("Noise Suppression")
        case .mirror: return ConclaveStrings.text("Mirror My Video")
        case .cameraQuality: return ConclaveStrings.text("Camera Quality")
        case .dataSaver: return ConclaveStrings.text("Data Saver")
        case .captions: return ConclaveStrings.text("Captions")
        case .messageNotifications: return ConclaveStrings.text("Private Messages and Mentions")
        case .callNotification: return ConclaveStrings.text("Call Notification")
        case .chatPreviews: return ConclaveStrings.text("Chat Previews")
        case .knockSound: return ConclaveStrings.text("Sound for Join Requests")
        case .handSound: return ConclaveStrings.text("Sound for Raised Hands")
        case .appearance: return ConclaveStrings.text("Appearance")
        case .alwaysShowControls: return ConclaveStrings.text("Always Show Controls")
        case .haptics: return ConclaveStrings.text("Haptics")
        case .captionStyle: return ConclaveStrings.text("Caption Style")
        case .openLinks: return ConclaveStrings.text("Open Conclave Links")
        case .name: return ConclaveStrings.text("Name")
        case .signOut: return ConclaveStrings.text("Sign Out\u{2026}")
        case .terms: return LegalPageCopy.title(.terms)
        case .privacy: return LegalPageCopy.title(.privacy)
        case .support: return LegalPageCopy.title(.support)
        case .crashReports: return ConclaveStrings.text("Share Crash Reports")
        case .exportDiagnostics: return ConclaveStrings.text("Export Diagnostics")
        case .version: return ConclaveStrings.text("Version")
        }
    }

    static func pageTitle(_ route: SettingsRoute) -> String {
        switch route {
        case .root: return panelTitle()
        case .microphone: return rowTitle(.microphone)
        case .output: return rowTitle(.output)
        case .camera: return rowTitle(.camera)
        case .cameraQuality: return rowTitle(.cameraQuality)
        case .screenShareQuality: return rowTitle(.screenSharing)
        case .cameraAdvanced, .screenShareAdvanced: return ConclaveStrings.text("Advanced")
        case .voice: return rowTitle(.voiceMessages)
        case .voiceRecord: return ConclaveStrings.text("Record Voice")
        case .notifications: return rowTitle(.notifications)
        case .connection: return rowTitle(.connection)
        case .account: return rowTitle(.account)
        case .general: return rowTitle(.general)
        case .terms: return rowTitle(.terms)
        case .privacy: return rowTitle(.privacy)
        case .support: return rowTitle(.support)
        case .hostControls: return ConclaveStrings.text("Host Controls")
        case .hostInviteCode: return ConclaveStrings.text("Invite Code")
        case .hostAccessList: return ConclaveStrings.text("Access List")
        case .hostNotice: return ConclaveStrings.text("Send a Notice")
        case .hostWebinar: return ConclaveStrings.text("Webinar")
        case .hostAttendeeCode: return ConclaveStrings.text("Attendee Code")
        case .hostCustomLink: return ConclaveStrings.text("Link Ending")
        case .aiProviders: return rowTitle(.aiProviders)
        case .aiAssistant: return AICopy.use(.assistant)
        case .aiNotes: return AICopy.use(.notes)
        case .aiVoice: return AICopy.use(.voice)
        case .aiGames: return AICopy.use(.games)
        case .aiOpenAI: return RoomAIProvider.openai.label
        case .aiAnthropic: return RoomAIProvider.anthropic.label
        case .aiSarvam: return RoomAIProvider.sarvam.label
        case .aiCloudflare: return RoomAIProvider.cloudflare.label
        case .aiTypeSafe: return RoomAIProvider.typesafe.label
        }
    }

    static func reason(_ reason: SettingsReason) -> String? {
        switch reason {
        case .none: return nil
        case .reconnecting: return ConclaveStrings.text("Available when you\u{2019}re reconnected.")
        case .audioOnly: return ConclaveStrings.text("Turn off Audio Only in Layout to use the camera.")
        case .systemDataSaver: return ConclaveStrings.text("On because Low Data Mode is on.")
        case .hostQualityCap: return ConclaveStrings.text("The host limited video quality for this meeting.")
        case .unsupportedDevice: return ConclaveStrings.text("Not available on this device.")
        case .appliesNextJoin: return ConclaveStrings.text("Applies the next time you join.")
        case .permissionDenied: return ConclaveStrings.text("Microphone access is off.")
        case .cameraInUse, .cameraMultitasking, .cameraInBackground: return ConclaveStrings.text("Camera paused")
        case .unmuteToTest: return ConclaveStrings.text("Unmute to Test")
        case .guest, .notInAppYet: return nil
        }
    }

    static func nameReason(_ reason: SettingsReason) -> String? {
        reason == SettingsReason.reconnecting ? ConclaveStrings.text("Reconnect before updating your name.") : nil
    }

    static func connectionValue(_ label: ConnectionQualityLabel) -> String {
        ConclaveStrings.text(ConnectionQualityLabelPolicy.catalogKey(label))
    }

    static func cameraFacing(_ facing: String) -> String {
        facing == "back" ? ConclaveStrings.text("Back") : ConclaveStrings.text("Front")
    }

    static func voiceKind(_ kind: VoiceKind) -> String {
        switch kind {
        case .system: return ConclaveStrings.text("System Voice")
        case .personal: return ConclaveStrings.text("Your Voice")
        }
    }

    static func micPhase(_ phase: MicTestPhase) -> String? {
        switch phase {
        case .idle, .metering: return nil
        case .starting: return ConclaveStrings.text("Starting microphone")
        case .recording: return ConclaveStrings.text("Recording")
        case .replaying: return ConclaveStrings.text("Stop Playback")
        case .unavailable: return ConclaveStrings.text("Microphone unavailable")
        }
    }

    static func nameStatus(_ phase: NameSavePhase, refusal: String) -> String? {
        switch phase {
        case .idle: return nil
        case .saving: return ConclaveStrings.text("Saving")
        case .saved: return ConclaveStrings.text("Saved")
        case .failed: return PeopleActionText.renameRefusal(refusal)
        }
    }

    static func personalVoicePhase(_ phase: PersonalVoicePhase) -> String? {
        switch phase {
        case .unavailable, .none, .recording, .review: return nil
        case .creating: return ConclaveStrings.text("Creating")
        case .ready: return ConclaveStrings.text("Ready")
        case .failed: return ConclaveStrings.text("Couldn\u{2019}t create your voice. Try again.")
        case .deleting: return ConclaveStrings.text("In Progress")
        }
    }

    static func providerLine(_ provider: String) -> String? {
        switch provider {
        case "apple": return ConclaveStrings.text("Signed in with Apple")
        case "google": return ConclaveStrings.text("Signed in with Google")
        default: return nil
        }
    }

    static func linkVerification(_ state: LinkVerification) -> String {
        state == LinkVerification.verified ? ConclaveStrings.text("In the App") : ConclaveStrings.text("In Your Browser")
    }

    static func signOutMessage(isHost: Bool) -> String {
        isHost ? ConclaveStrings.text("You\u{2019}ll stay in this call as a guest and lose host controls.")
            : ConclaveStrings.text("You\u{2019}ll stay in this call as a guest.")
    }

    static func levelValue(_ segments: Int) -> String {
        ConclaveStrings.format("Level %lld of %lld", segments, MicLevelPolicy.segmentCount)
    }

    static func voiceOption(_ voice: VoiceOptionModel) -> String {
        let language = Locale.current.localizedString(forIdentifier: voice.languageTag) ?? voice.languageTag
        return ConclaveStrings.format("Voice Name and Language %@ %@", voice.name, language)
    }

    static func previewSentence() -> String {
        ConclaveStrings.text("This is how voice messages sound with this voice.")
    }

    static func cameraPreset(_ rawValue: String) -> String {
        switch NativeCameraQualityPreset(rawValue: rawValue) ?? NativeCameraQualityPreset.auto {
        case .auto: return ConclaveStrings.text("Auto")
        case .highDefinition: return ConclaveStrings.text("HD")
        case .studio: return ConclaveStrings.text("Studio")
        case .custom: return ConclaveStrings.text("Custom")
        case .dataSaver: return ConclaveStrings.text("Data Saver")
        }
    }

    static func limits(_ limits: CameraLimitsModel) -> String {
        [resolution(limits.resolution), frameRate(limits.frameRate)].joined(separator: ", ")
    }

    static func cameraPresetDetail(_ rawValue: String, custom: CameraLimitsModel) -> String {
        switch NativeCameraQualityPreset(rawValue: rawValue) ?? NativeCameraQualityPreset.auto {
        case .auto: return ConclaveStrings.text("720p at 30 fps")
        case .highDefinition: return ConclaveStrings.text("1080p at 30 fps")
        case .studio: return ConclaveStrings.text("1080p at up to 60 fps")
        case .custom: return limits(custom)
        case .dataSaver: return ConclaveStrings.text("360p at 20 fps")
        }
    }

    static func screenSharePreset(_ rawValue: String) -> String {
        switch NativeScreenShareQualityPreset(rawValue: rawValue) ?? NativeScreenShareQualityPreset.auto {
        case .auto: return ConclaveStrings.text("Auto")
        case .presentation: return ConclaveStrings.text("Presentation")
        case .motion: return ConclaveStrings.text("Motion")
        case .custom: return ConclaveStrings.text("Custom")
        }
    }

    static func screenSharePresetDetail(_ rawValue: String, custom: CameraLimitsModel) -> String {
        switch NativeScreenShareQualityPreset(rawValue: rawValue) ?? NativeScreenShareQualityPreset.auto {
        case .auto: return ConclaveStrings.text("Balanced")
        case .presentation: return ConclaveStrings.text("Crisp text")
        case .motion: return ConclaveStrings.text("Smooth video")
        case .custom: return limits(custom)
        }
    }

    static func resolution(_ rawValue: String) -> String {
        switch NativeMediaResolution(rawValue: rawValue) ?? NativeMediaResolution.p720 {
        case .p360: return ConclaveStrings.text("360p")
        case .p720: return ConclaveStrings.text("720p HD")
        case .p1080: return ConclaveStrings.text("1080p Full HD")
        case .p1440: return ConclaveStrings.text("1440p QHD")
        case .p2160: return ConclaveStrings.text("2160p 4K")
        }
    }

    static func frameRate(_ fps: Int) -> String {
        ConclaveStrings.format("%lld fps", fps)
    }

    static func bitrate(_ kbps: Int) -> String {
        ConclaveStrings.format("%lld kbps", kbps)
    }

    static func cameraOptimize(_ rawValue: String) -> String {
        switch NativeCameraContentHint(rawValue: rawValue) ?? NativeCameraContentHint.motion {
        case .motion: return ConclaveStrings.text("Natural Motion")
        case .detail: return ConclaveStrings.text("Fine Detail")
        }
    }

    static func screenShareOptimize(_ rawValue: String) -> String {
        switch NativeScreenShareContentHint(rawValue: rawValue) ?? NativeScreenShareContentHint.detail {
        case .text: return ConclaveStrings.text("Text and Slides")
        case .detail: return ConclaveStrings.text("Fine Detail")
        case .motion: return ConclaveStrings.text("Video and Motion")
        }
    }

    static func underPressure(_ rawValue: String, isScreenShare: Bool) -> String {
        switch NativeMediaDegradationPreference(rawValue: rawValue) ?? NativeMediaDegradationPreference.balanced {
        case .balanced: return ConclaveStrings.text("Balance Both")
        case .maintainFramerate: return ConclaveStrings.text("Keep Motion Smooth")
        case .maintainResolution:
            return isScreenShare ? ConclaveStrings.text("Keep Text Sharp") : ConclaveStrings.text("Keep Image Sharp")
        }
    }

    static func cameraQualityNote(_ video: SettingsVideo) -> String? {
        if video.dataSaverOn { return ConclaveStrings.text("Data Saver is on.") }
        if video.qualityCappedByHost { return reason(SettingsReason.hostQualityCap) }
        return nil
    }

    static func flipFailed() -> String {
        ConclaveStrings.text("Couldn\u{2019}t switch cameras. Try again.")
    }

    static func previewStatus(_ state: PreviewState) -> String? {
        switch state {
        case .published: return ConclaveStrings.text("Visible to everyone")
        case .starting, .live, .interrupted: return ConclaveStrings.text("Only visible to you")
        case .off, .unavailable, .blocked: return nil
        }
    }

    static func previewReason(_ reason: SettingsReason) -> String? {
        switch reason {
        case .cameraInUse: return ConclaveStrings.text("Another app is using the camera.")
        case .cameraMultitasking: return ConclaveStrings.text("The camera isn\u{2019}t available while multitasking.")
        case .cameraInBackground: return ConclaveStrings.text("The camera isn\u{2019}t available in the background.")
        case .permissionDenied: return ConclaveStrings.text("Camera access is off")
        case .audioOnly: return ConclaveStrings.text("Turn off Audio Only in Layout to use the camera.")
        default: return nil
        }
    }

    static func milliseconds(_ value: Int) -> String {
        ConclaveStrings.format("%lld ms", value)
    }

    static func packetLoss(_ percent: Double) -> String {
        (percent / 100.0).formatted(.percent.precision(.fractionLength(0...1)))
    }

}
#endif
