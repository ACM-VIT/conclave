package conclave.module

internal object SettingsCopy {
    fun sectionName(section: SettingsSection): String? = when (section) {
        SettingsSection.plain -> null
        SettingsSection.you -> "set_just_you"
        SettingsSection.everyone -> "set_everyone"
    }

    fun rowName(row: SettingsRowID): String = when (row) {
        SettingsRowID.microphone -> "set_microphone"
        SettingsRowID.output -> "set_sound"
        SettingsRowID.camera, SettingsRowID.cameraFacing -> "set_camera"
        SettingsRowID.screenSharing -> "set_screen_sharing"
        SettingsRowID.voiceMessages -> "set_voice_messages"
        SettingsRowID.notifications -> "set_notifications"
        SettingsRowID.connection -> "set_connection"
        SettingsRowID.account, SettingsRowID.identity -> "set_account"
        SettingsRowID.general -> "set_general"
        SettingsRowID.hostControls -> "set_host_controls"
        SettingsRowID.aiProviders -> "ai_providers"
        SettingsRowID.noiseSuppression -> "set_noise_suppression"
        SettingsRowID.mirror -> "set_mirror"
        SettingsRowID.cameraQuality -> "set_camera_quality"
        SettingsRowID.dataSaver -> "set_data_saver"
        SettingsRowID.captions -> "set_captions"
        SettingsRowID.messageNotifications -> "set_message_notifications"
        SettingsRowID.callNotification -> "sys_call_notif_title"
        SettingsRowID.chatPreviews -> "set_chat_previews"
        SettingsRowID.knockSound -> "set_knock_sound"
        SettingsRowID.handSound -> "set_hand_sound"
        SettingsRowID.appearance -> "appearance_title"
        SettingsRowID.alwaysShowControls -> "set_always_show_controls"
        SettingsRowID.haptics -> "set_haptics"
        SettingsRowID.captionStyle -> "set_caption_style"
        SettingsRowID.openLinks -> "sys_links_title"
        SettingsRowID.name_ -> "set_name"
        SettingsRowID.signOut -> "set_sign_out"
        SettingsRowID.terms -> legalPageTitleName(LegalPage.terms)
        SettingsRowID.privacy -> legalPageTitleName(LegalPage.privacy)
        SettingsRowID.support -> legalPageTitleName(LegalPage.support)
        SettingsRowID.crashReports -> "set_crash_reports"
        SettingsRowID.exportDiagnostics -> "sys_diag_export"
        SettingsRowID.version -> "set_version"
    }

    fun pageTitleName(route: SettingsRoute): String = when (route) {
        SettingsRoute.root -> "set_title"
        SettingsRoute.microphone -> "set_microphone"
        SettingsRoute.output -> "set_sound"
        SettingsRoute.camera -> "set_camera"
        SettingsRoute.cameraQuality -> "set_camera_quality"
        SettingsRoute.screenShareQuality -> "set_screen_sharing"
        SettingsRoute.cameraAdvanced, SettingsRoute.screenShareAdvanced -> "set_advanced"
        SettingsRoute.voice -> "set_voice_messages"
        SettingsRoute.voiceRecord -> "set_record_voice_title"
        SettingsRoute.notifications -> "set_notifications"
        SettingsRoute.connection -> "set_connection"
        SettingsRoute.account -> "set_account"
        SettingsRoute.general -> "set_general"
        SettingsRoute.terms -> legalPageTitleName(LegalPage.terms)
        SettingsRoute.privacy -> legalPageTitleName(LegalPage.privacy)
        SettingsRoute.support -> legalPageTitleName(LegalPage.support)
        SettingsRoute.hostControls, SettingsRoute.hostInviteCode, SettingsRoute.hostAccessList, SettingsRoute.hostNotice,
        SettingsRoute.hostWebinar, SettingsRoute.hostAttendeeCode, SettingsRoute.hostCustomLink ->
            hostPageTitleName(SettingsRoutePolicy.peopleRoute(route)?.rawValue)
        SettingsRoute.aiAssistant -> AICopy.useName(RoomAIUse.assistant)
        SettingsRoute.aiNotes -> AICopy.useName(RoomAIUse.notes)
        SettingsRoute.aiVoice -> AICopy.useName(RoomAIUse.voice)
        SettingsRoute.aiGames -> AICopy.useName(RoomAIUse.games)
        SettingsRoute.aiProviders, SettingsRoute.aiOpenAI, SettingsRoute.aiAnthropic, SettingsRoute.aiSarvam,
        SettingsRoute.aiCloudflare, SettingsRoute.aiTypeSafe -> "ai_providers"
    }

    fun reasonName(reason: SettingsReason): String? = when (reason) {
        SettingsReason.none, SettingsReason.guest, SettingsReason.notInAppYet -> null
        SettingsReason.reconnecting -> "set_available_when_reconnected"
        SettingsReason.audioOnly -> "set_audio_only_reason"
        SettingsReason.systemDataSaver -> "set_system_data_saver"
        SettingsReason.hostQualityCap -> "set_host_quality_cap"
        SettingsReason.unsupportedDevice -> "set_unsupported"
        SettingsReason.appliesNextJoin -> "set_applies_next_join"
        SettingsReason.permissionDenied -> "set_mic_permission_off"
        SettingsReason.cameraInUse, SettingsReason.cameraMultitasking, SettingsReason.cameraInBackground -> "stg_camera_paused"
        SettingsReason.unmuteToTest -> "set_unmute_to_test"
    }

    fun nameReasonName(reason: SettingsReason): String? =
        if (reason == SettingsReason.reconnecting) "set_name_reconnect" else null

    fun connectionName(label: ConnectionQualityLabel): String = ConnectionQualityLabelPolicy.androidResourceName(label)

    fun voiceKindName(kind: VoiceKind): String = when (kind) {
        VoiceKind.system -> "set_system_voice"
        VoiceKind.personal -> "set_your_voice"
    }

    fun micPhaseName(phase: MicTestPhase): String? = when (phase) {
        MicTestPhase.idle, MicTestPhase.metering -> null
        MicTestPhase.starting -> "set_mic_starting"
        MicTestPhase.recording -> "set_recording"
        MicTestPhase.replaying -> "set_stop_playback"
        MicTestPhase.unavailable -> "set_mic_unavailable"
    }

    fun nameStatusName(phase: NameSavePhase): String? = when (phase) {
        NameSavePhase.idle, NameSavePhase.failed -> null
        NameSavePhase.saving -> "set_saving"
        NameSavePhase.saved -> "set_saved"
    }

    fun personalVoicePhaseName(phase: PersonalVoicePhase): String? = when (phase) {
        PersonalVoicePhase.unavailable, PersonalVoicePhase.none, PersonalVoicePhase.recording, PersonalVoicePhase.review -> null
        PersonalVoicePhase.creating -> "set_creating"
        PersonalVoicePhase.ready -> "set_voice_ready"
        PersonalVoicePhase.failed -> "set_voice_create_failed"
        PersonalVoicePhase.deleting -> "ds_in_progress"
    }

    fun providerName(provider: String): String? = when (provider) {
        "apple" -> "set_signed_in_apple"
        "google" -> "set_signed_in_google"
        else -> null
    }

    fun linkVerificationName(state: LinkVerification): String =
        if (state == LinkVerification.verified) "sys_links_in_app" else "sys_links_in_browser"

    fun signOutMessageName(isHost: Boolean): String = if (isHost) "set_sign_out_host" else "set_sign_out_guest"

    fun cameraPresetName(rawValue: String): String = when (NativeCameraQualityPreset.init(rawValue = rawValue)) {
        NativeCameraQualityPreset.highDefinition -> "set_preset_hd"
        NativeCameraQualityPreset.studio -> "set_preset_studio"
        NativeCameraQualityPreset.custom -> "set_preset_custom"
        NativeCameraQualityPreset.dataSaver -> "set_data_saver"
        else -> "set_preset_auto"
    }

    fun cameraPresetDetailName(rawValue: String): String? = when (NativeCameraQualityPreset.init(rawValue = rawValue)) {
        NativeCameraQualityPreset.highDefinition -> "set_preset_hd_detail"
        NativeCameraQualityPreset.studio -> "set_preset_studio_detail"
        NativeCameraQualityPreset.custom -> null
        NativeCameraQualityPreset.dataSaver -> "set_preset_data_saver_detail"
        else -> "set_preset_auto_detail"
    }

    fun screenSharePresetName(rawValue: String): String = when (NativeScreenShareQualityPreset.init(rawValue = rawValue)) {
        NativeScreenShareQualityPreset.presentation -> "set_share_preset_presentation"
        NativeScreenShareQualityPreset.motion -> "set_share_preset_motion"
        NativeScreenShareQualityPreset.custom -> "set_preset_custom"
        else -> "set_preset_auto"
    }

    fun screenSharePresetDetailName(rawValue: String): String? = when (NativeScreenShareQualityPreset.init(rawValue = rawValue)) {
        NativeScreenShareQualityPreset.presentation -> "set_share_presentation_detail"
        NativeScreenShareQualityPreset.motion -> "set_share_motion_detail"
        NativeScreenShareQualityPreset.custom -> null
        else -> "set_share_auto_detail"
    }

    fun resolutionName(rawValue: String): String = when (NativeMediaResolution.init(rawValue = rawValue)) {
        NativeMediaResolution.p360 -> "set_res_360"
        NativeMediaResolution.p1080 -> "set_res_1080"
        NativeMediaResolution.p1440 -> "set_res_1440"
        NativeMediaResolution.p2160 -> "set_res_2160"
        else -> "set_res_720"
    }

    fun cameraOptimizeName(rawValue: String): String =
        if (rawValue == NativeCameraContentHint.detail.rawValue) "set_fine_detail" else "set_natural_motion"

    fun screenShareOptimizeName(rawValue: String): String = when (NativeScreenShareContentHint.init(rawValue = rawValue)) {
        NativeScreenShareContentHint.text -> "set_text_slides"
        NativeScreenShareContentHint.motion -> "set_video_motion"
        else -> "set_fine_detail"
    }

    fun underPressureName(rawValue: String, isScreenShare: Boolean): String = when (NativeMediaDegradationPreference.init(rawValue = rawValue)) {
        NativeMediaDegradationPreference.maintainFramerate -> "set_keep_motion"
        NativeMediaDegradationPreference.maintainResolution -> if (isScreenShare) "set_keep_text" else "set_keep_sharp"
        else -> "set_balance_both"
    }

    fun cameraQualityNoteName(dataSaverOn: Boolean, qualityCappedByHost: Boolean): String? = when {
        dataSaverOn -> "set_quality_data_saver"
        qualityCappedByHost -> "set_host_quality_cap"
        else -> null
    }

    fun previewStatusName(state: PreviewState): String? = when (state) {
        PreviewState.published -> "set_visible_everyone"
        PreviewState.starting, PreviewState.live, PreviewState.interrupted -> "set_only_you"
        else -> null
    }

    fun previewReasonName(reason: SettingsReason): String? = when (reason) {
        SettingsReason.cameraInUse -> "set_camera_in_use"
        SettingsReason.cameraMultitasking -> "set_camera_multitasking"
        SettingsReason.cameraInBackground -> "set_camera_background"
        SettingsReason.permissionDenied -> "set_camera_access_off"
        SettingsReason.audioOnly -> "set_audio_only_reason"
        else -> null
    }
}
