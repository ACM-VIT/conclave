package conclave.module

import android.os.Looper
import io.socket.client.Ack
import io.socket.client.Socket
import io.socket.emitter.Emitter
import java.time.Duration
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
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

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class AIConsentUsesBridgeTests {
    private class Wire(private val answer: (String, JSONObject) -> JSONObject) : Socket(null, "/", null) {
        val requests = mutableListOf<Pair<String, JSONObject>>()

        override fun emit(event: String?, vararg args: Any?): Emitter {
            val request = args.firstOrNull() as? JSONObject ?: JSONObject()
            requests.add(event!! to request)
            (args.last() as Ack).call(answer(event, request))
            return this
        }

        fun push(event: String, packet: JSONObject) {
            for (listener in listeners(event)) listener.call(packet)
        }
    }

    private fun connect(answer: (String, JSONObject) -> JSONObject): Pair<SocketIOManager, Wire> {
        val manager = SocketIOManager()
        val wire = Wire(answer)
        SocketIOManager::class.java.getDeclaredField("socket").apply { isAccessible = true }.set(manager, wire)
        SocketIOManager::class.java.getDeclaredField("isConnected").apply { isAccessible = true }.set(manager, true)
        SocketIOManager::class.java.getDeclaredField("activeRoomAliases").apply { isAccessible = true }.set(manager, setOf("room-a"))
        SocketIOManager::class.java.getDeclaredMethod("registerEventHandlers", Socket::class.java).apply { isAccessible = true }
            .invoke(manager, wire)
        return manager to wire
    }

    private fun agreed(request: JSONObject): List<String> {
        val list = request.getJSONArray("agreedCompanies")
        return (0 until list.length()).map { list.getString(it) }
    }

    private fun refusal(companies: List<String>) = JSONObject().put("code", "ai_consent_required").put("companies", JSONArray(companies))

    private fun waitFor(what: String, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 5_000
        while (!condition() && System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
            Thread.sleep(2)
        }
        assertTrue(what, condition())
    }

    @Test fun aTopicGameStartsAfterOneYesForEveryNamedCompany() {
        val defaults = IsolatedDefaults.make()
        for (accepted in listOf(false, true)) {
            AIConsentStore(defaults = defaults).forgetAll()
            val consent = AIConsentPresenter(defaults = defaults)
            val (manager, wire) = connect { _, request ->
                if (agreed(request).isEmpty()) refusal(listOf("openai", "cloudflare")).put("success", false)
                else JSONObject().put("success", true).put("gameId", "trivia")
            }
            var outcome: Result<GameActionResponse?>? = null
            MainScope().launch {
                outcome = runCatching {
                    consent.whenAgreed(AIConsentKind.gameQuestions) { companies ->
                        manager.startGame(gameId = "trivia", options = null, agreed = companies)
                    }
                }
            }
            waitFor("the person is asked") { consent.prompt != null }
            assertEquals(listOf("OpenAI", "Cloudflare"), consent.prompt!!.providers.toList())
            if (accepted) consent.accept(id = consent.prompt!!.id) else consent.cancel(id = consent.prompt!!.id)
            waitFor("the start ends") { outcome != null }
            assertEquals(if (accepted) true else null, outcome!!.getOrThrow()?.success)
            assertEquals(if (accepted) listOf(emptyList(), listOf("openai", "cloudflare")) else listOf(emptyList<String>()),
                wire.requests.map { agreed(it.second) })
        }
    }

    @Test fun longShotIsJudgedByTheCompaniesThisPlayerAgreedToInThisGame() = runBlocking {
        val (manager, wire) = connect { _, _ -> JSONObject().put("success", true) }
        val states = mutableListOf<GamePublicState>()
        manager.onGameState = { states.add(it) }
        fun state(phase: String, instance: String) = JSONObject().put("gameId", "long-shot").put("name", "Long Shot").put("phase", phase)
            .put("finished", false).put("players", JSONArray().put(JSONObject().put("id", "me").put("name", "Me")))
            .put("instanceId", instance).put("answersGoTo", "cloudflare")
        wire.push("game:state", state("lobby", "game-1"))
        assertEquals(listOf("game-1", "cloudflare"), states.single().let { listOf(it.instanceId, it.answersGoTo) })

        val consent = AIConsentPresenter(defaults = IsolatedDefaults.make())
        val answers = GameAnswersConsent(consent = consent)
        var listedOnly = false
        answers.onListedOnlyChanged = { listedOnly = it }
        fun inputs(phase: String, instance: String) = GameStageInputs.make(isActive = true, gameId = "long-shot", phase = phase,
            players = skip.lib.Array(listOf(GamePlayerInput(id = "me", name = "Me"))), selfId = "me", instanceId = instance,
            answersGoTo = "cloudflare")
        answers.apply(inputs("lobby", "game-1"))
        assertEquals(AIConsentKind.gameAnswers, consent.prompt!!.kind)
        answers.apply(inputs("prompt", "game-1"))
        assertNull("the clock runs", consent.prompt)
        assertFalse(listedOnly)
        answers.apply(inputs("reveal", "game-1"))
        consent.cancel(id = consent.prompt!!.id)
        assertTrue(listedOnly)
        answers.apply(inputs("lobby", "game-2"))
        assertFalse(listedOnly)
        consent.accept(id = consent.prompt!!.id)
        for (instance in listOf("game-1", "game-2")) {
            manager.sendGameMove(gameId = "long-shot", type = "answer", payload = null,
                agreed = consent.answersCompanies(instanceId = instance))
        }
        assertEquals(listOf(emptyList(), listOf("cloudflare")), wire.requests.map { agreed(it.second) })
    }

    @Test fun anImageUploadIsRefusedUntilOpenAIIsAgreed() = runBlocking {
        val (manager, _) = connect { _, request ->
            if (agreed(request).isEmpty()) refusal(listOf("openai"))
            else JSONObject().put("token", "t").put("uploadUrl", "http://127.0.0.1:9/chat-images").put("maxBytes", 6_291_456)
        }
        val refused = runCatching { manager.authorizeChatImageUpload(agreed = skip.lib.Array(emptyList())) }.exceptionOrNull()
        assertEquals(listOf(AICompany.openai), (refused as AIConsentRequired).companies.toList())
        assertEquals("t", manager.authorizeChatImageUpload(agreed = refused.companies).token)
    }

    @Test fun everyUseHasItsOwnWordsAndButtons() {
        val context = RuntimeEnvironment.getApplication()
        fun words(kind: AIConsentKind): List<String> {
            val prompt = AIConsentPrompt(id = 1, kind = kind, host = AIConsentHost.stage, providers = skip.lib.Array(listOf("OpenAI")))
            return listOf(aiConsentTitleOf(context, kind), aiConsentMessageOf(context, prompt), aiConsentConfirmOf(context, kind),
                aiConsentDeclineOf(context, kind))
        }
        assertEquals(listOf("[saf_consent_questions_title]", "[saf_consent_questions]", "[saf_continue]", "[ds_cancel]"),
            words(AIConsentKind.gameQuestions))
        assertEquals(listOf("[saf_consent_answers_title]", "[saf_consent_answers]", "[saf_continue]", "[saf_play_without]"),
            words(AIConsentKind.gameAnswers))
        assertEquals(listOf("[saf_consent_image_title]", "[saf_consent_image]", "[ds_send]", "[ds_cancel]"), words(AIConsentKind.chatImages))
    }

    @Test fun theAssistantNoticeStaysUntilOKOrUntilItLeaves() {
        val center = MeetingNoticeCenter(platform = NoticePlatform.android)
        val session = VoiceAssistantSeat.session("person_7f3c#agent-session-1")!!
        fun inputs(untold: String, isAttendee: Boolean = false) = StageNoticeInputs.make(callSession = 1, isAttendee = isAttendee,
            localUserId = "you", liveNotesProviders = "Sarvam", untoldAssistants = untold)
        center.applyState(inputs(session), nowMillis = 0.0)
        assertEquals(listOf("ok", "leave"), center.assistantNotice!!.actions.toList().map { it.id })
        assertEquals("both notices are shown", NoticeKind.liveNotesStarted, center.aiNotice?.kind)
        center.applyState(inputs(""), nowMillis = 1.0)
        assertNull(center.assistantNotice)
        center.applyState(inputs(session, isAttendee = true), nowMillis = 2.0)
        assertNull(center.assistantNotice)
        assertNull(VoiceAssistantSeat.session("person_7f3c#a1"))
        assertEquals("a copied session is told once", listOf(session),
            VoiceAssistantSeat.sessions(skip.lib.Array(listOf("person_7f3c#agent-session-1", "person_eve#agent-session-1", "person_ann#a1"))).toList())
    }
}
