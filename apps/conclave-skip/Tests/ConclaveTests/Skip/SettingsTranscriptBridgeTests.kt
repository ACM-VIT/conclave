package conclave.module

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import skip.foundation.UserDefaults

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class SettingsTranscriptBridgeTests {
    private fun freshDefaults(): UserDefaults {
        val prefs = RuntimeEnvironment.getApplication().getSharedPreferences("set1-" + System.nanoTime(), Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
        return UserDefaults(platformValue = prefs)
    }

    private fun layout(scope: SettingsScope, attendee: Boolean, host: Boolean, platform: SettingsPlatform,
                       caps: SettingsRowCapabilities): SettingsLayout =
        SettingsLayout(scope = scope, isAttendee = attendee, isHost = host, platform = platform, capabilities = caps)

    @Test
    fun rowSetsMatchTheSwiftVectors() {
        val caps = SettingsRowCapabilities.make(screenSharing = true, hostAlertSounds = true, messageNotifications = true,
            callNotificationStatus = true, linkVerification = true, exportDiagnostics = true, isSignedIn = true)
        val call = layout(SettingsScope.call, attendee = false, host = true, platform = SettingsPlatform.android, caps = caps)
        assertEquals(listOf(SettingsRowID.microphone, SettingsRowID.output, SettingsRowID.camera, SettingsRowID.screenSharing,
            SettingsRowID.captions, SettingsRowID.voiceMessages, SettingsRowID.notifications, SettingsRowID.connection, SettingsRowID.account,
            SettingsRowID.general, SettingsRowID.hostControls, SettingsRowID.aiProviders), call.rows(SettingsRoute.root).toList())
        assertEquals(listOf(SettingsRowID.messageNotifications, SettingsRowID.callNotification, SettingsRowID.chatPreviews,
            SettingsRowID.knockSound, SettingsRowID.handSound), call.rows(SettingsRoute.notifications).toList())
        assertEquals(listOf(SettingsRowID.name_, SettingsRowID.identity, SettingsRowID.signOut), call.rows(SettingsRoute.account).toList())
        assertEquals(listOf(SettingsRowID.appearance, SettingsRowID.alwaysShowControls, SettingsRowID.captionStyle, SettingsRowID.openLinks,
            SettingsRowID.crashReports, SettingsRowID.exportDiagnostics, SettingsRowID.terms, SettingsRowID.privacy, SettingsRowID.support,
            SettingsRowID.version), call.rows(SettingsRoute.general).toList())
        val app = layout(SettingsScope.app, attendee = false, host = true, platform = SettingsPlatform.android, caps = caps)
        assertEquals(listOf(SettingsRowID.noiseSuppression, SettingsRowID.mirror, SettingsRowID.cameraQuality, SettingsRowID.dataSaver,
            SettingsRowID.captions, SettingsRowID.voiceMessages, SettingsRowID.notifications, SettingsRowID.appearance,
            SettingsRowID.alwaysShowControls, SettingsRowID.captionStyle, SettingsRowID.openLinks, SettingsRowID.crashReports,
            SettingsRowID.exportDiagnostics, SettingsRowID.version), app.rows(SettingsRoute.root).toList())
        val attendee = layout(SettingsScope.call, attendee = true, host = true, platform = SettingsPlatform.android,
            caps = SettingsRowCapabilities.make())
        assertEquals(listOf(SettingsRowID.dataSaver, SettingsRowID.appearance, SettingsRowID.crashReports, SettingsRowID.terms,
            SettingsRowID.privacy, SettingsRowID.support, SettingsRowID.version), attendee.rows(SettingsRoute.root).toList())
    }

    @Test
    fun routesMapDestinationsAndHostPages() {
        assertEquals(listOf(SettingsRoute.voice), SettingsRoutePolicy.initialPath(destination = PanelDestination.settingsVoice).toList())
        assertTrue(SettingsRoutePolicy.initialPath(destination = PanelDestination.none).isEmpty)
        assertEquals(SettingsRoute.aiNotes, SettingsRoutePolicy.aiUseRoute(RoomAIUse.notes))
        assertEquals(RoomAIProvider.sarvam, SettingsRoutePolicy.aiProvider(SettingsRoute.aiSarvam))
        assertEquals(SettingsRoute.hostInviteCode, SettingsRoutePolicy.hostRouteForPeopleRoute(rawValue = "inviteCode"))
        assertEquals(PeopleRoute.notice, SettingsRoutePolicy.peopleRoute(SettingsRoute.hostNotice))
        assertNull(SettingsRoutePolicy.peopleRoute(SettingsRoute.voice))
        assertEquals(SettingsRoute.root, settingsRouteForKey(null))
        assertEquals(SettingsRoute.microphone, settingsRouteForKey("microphone"))
        assertEquals(SettingsRoute.root, settingsRouteForKey("unknown"))
    }

    @Test
    fun storesUseTheSameKeysAndDefaultsAndBothScopesShareThem() {
        assertEquals("conclave.pref.noiseSuppression", SettingsPreferences.noiseSuppressionKey)
        assertEquals("conclave.pref.alwaysShowControls", SettingsPreferences.alwaysShowControlsKey)
        assertEquals("conclave.pref.knockSound", SettingsPreferences.knockSoundKey)
        val defaults = freshDefaults()
        assertTrue(SettingsPreferences.noiseSuppression(defaults = defaults))
        assertFalse(SettingsPreferences.alwaysShowControls(defaults = defaults))
        val app = SettingsPresenter(scope = SettingsScope.app, platform = SettingsPlatform.android, defaults = defaults)
        app.setNoiseSuppression(false)
        app.setAlwaysShowControls(true)
        app.setShowsChatPreviews(false)
        val call = SettingsPresenter(scope = SettingsScope.call, platform = SettingsPlatform.android, defaults = defaults)
        call.apply(SettingsFixtureState.guest.inputs(callSession = 1))
        assertFalse(call.audio.noiseSuppressionOn)
        assertTrue(call.general.alwaysShowControls)
        assertFalse(call.chat.showsChatPreviews)
    }

    @Test
    fun speakerTestCountsOncePerTapAndCameraFlipDispatchesAChange() {
        val presenter = SettingsPresenter(scope = SettingsScope.call, platform = SettingsPlatform.android, defaults = freshDefaults())
        val core = SettingsRecordingCore()
        core.install(on = presenter)
        presenter.apply(SettingsFixtureState.guest.inputs(callSession = 1))
        assertEquals(ControlTapResult.dispatched, presenter.playTestSound())
        assertEquals(ControlTapResult.ignored, presenter.playTestSound())
        assertEquals(1, presenter.speakerTestCount)
        assertEquals(ControlTapResult.ignored, presenter.setCameraFacing(front = true))
        assertEquals(ControlTapResult.dispatched, presenter.setCameraFacing(front = false))
        assertEquals(listOf("testTone", "setCameraFacing"), core.calls.toList())
    }

    @Test
    fun micTestSubscribesOnceAndStopsOnce() {
        val presenter = SettingsPresenter(scope = SettingsScope.call, platform = SettingsPlatform.android, defaults = freshDefaults())
        val core = SettingsRecordingCore()
        core.install(on = presenter)
        presenter.apply(SettingsFixtureState.mic.inputs(callSession = 1))
        presenter.startMicTest()
        presenter.startMicTest()
        presenter.stopMicTest()
        presenter.stopMicTest()
        assertEquals(1, core.count("micTestSubscribe"))
        assertEquals(1, core.count("micTestStop"))
        assertEquals(MicTestPhase.idle, presenter.audio.micPhase)
    }

    @Test
    fun levelAndTonePoliciesMatchSwift() {
        assertEquals(0, MicLevelPolicy.filledSegments(level = 0.0))
        assertEquals(6, MicLevelPolicy.filledSegments(level = 0.25))
        assertEquals(12, MicLevelPolicy.filledSegments(level = 4.0))
        assertEquals(8000, TestTonePolicy.sampleCount)
        assertEquals(0.0, TestTonePolicy.sample(0), 0.0)
        var peak = 0.0
        for (index in 0 until TestTonePolicy.sampleCount) peak = maxOf(peak, Math.abs(TestTonePolicy.sample(index)))
        assertTrue(peak <= TestTonePolicy.amplitude + 0.0001)
    }

    @Test
    fun voiceOptionsKeepTheCurrentLanguageInOneOrder() {
        val voices = skip.lib.Array(listOf(
            VoiceOptionModel(id = "en-gb-x-rjs", name = "Serena", languageTag = "en-GB"),
            VoiceOptionModel(id = "fr-fr-x-vlf", name = "Amelie", languageTag = "fr_FR"),
            VoiceOptionModel(id = "en-au-x-a", name = "Samantha", languageTag = "EN_au"),
            VoiceOptionModel(id = "en-gb-x-rjs", name = "Serena", languageTag = "en-GB"),
        ))
        assertEquals(listOf("en-au-x-a", "en-gb-x-rjs"), VoicePreviewPolicy.options(voices, languageTag = "en-US").toList().map { it.id })
        assertTrue(VoicePreviewPolicy.isPreviewPlaying(activeMessageId = VoicePreviewPolicy.messageId))
    }

    @Test
    fun personalVoiceStaysHiddenWithoutTheCapability() {
        val presenter = SettingsPresenter(scope = SettingsScope.call, platform = SettingsPlatform.android, defaults = freshDefaults())
        presenter.apply(SettingsFixtureState.voiceUnavailable.inputs(callSession = 1))
        assertFalse(presenter.chat.canUsePersonalVoice)
        assertEquals(PersonalVoicePhase.unavailable, presenter.chat.personalVoice)
        assertEquals(SettingsReason.notInAppYet, presenter.chat.personalVoiceReason)
        presenter.startVoiceSample()
        assertEquals(0, presenter.voiceSampleCount)
    }

    @Test
    fun copyMapsEveryCaseToAResourceName() {
        val prefixes = listOf("set_", "sys_", "stg_", "ds_", "hst_", "ai_", "appearance_", "pm_")
        fun valid(name: String?) = name != null && prefixes.any { name.startsWith(it) }
        for (section in SettingsSection.allCases) {
            val name = SettingsCopy.sectionName(section)
            if (section == SettingsSection.plain) assertNull(name) else assertTrue(section.rawValue, valid(name))
        }
        for (row in SettingsRowID.allCases) assertTrue(row.rawValue, valid(SettingsCopy.rowName(row)))
        for (route in SettingsRoute.allCases) assertTrue(route.rawValue, valid(SettingsCopy.pageTitleName(route)))
        for (reason in SettingsReason.allCases) {
            val name = SettingsCopy.reasonName(reason)
            if (reason in listOf(SettingsReason.none, SettingsReason.guest, SettingsReason.notInAppYet)) assertNull(reason.rawValue, name)
            else assertTrue(reason.rawValue, valid(name))
        }
        for (kind in VoiceKind.allCases) assertTrue(valid(SettingsCopy.voiceKindName(kind)))
        for (label in ConnectionQualityLabel.allCases) assertTrue(valid(SettingsCopy.connectionName(label)))
        assertNull(SettingsCopy.micPhaseName(MicTestPhase.metering))
        assertEquals("set_mic_starting", SettingsCopy.micPhaseName(MicTestPhase.starting))
        assertEquals("set_saving", SettingsCopy.nameStatusName(NameSavePhase.saving))
        assertNull(SettingsCopy.nameStatusName(NameSavePhase.failed))
        assertEquals("set_signed_in_google", SettingsCopy.providerName("google"))
        assertNull(SettingsCopy.providerName("email"))
    }

    @Test
    fun liveNotesAskForTheListenerFirst() {
        assertEquals("ai_listens_with", AICopy.notesStepName(RoomAIUse.notes, listOf(RoomAIProvider.openai, RoomAIProvider.sarvam)))
        assertEquals("ai_writes_with", AICopy.notesStepName(RoomAIUse.notes, listOf(RoomAIProvider.openai, RoomAIProvider.anthropic)))
        assertNull(AICopy.notesStepName(RoomAIUse.voice, listOf(RoomAIProvider.openai)))
    }

    @Test
    fun listItemsPutAHeaderOverNamedGroupsAndADividerBetweenUnnamedOnes() {
        val caps = SettingsRowCapabilities.make(hostAlertSounds = true, messageNotifications = true)
        val host = layout(SettingsScope.call, attendee = false, host = true, platform = SettingsPlatform.android, caps = caps)
        val root = settingsListItems(host.sections(SettingsRoute.root).toList())
        assertEquals(2, root.count { it.kind == SettingsItemKind.Header })
        assertEquals(SettingsItemKind.Header, root.first().kind)
        assertTrue(root.none { it.kind == SettingsItemKind.Divider })
        val notifications = settingsListItems(host.sections(SettingsRoute.notifications).toList())
        assertTrue(notifications.all { it.kind == SettingsItemKind.Row })
        val general = settingsListItems(host.sections(SettingsRoute.general).toList())
        val divider = general.indexOfFirst { it.kind == SettingsItemKind.Divider }
        assertEquals(1, general.count { it.kind == SettingsItemKind.Divider })
        assertEquals(SettingsRowID.captionStyle, general[divider - 1].row)
        assertEquals(SettingsRowID.crashReports, general[divider + 1].row)
        for (items in listOf(root, notifications, general)) assertEquals(items.size, items.map { it.key }.toSet().size)
    }
}
