package conclave.module

import android.os.Looper
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import io.socket.client.Ack
import io.socket.client.Socket
import io.socket.emitter.Emitter
import java.time.Duration
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import skip.foundation.URL

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class SafetyBridgeTests {
    private val context = RuntimeEnvironment.getApplication()

    private class Wire(private val answers: Map<String, JSONObject>) : Socket(null, "/", null) {
        val requests = mutableMapOf<String, JSONObject>()

        override fun emit(event: String?, vararg args: Any?): Emitter {
            val answer = answers[event] ?: return this
            (args.firstOrNull() as? JSONObject)?.let { requests[event!!] = it }
            (args.last() as Ack).call(answer)
            return this
        }

        fun push(event: String, packet: JSONObject) {
            for (listener in listeners(event)) listener.call(packet)
        }
    }

    private fun connect(answers: Map<String, JSONObject>): Pair<SocketIOManager, Wire> {
        val manager = SocketIOManager()
        val wire = Wire(answers)
        SocketIOManager::class.java.getDeclaredField("socket").apply { isAccessible = true }.set(manager, wire)
        SocketIOManager::class.java.getDeclaredMethod("registerEventHandlers", Socket::class.java).apply { isAccessible = true }
            .invoke(manager, wire)
        return manager to wire
    }

    private val priya = ReportTarget.participant(userId = "u-priya", name = "Priya N.")
    private val message = ReportTarget.message(messageId = "s-1", senderId = "u-priya", senderName = "Priya N.")

    @Test fun aReportNamesOnlyTheTargetOnTheWire() = runBlocking {
        val (manager, wire) = connect(mapOf("report:submit" to JSONObject().put("ok", true)))
        assertTrue(manager.submitReport(ReportPolicy.request(target = message, reason = ReportReason.sexual, details = "  bad \n")))
        val sent = wire.requests["report:submit"]!!
        assertEquals(setOf("target", "reason", "details"), sent.keys().asSequence().toSet())
        assertEquals("sexual", sent.getString("reason"))
        assertEquals("bad", sent.getString("details"))
        assertEquals(mapOf("kind" to "message", "messageId" to "s-1"),
            sent.getJSONObject("target").let { target -> target.keys().asSequence().associateWith { target.getString(it) } })

        assertTrue(manager.submitReport(ReportPolicy.request(target = priya, reason = ReportReason.hate, details = " ")))
        val bare = wire.requests["report:submit"]!!
        assertEquals(setOf("target", "reason"), bare.keys().asSequence().toSet())
        assertEquals("u-priya", bare.getJSONObject("target").getString("userId"))
        assertFalse(bare.getJSONObject("target").has("messageId"))
    }

    @Test fun anErrorAnswerIsNeverASentReport() = runBlocking {
        val (manager, _) = connect(mapOf("report:submit" to JSONObject().put("error", "Mail is down")))
        val sent = try {
            manager.submitReport(ReportPolicy.request(target = priya, reason = ReportReason.spam, details = ""))
        } catch (_: Throwable) {
            false
        }
        assertFalse(sent)
    }

    @Test fun theRoomsModelsNameTheProvidersOnJoinAndOnChange() = runBlocking {
        val claude = JSONObject().put("model", "claude-opus-5-5").put("enabled", true)
        val state = JSONObject().put("assistantModel", "claude-opus-5-5").put("features", JSONObject()
            .put("assistant", JSONObject.NULL).put("minutes", claude).put("questions", JSONObject.NULL)
            .put("transcription", JSONObject().put("model", "saaras:v3").put("enabled", true)))
        val (manager, wire) = connect(mapOf("ai:settings" to JSONObject().put("state", state)))
        val seen = mutableListOf<RoomAIState>()
        manager.onRoomAIChanged = { seen.add(it) }
        val joined = manager.getRoomAIState()
        assertEquals(listOf("Sarvam", "Anthropic", "OpenAI"),
            AIProviderPolicy.startingLiveNotes(room = joined,
                options = TranscriptStartOptions(transcriptModel = "gpt-4o-transcribe", qaModel = "gpt-5.4-mini")).toList())
        assertEquals(listOf("OpenAI", "Anthropic"),
            AIProviderPolicy.liveNotes(room = joined, transcriptModel = "gpt-4o-transcribe", qaModel = "gpt-5.4-mini").toList())
        assertEquals(listOf("Anthropic"), AIProviderPolicy.assistant(room = joined).toList())
        wire.push("ai:changed", JSONObject().put("assistantModel", "gpt-5.4-mini").put("features", JSONObject.NULL))
        assertEquals(listOf("OpenAI"), AIProviderPolicy.assistant(room = seen.single()).toList())
    }

    @Test fun detailsStopAtTheServerLimitWithoutSplittingACharacter() {
        assertEquals("a".repeat(1_000), ReportPolicy.clampedDetails("a".repeat(1_200)))
        assertEquals("a".repeat(999), ReportPolicy.clampedDetails("a".repeat(999) + "😀b"))
        assertEquals("a".repeat(998) + "😀", ReportPolicy.clampedDetails("a".repeat(998) + "😀b"))
        assertEquals("short", ReportPolicy.clampedDetails("short"))
    }

    @Test fun everyProviderIsNamedInAReadableList() {
        assertEquals("OpenAI", aiProviderNamesOf(context, listOf("OpenAI")))
        assertEquals("Sarvam and Anthropic", aiProviderNamesOf(context, listOf("Sarvam", "Anthropic")))
        assertEquals("Sarvam, OpenAI, and Anthropic",
            aiProviderNamesOf(context, AIProviderPolicy.decoded("Sarvam,OpenAI,Anthropic").toList()))
    }

    @Test fun aConsentIsRememberedForEachProvider() {
        val defaults = IsolatedDefaults.make()
        val store = AIConsentStore(defaults = defaults)
        store.accept(AIConsentKind.assistant, providers = skip.lib.Array(listOf("OpenAI")))
        assertTrue(store.hasAccepted(AIConsentKind.assistant, providers = skip.lib.Array(listOf("OpenAI"))))
        assertFalse(store.hasAccepted(AIConsentKind.assistant, providers = skip.lib.Array(listOf("Anthropic"))))
    }

    private class WorkerSocket : TranscriptWebSocket() {
        val sent = mutableListOf<String>()

        override fun connect(urlString: String) { onOpen?.invoke() }
        override fun send(text: String) { sent.add(JSONObject(text).getString("type")) }
        override fun close() {}

        fun session(status: String) {
            val session = JSONObject().put("status", status).put("transcriptModel", "gpt-live-transcribe").put("qaModel", "gpt-5.6-terra")
                .put("controller", JSONObject().put("userId", "me").put("displayName", "Me"))
            onMessage?.invoke(JSONObject().put("type", "snapshot").put("session", session).toString())
        }
    }

    private fun room(captions: String = "gpt-live-transcribe", text: String = "gpt-5.6-terra"): JSONObject {
        fun feature(model: String) = JSONObject().put("model", model).put("enabled", true)
        return JSONObject().put("features", JSONObject().put("transcription", feature(captions)).put("minutes", feature(text))
            .put("questions", feature(text)).put("assistant", feature(text)))
    }

    private fun waitFor(what: String, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 5_000
        while (!condition() && System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
            Thread.sleep(2)
        }
        assertTrue(what, condition())
    }

    @Test fun notesNeedTheRoomSettingsAndAYesForEveryCompanyAlsoAfterAReconnect() {
        val token = JSONObject().put("roomId", "room-a").put("workerUrl", "http://127.0.0.1:9").put("token", "t")
            .put("capabilities", JSONObject().put("start", true).put("takeover", true).put("stop", true).put("ask", true))
        val (manager, wire) = connect(mapOf("transcript:getToken" to token))
        val consent = AIConsentPresenter(defaults = IsolatedDefaults.make())
        manager.onRoomAIChanged = { consent.applyRoom(it) }
        val state = TranscriptState()
        val sockets = mutableListOf<WorkerSocket>()
        val service = TranscriptService(state = state, socketManager = manager, consent = consent)
        service.makeSocket = { WorkerSocket().also { sockets.add(it) } }
        MainScope().launch { service.open() }
        waitFor("the notes service is connected") { sockets.size == 1 }

        service.startTranscription()
        assertNull("nobody knows the company yet", consent.prompt)
        wire.push("ai:changed", room())
        assertEquals(listOf("OpenAI"), consent.prompt!!.providers.toList())
        assertTrue(sockets[0].sent.isEmpty())
        consent.accept(id = consent.prompt!!.id)
        assertEquals(listOf("session.start"), sockets[0].sent)
        sockets[0].session("live")

        sockets[0].onClosed?.invoke("gone")
        wire.push("ai:changed", room(captions = "saaras:v3"))
        waitFor("the notes service is connected again") { sockets.size == 2 }
        assertEquals("the server did not say that the notes ended", "gpt-live-transcribe", state.captionModelInUse)
        sockets[1].session("takeover_needed")
        assertTrue(sockets[1].sent.isEmpty())
        assertEquals(listOf("Sarvam", "OpenAI"), consent.prompt!!.providers.toList())
        consent.accept(id = consent.prompt!!.id)
        assertEquals(listOf("session.takeover"), sockets[1].sent)
    }

    @Test fun aQuestionWaitsForTheRoomSettingsAndStopsAtANo() {
        val (manager, wire) = connect(emptyMap())
        val consent = AIConsentPresenter(defaults = IsolatedDefaults.make())
        manager.onRoomAIChanged = { consent.applyRoom(it) }
        var outcome: Result<Any>? = null
        MainScope().launch {
            outcome = runCatching {
                NativeConclaveAssistantService.ask(answerId = "a", question = "What now?", relayToken = "relay",
                    history = skip.lib.Array(emptyList()), consent = consent, baseURL = URL(string = "http://127.0.0.1:9")) { }
            }
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(consent.prompt)
        assertNull(outcome)
        wire.push("ai:changed", room(text = "claude-opus-5-5"))
        waitFor("the person is asked") { consent.prompt != null }
        assertEquals(listOf("Anthropic"), consent.prompt!!.providers.toList())
        consent.cancel(id = consent.prompt!!.id)
        waitFor("the question ends") { outcome != null }
        assertTrue(outcome!!.exceptionOrNull() is AIConsentRefused)
    }

    @Test fun theLiveNotesNoticeWaitsForAnAnswerAndShowsOnce() {
        val center = MeetingNoticeCenter(platform = NoticePlatform.android)
        fun inputs(providers: String) = StageNoticeInputs.make(callSession = 1,
            localUserId = "you", isScreenSharing = true, liveNotesProviders = providers)
        center.applyState(inputs("Sarvam,OpenAI"), nowMillis = 0.0)
        val notice = center.banner!!
        assertEquals(NoticeKind.liveNotesStarted, notice.kind)
        assertEquals(listOf("ok", "leave"), notice.actions.toList().map { it.id })
        assertTrue(notice.needsAnswer)
        assertFalse(notice.hasCloseButton)
        assertFalse(center.expireIfDue(nowMillis = 3_600_000.0))
        center.dismiss(id = notice.id, nowMillis = 3_600_001.0)
        assertEquals(NoticeKind.sharing, center.banner?.kind)
        center.applyState(inputs(""), nowMillis = 3_600_002.0)
        center.applyState(inputs("Sarvam,OpenAI"), nowMillis = 3_600_003.0)
        assertEquals(NoticeKind.sharing, center.banner?.kind)
        center.applyState(inputs("Sarvam"), nowMillis = 3_600_004.0)
        assertEquals("a company that leaves is not news", NoticeKind.sharing, center.banner?.kind)
        center.applyState(inputs("Sarvam,Anthropic"), nowMillis = 3_600_005.0)
        assertEquals("Sarvam,Anthropic", center.banner?.detail)
    }

    @Test fun whoeverStartedTheNotesHearsOnlyAboutCompaniesOthersAdd() {
        val center = MeetingNoticeCenter(platform = NoticePlatform.android)
        fun mine(providers: String) = StageNoticeInputs.make(callSession = 1, localUserId = "you",
            liveNotesProviders = providers, agreedLiveNotesProviders = "Sarvam,OpenAI")
        center.applyState(mine("Sarvam,OpenAI"), nowMillis = 0.0)
        assertNull(center.banner)
        center.applyState(mine("Sarvam,Anthropic,OpenAI"), nowMillis = 1.0)
        assertEquals("Sarvam,Anthropic,OpenAI", center.banner?.detail)
    }

    @Test fun theAgreementLineLinksBothDocuments() {
        val opened = mutableListOf<String>()
        val text = "By joining, you agree to the Terms and Privacy Policy."
        val line = legalAgreementText(text, "Terms", "Privacy Policy", SpanStyle()) { opened.add(it) }
        assertEquals(text, line.text)
        val links = line.getLinkAnnotations(0, line.length)
        assertEquals(listOf("Terms", "Privacy Policy"), links.map { line.text.substring(it.start, it.end) })
        assertEquals(listOf("https://conclave.acmvit.in/terms", "https://conclave.acmvit.in/privacy"),
            links.map { (it.item as LinkAnnotation.Url).url })
        for (link in links) link.item.linkInteractionListener?.onClick(link.item)
        assertEquals(listOf("https://conclave.acmvit.in/terms", "https://conclave.acmvit.in/privacy"), opened)
        assertNull(LegalLinks.agreement(lobbyIntent = LobbyIntent.promotion))
        assertEquals(LegalAgreement.starting, LegalLinks.agreement(lobbyIntent = LobbyIntent.newMeeting))
    }
}
