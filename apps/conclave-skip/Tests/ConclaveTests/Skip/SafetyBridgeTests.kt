package conclave.module

import android.os.Looper
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import io.socket.client.Ack
import io.socket.client.Socket
import io.socket.emitter.Emitter
import java.net.ServerSocket
import java.time.Duration
import java.util.Collections
import kotlin.concurrent.thread
import kotlinx.coroutines.CompletableDeferred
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

    private fun setConnected(manager: SocketIOManager, isConnected: Boolean) =
        SocketIOManager::class.java.getDeclaredField("isConnected").apply { isAccessible = true }.set(manager, isConnected)

    private fun connect(answers: Map<String, JSONObject>): Pair<SocketIOManager, Wire> {
        val manager = SocketIOManager()
        val wire = Wire(answers)
        SocketIOManager::class.java.getDeclaredField("socket").apply { isAccessible = true }.set(manager, wire)
        setConnected(manager, true)
        SocketIOManager::class.java.getDeclaredMethod("registerEventHandlers", Socket::class.java).apply { isAccessible = true }
            .invoke(manager, wire)
        return manager to wire
    }

    private val priya = ReportTarget.participant(userId = "u-priya", name = "Priya N.")
    private val message = ReportTarget.message(messageId = "s-1", senderId = "u-priya", senderName = "Priya N.")

    @Test fun aReportNamesOnlyTheTargetOnTheWire() = runBlocking {
        val (manager, wire) = connect(mapOf("report:submit" to JSONObject().put("ok", true)))
        assertTrue(manager.submitReport(ReportPolicy.request(target = message, reason = ReportReason.sexual, details = "  bad \n")).isSent)
        val sent = wire.requests["report:submit"]!!
        assertEquals(setOf("target", "reason", "details"), sent.keys().asSequence().toSet())
        assertEquals("sexual", sent.getString("reason"))
        assertEquals("bad", sent.getString("details"))
        assertEquals(mapOf("kind" to "message", "messageId" to "s-1"),
            sent.getJSONObject("target").let { target -> target.keys().asSequence().associateWith { target.getString(it) } })

        assertTrue(manager.submitReport(ReportPolicy.request(target = priya, reason = ReportReason.hate, details = " ")).isSent)
        val bare = wire.requests["report:submit"]!!
        assertEquals(setOf("target", "reason"), bare.keys().asSequence().toSet())
        assertEquals("u-priya", bare.getJSONObject("target").getString("userId"))
        assertFalse(bare.getJSONObject("target").has("messageId"))
    }

    @Test fun aReportWithoutAConnectionFailsAtOnceAndIsNotSentLater() = runBlocking {
        val (manager, wire) = connect(mapOf("report:submit" to JSONObject().put("ok", true)))
        setConnected(manager, false)
        val request = ReportPolicy.request(target = priya, reason = ReportReason.hate, details = "")
        assertTrue(runCatching { manager.submitReport(request) }.isFailure)
        assertTrue(wire.requests.isEmpty())
    }

    @Test fun aLateAnswerCannotTouchTheNextReport() {
        val answers = mutableListOf<CompletableDeferred<ReportSubmitResponse>>()
        val report = ReportPresenter()
        report.submit = { CompletableDeferred<ReportSubmitResponse>().also { answers.add(it) }.await() }
        fun send(target: ReportTarget) {
            report.present(target, host = ReportHost.people)
            report.choose(ReportReason.hate)
            report.send()
        }
        send(priya)
        waitFor("the first report is on its way") { answers.size == 1 }
        report.reset()
        send(message)
        waitFor("the second report is on its way") { answers.size == 2 }
        answers[0].complete(ReportSubmitResponse.sent)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))
        assertEquals(ReportPhase.sending, report.phase)
        answers[1].complete(ReportSubmitResponse.failed)
        waitFor("the second report has its own answer") { report.phase == ReportPhase.failed }
    }

    @Test fun anErrorAnswerIsNeverASentReport() = runBlocking {
        val (manager, _) = connect(mapOf("report:submit" to JSONObject().put("error", "Mail is down")))
        val answer = manager.submitReport(ReportPolicy.request(target = priya, reason = ReportReason.spam, details = ""))
        assertFalse(answer.isSent)
        assertEquals("[saf_report_failed]", reportFailureOf(context, answer.waitMinutes))
    }

    @Test fun aLimitedReportSaysWhenToTryAgain() = runBlocking {
        for ((wait, minutes) in listOf(0.0 to 1, 60_000.0 to 1, 90_001.0 to 2, 3_600_000.0 to 60)) {
            val (manager, _) = connect(mapOf("report:submit" to JSONObject().put("error", "Too many reports.").put("retryAfterMs", wait)))
            val answer = manager.submitReport(ReportPolicy.request(target = priya, reason = ReportReason.spam, details = ""))
            assertFalse(answer.isSent)
            assertEquals(minutes, answer.waitMinutes)
            assertEquals(if (minutes == 1) "[saf_report_wait_minute]" else "[saf_report_wait_minutes]",
                reportFailureOf(context, answer.waitMinutes))
        }
    }

    @Test fun aRecapIsPostedOnlyWhenTheServerSaysSo() = runBlocking {
        val packet = ConclaveAssistantRelayPacket(id = "conclave-recap-1", roomId = "r", channelId = "c", requesterUserId = "me",
            questionMessageId = "q", content = "We ship on Monday.", done = true, timestamp = 1.0, expiresAt = 2.0, signature = "s")
        for (success in listOf(true, false)) {
            val (manager, wire) = connect(mapOf("conclaveAnswer" to JSONObject().put("success", success)))
            assertEquals(success, manager.postConclaveAnswer(packet))
            val sent = wire.requests["conclaveAnswer"]!!
            assertEquals(listOf("conclave-recap-1", "We ship on Monday.", "true"), listOf("id", "content", "done").map { sent.getString(it) })
        }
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
        store.forgetAll()
        assertFalse(store.hasAccepted(AIConsentKind.assistant, providers = skip.lib.Array(listOf("OpenAI"))))
    }

    private class WorkerSocket : TranscriptWebSocket() {
        val messages = mutableListOf<JSONObject>()
        val sent get() = messages.map { it.getString("type") }

        override fun connect(urlString: String) { onOpen?.invoke() }
        override fun send(text: String) { messages.add(JSONObject(text)) }
        override fun close() {}

        fun session(status: String, startedAt: Long? = null, requestId: String? = null) {
            val session = JSONObject().put("status", status).put("transcriptModel", "gpt-live-transcribe").put("qaModel", "gpt-5.6-terra")
                .put("controller", JSONObject().put("userId", "me").put("displayName", "Me"))
                .put("startedAt", startedAt ?: JSONObject.NULL).put("requestId", requestId)
            onMessage?.invoke(JSONObject().put("type", "snapshot").put("session", session).toString())
        }

        fun accept(companies: List<String>, startedAt: Long) {
            onMessage?.invoke(JSONObject().put("type", "consent.accepted").put("companies", JSONArray(companies))
                .put("notesStartedAt", startedAt).toString())
        }

        fun refuse(request: String, id: String, companies: List<String>, startedAt: Long? = null) {
            onMessage?.invoke(JSONObject().put("type", "consent.required").put("code", "ai_consent_required")
                .put("request", request).put("requestId", id).put("companies", JSONArray(companies))
                .put("notesStartedAt", startedAt ?: JSONObject.NULL).toString())
        }
    }

    private class AssistantServer(private val answers: List<Pair<Int, String>>) : AutoCloseable {
        private val socket = ServerSocket(0)
        val requests: MutableList<Pair<String, JSONObject>> = Collections.synchronizedList(mutableListOf())
        val url = URL(string = "http://127.0.0.1:${socket.localPort}")

        init {
            thread(isDaemon = true) {
                for ((status, body) in answers) {
                    val client = runCatching { socket.accept() }.getOrNull() ?: return@thread
                    client.use {
                        val input = it.getInputStream().buffered()
                        val head = StringBuilder()
                        while (!head.endsWith("\r\n\r\n")) head.append(input.read().toChar())
                        val headers = head.lines().associate { line -> line.substringBefore(":").lowercase() to line.substringAfter(": ", "") }
                        val sent = String(ByteArray(headers["content-length"]!!.toInt()) { input.read().toByte() })
                        requests.add(headers["authorization"]!! to JSONObject(sent))
                        it.getOutputStream().write(("HTTP/1.1 $status X\r\nContent-Type: text/event-stream\r\n" +
                            "Content-Length: ${body.toByteArray().size}\r\nConnection: close\r\n\r\n$body").toByteArray())
                    }
                }
            }
        }

        override fun close() = socket.close()
    }

    private fun companies(message: JSONObject): Set<String> {
        val list = message.getJSONArray("agreedCompanies")
        return (0 until list.length()).map { list.getString(it) }.toSet()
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

    private inner class Notes {
        val consent = AIConsentPresenter(defaults = IsolatedDefaults.make())
        val state = TranscriptState()
        val sockets = mutableListOf<WorkerSocket>()
        val wire: Wire
        val service: TranscriptService

        init {
            val token = JSONObject().put("roomId", "room-a").put("workerUrl", "http://127.0.0.1:9").put("token", "t")
                .put("capabilities", JSONObject().put("start", true).put("takeover", true).put("stop", true).put("ask", true))
            val (manager, wire) = connect(mapOf("transcript:getToken" to token))
            this.wire = wire
            manager.onRoomAIChanged = { consent.applyRoom(it) }
            service = TranscriptService(state = state, socketManager = manager, consent = consent)
            service.makeSocket = { WorkerSocket().also { sockets.add(it) } }
            MainScope().launch { service.open() }
            waitFor("the notes service is connected") { sockets.size == 1 }
        }

        fun yes() = consent.accept(id = consent.prompt!!.id)
    }

    private fun agreed(notes: Notes): Set<String> =
        notes.consent.agreedLiveNotes(startedAt = notes.state.sessionStartedAtMillis).toList().toSet()

    @Test fun aRefusalByTheNotesServiceAsksAgainAndRepeatsTheSameRequest() {
        val notes = Notes()
        val worker = notes.sockets[0]
        notes.wire.push("ai:changed", room())
        notes.service.startTranscription()
        notes.yes()
        val start = worker.messages.single()
        assertEquals(setOf("openai"), companies(start))
        worker.refuse("session.start", start.getString("requestId"), listOf("anthropic", "sarvam"))
        assertEquals("idle", notes.state.sessionStatus)
        assertEquals(listOf("Anthropic", "Sarvam"), notes.consent.prompt!!.providers.toList())
        notes.yes()
        assertEquals(listOf("session.start", "session.start"), worker.sent)
        assertEquals(setOf("openai", "sarvam", "anthropic"), companies(worker.messages.last()))
        assertFalse(start.has("notesStartedAt"))
        assertTrue("no notes were running", worker.messages.last().isNull("notesStartedAt") && worker.messages.last().has("notesStartedAt"))
        val startedAt = 1_766_500_000_123L
        worker.accept(listOf("openai", "sarvam", "anthropic"), startedAt)
        worker.session("live", startedAt = startedAt)
        assertEquals("the accepted start is remembered", setOf("OpenAI", "Sarvam", "Anthropic"), agreed(notes))

        notes.service.ask("What did we decide?")
        notes.yes()
        val question = worker.messages.last()
        val id = question.getString("id")
        worker.refuse("qa.ask", id, listOf("anthropic"), startedAt)
        assertEquals(listOf(id), notes.state.unsentQuestionIds.toList())
        notes.yes()
        assertEquals("the same notes", startedAt, worker.messages.last().getLong("notesStartedAt"))
        assertEquals(listOf(id, "What did we decide?"), worker.messages.last().let { listOf(it.getString("id"), it.getString("question")) })
        assertEquals(setOf("openai", "anthropic"), companies(worker.messages.last()))
        assertTrue(notes.state.unsentQuestionIds.toList().isEmpty())
        worker.refuse("qa.ask", id, listOf("anthropic"), startedAt)
        assertNull("another yes to the same company solves nothing", notes.consent.prompt)
        assertEquals(AIConsentRefusal.unsolvedMessage, notes.state.qaMessages.toList().last().error)

        notes.service.ask("Who owns the deck?")
        worker.refuse("qa.ask", worker.messages.last().getString("id"), listOf("sarvam"), startedAt)
        assertEquals(listOf("Sarvam"), notes.consent.prompt!!.providers.toList())
        val sent = worker.sent.size
        worker.session("live", startedAt = startedAt + 99_000)
        assertNull("the question was about other notes", notes.consent.prompt)
        assertEquals(sent, worker.sent.size)
        assertTrue("nobody agreed to the new notes", agreed(notes).isEmpty())
    }

    @Test fun stoppedNotesKeepTheirWordsUntilOtherNotesStart() {
        val notes = Notes()
        val worker = notes.sockets[0]
        val transcript = TranscriptPresenter(aiConsent = notes.consent)
        transcript.bind(state = notes.state)
        val firstNotes = 1_766_500_000_000L
        val laterNotes = firstNotes + 900_000L
        fun segment(id: String, sequence: Int, text: String) = JSONObject().put("itemId", id).put("sequence", sequence)
            .put("speakerUserId", "avery").put("speakerDisplayName", "Avery").put("text", text).put("startMs", firstNotes).put("isFinal", true)
        fun send(type: String, fields: JSONObject.() -> Unit) = worker.onMessage?.invoke(JSONObject().put("type", type).apply(fields).toString())
        fun session(status: String, startedAt: Long?) = JSONObject().put("status", status).put("transcriptModel", "gpt-live-transcribe")
            .put("qaModel", "gpt-5.6-terra").put("controller", JSONObject.NULL).put("startedAt", startedAt ?: JSONObject.NULL)
        fun minutes(summary: String) = JSONObject().put("summary", summary).put("updatedAt", 5)
        fun snapshot(status: String, startedAt: Long?, segments: List<JSONObject>, summary: String) = send("snapshot") {
            put("session", session(status, startedAt)).put("segments", JSONArray(segments)).put("partials", JSONArray())
                .put("minutes", minutes(summary)).put("minutesStatus", "idle")
        }
        fun shown() = transcript.feed.rowIds.toList().map { transcript.feed.row(it).text }
        val labels = TranscriptExportLabels(title = "T", summary = "Summary", topics = "", decisions = "", actionItems = "",
            openQuestions = "", followUps = "", transcript = "Transcript", speaker = "Speaker")

        snapshot("idle", null, emptyList(), "")
        assertEquals(TranscriptBody.startCard, transcript.snapshot.body)
        snapshot("live", firstNotes, listOf(segment("a", 4, "Ship on Friday.")), "The team ships on Friday.")
        send("segment.delta") {
            put("delta", JSONObject().put("itemId", "b").put("sequence", 5).put("text", "And the deck").put("startMs", firstNotes)
                .put("speaker", JSONObject().put("userId", "avery").put("displayName", "Avery")))
        }
        snapshot("idle", null, emptyList(), "")
        assertEquals(LiveNotesPhase.ended, transcript.snapshot.phase)
        assertEquals(TranscriptBody.content, transcript.snapshot.body)
        assertEquals(listOf(TranscriptTab.transcript, TranscriptTab.minutes), transcript.snapshot.tabs.toList())
        assertEquals(listOf("Ship on Friday. And the deck"), shown())
        assertEquals("The team ships on Friday.", transcript.minutes.summary)
        val file = transcript.exportFile(labels = labels, timeLabel = { _ -> "10:41" })
        assertTrue(file.content.contains("- 10:41 Avery: And the deck") && file.content.contains("The team ships on Friday."))
        assertFalse(AskRowPolicy.offersRetry(AskRowState.error, phase = transcript.snapshot.phase))
        send("segment.final") { put("segment", segment("late", 6, "Too late.")) }
        assertEquals(listOf("Ship on Friday. And the deck"), shown())

        send("session.state") { put("session", session("starting", laterNotes)) }
        assertTrue(shown().isEmpty())
        assertFalse(transcript.snapshot.hasContent)
        send("segment.final") { put("segment", segment("a", 1, "A new topic.")) }
        assertEquals(listOf("A new topic."), shown())
        assertFalse(transcript.minutes.hasContent)
    }

    @Test fun theServersKeysLetNotesStartAndStartAgainAfterTheyEnd() {
        val notes = Notes()
        val worker = notes.sockets[0]
        val transcript = TranscriptPresenter(aiConsent = notes.consent)
        notes.state.setRelay(RelayAvailability.available)
        transcript.bind(state = notes.state)
        transcript.onCommand = { command ->
            notes.service.startTranscription(options = command.options)
            true
        }
        fun start() = transcript.start(options = TranscriptKeyPolicy.options(picked = TranscriptProvider.openAI, assistantModel = "gpt-5.6-terra",
            keys = transcript.snapshot.keys, typed = TranscriptTypedKeys.none))
        fun key(source: Any) = JSONObject().put("source", source)
        fun ready() = TranscriptKeyPolicy.hasRequiredKeys(picked = TranscriptProvider.openAI, keys = transcript.snapshot.keys,
            typed = TranscriptTypedKeys.none)
        fun session(status: String) = worker.onMessage?.invoke(JSONObject().put("type", "snapshot")
            .put("session", JSONObject().put("status", status).put("transcriptModel", "gpt-live-transcribe").put("qaModel", "gpt-5.6-terra"))
            .put("globalOpenAiKeyAvailable", false)
            .put("globalProviderKeysAvailable", JSONObject().put("openai", false).put("anthropic", false).put("sarvam", false)).toString())

        session("idle")
        assertEquals("the room's settings are not here yet", KeyCoverage.unknown, transcript.snapshot.coverage)
        assertFalse(transcript.snapshot.needsProviderKey)
        notes.wire.push("ai:changed", JSONObject().put("openai", key(JSONObject.NULL)).put("sarvam", key("deployment")))
        assertEquals(KeyCoverage.needsKeys, transcript.snapshot.coverage)
        assertFalse(ready())
        notes.wire.push("ai:changed", JSONObject().put("openai", key("deployment")).put("sarvam", key(JSONObject.NULL)))
        assertEquals(KeyCoverage.covered, transcript.snapshot.coverage)
        assertTrue(ready())
        start()
        notes.yes()
        assertEquals(listOf("session.start"), worker.sent)

        session("live")
        session("idle")
        assertEquals(LiveNotesPhase.ended, transcript.snapshot.phase)
        assertTrue(ready())
        assertTrue(start())
        assertEquals(listOf("session.start", "session.start"), worker.sent)
        assertTrue("no key goes along", worker.messages.none { it.has("apiKey") || it.has("assistantApiKey") })
        session("live")
        session("idle")

        notes.wire.push("ai:changed", room(captions = "saaras:v3").put("sarvam", key("room")).put("openai", key(JSONObject.NULL)))
        assertEquals("the room's caption model decides", KeyCoverage.sarvamNeedsOpenAI, transcript.snapshot.coverage)
        assertEquals("sarvam", transcript.snapshot.keys.provider(picked = TranscriptProvider.openAI).rawValue)

        val typed = TranscriptTypedKeys.none.typing("sk-host", provider = TranscriptProvider.openAI)
        notes.wire.push("ai:changed", room(captions = "saaras:v3").put("sarvam", key(JSONObject.NULL)).put("openai", key("room")))
        assertFalse("an OpenAI key is no key for Sarvam", TranscriptKeyPolicy.hasRequiredKeys(picked = TranscriptProvider.openAI,
            keys = transcript.snapshot.keys, typed = typed))
        assertNull(TranscriptKeyPolicy.options(picked = TranscriptProvider.openAI, assistantModel = "gpt-5.6-terra",
            keys = transcript.snapshot.keys, typed = typed).apiKey)
    }

    @Test fun aRefusedQuestionIsRepeatedWithANewPermitAfterAYes() {
        val refusal = JSONObject().put("code", "ai_consent_required").put("error", "Agree first.")
            .put("companies", JSONArray(listOf("anthropic"))).toString()
        val answer = "data: {\"type\":\"delta\",\"delta\":\"Done.\"}\n\ndata: {\"type\":\"done\"}\n\n"
        AssistantServer(listOf(403 to refusal, 200 to answer)).use { server ->
            val consent = AIConsentPresenter(defaults = IsolatedDefaults.make())
            val (manager, wire) = connect(emptyMap())
            manager.onRoomAIChanged = { consent.applyRoom(it) }
            wire.push("ai:changed", room())
            var permits = 0
            var outcome: Result<NativeConclaveAssistantResult>? = null
            MainScope().launch {
                outcome = runCatching {
                    NativeConclaveAssistantService.ask(answerId = "a", question = "What now?", history = skip.lib.Array(emptyList()),
                        consent = consent, authorize = { permits += 1; "permit-$permits" }, baseURL = server.url) { }
                }
            }
            waitFor("the person is asked first") { consent.prompt != null }
            assertEquals(0, permits)
            consent.accept(id = consent.prompt!!.id)
            waitFor("the server names another company") { consent.prompt != null }
            assertEquals(listOf("Anthropic"), consent.prompt!!.providers.toList())
            consent.accept(id = consent.prompt!!.id)
            waitFor("the question is answered") { outcome != null }
            assertEquals("Done.", outcome!!.getOrThrow().content)
            assertEquals(listOf("Bearer permit-1", "Bearer permit-2"), server.requests.map { it.first })
            assertEquals(listOf(setOf("openai"), setOf("openai", "anthropic")), server.requests.map { companies(it.second) })
            assertEquals(listOf("What now?", "What now?"), server.requests.map { it.second.getString("question") })
        }
    }

    @Test fun notesNeedTheRoomSettingsAndAYesForEveryCompanyAlsoAfterAReconnect() {
        val notes = Notes()
        val (consent, state, sockets) = Triple(notes.consent, notes.state, notes.sockets)
        val (service, wire) = notes.service to notes.wire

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
        sockets[1].session("takeover_needed", requestId = "somebody-else")
        assertNull("only the notes this phone started are taken over by itself", consent.prompt)
        sockets[1].session("takeover_needed", requestId = sockets[0].messages.single().getString("requestId"))
        assertTrue(sockets[1].sent.isEmpty())
        assertEquals(listOf("Sarvam", "OpenAI"), consent.prompt!!.providers.toList())
        consent.accept(id = consent.prompt!!.id)
        assertEquals(listOf("session.takeover"), sockets[1].sent)
    }

    @Test fun aTapInTheNotesPanelEndsWithThePanelOrAfterTenSeconds() {
        val earlier = Notes()
        earlier.wire.push("ai:changed", room())
        earlier.service.startTranscription()
        earlier.yes()
        for (ending in listOf("settings", "panel", "time")) {
            val notes = Notes()
            val worker = notes.sockets[0]
            notes.wire.push("ai:changed", room())
            worker.session("paused", startedAt = 1L)
            val sent = worker.sent.size
            notes.consent.openHost = { AIConsentHost.transcript }
            val waits = mutableListOf<Double>()
            notes.consent.sleep = { millis ->
                waits.add(millis)
                if (ending != "time") kotlinx.coroutines.delay(60_000)
            }
            notes.consent.roomConnectionLost()
            notes.service.resumeTranscription()
            notes.service.refreshMinutes()
            waitFor("both taps are timed") { waits == listOf(10_000.0, 10_000.0) }
            if (ending == "panel") notes.consent.hostDidClose(AIConsentHost.transcript)
            shadowOf(Looper.getMainLooper()).idle()
            notes.wire.push("ai:changed", room())
            assertEquals(ending, if (ending == "settings") listOf("session.resume", "minutes.refresh") else emptyList<String>(),
                worker.sent.drop(sent))
        }
    }

    @Test fun aQuestionThatOutwaitsTheRoomSettingsFailsAndIsNotSentLater() {
        val (manager, wire) = connect(emptyMap())
        val consent = AIConsentPresenter(defaults = IsolatedDefaults.make())
        manager.onRoomAIChanged = { consent.applyRoom(it) }
        val waits = mutableListOf<Double>()
        consent.sleep = { millis -> waits.add(millis) }
        var permits = 0
        var outcome: Result<Any>? = null
        MainScope().launch {
            outcome = runCatching {
                NativeConclaveAssistantService.ask(answerId = "a", question = "What now?", history = skip.lib.Array(emptyList()),
                    consent = consent, authorize = { permits += 1; "permit" }, baseURL = URL(string = "http://127.0.0.1:9")) { }
            }
        }
        waitFor("the question fails") { outcome != null }
        assertTrue("the row offers another try", outcome!!.exceptionOrNull() is NativeConclaveAssistantError)
        assertEquals(listOf(10_000.0), waits)
        wire.push("ai:changed", room())
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(consent.prompt)
        assertEquals(0, permits)
    }

    @Test fun aQuestionWaitsForTheRoomSettingsAndStopsAtANo() {
        val (manager, wire) = connect(emptyMap())
        val consent = AIConsentPresenter(defaults = IsolatedDefaults.make())
        manager.onRoomAIChanged = { consent.applyRoom(it) }
        var outcome: Result<Any>? = null
        MainScope().launch {
            outcome = runCatching {
                NativeConclaveAssistantService.ask(answerId = "a", question = "What now?", history = skip.lib.Array(emptyList()),
                    consent = consent, authorize = { "permit" }, baseURL = URL(string = "http://127.0.0.1:9")) { }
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
        assertTrue(outcome!!.exceptionOrNull() is AssistantQuestionDropped)
    }

    @Test fun theLiveNotesNoticeWaitsForAnAnswerAndShowsOnce() {
        val center = MeetingNoticeCenter(platform = NoticePlatform.android)
        fun inputs(providers: String) = StageNoticeInputs.make(callSession = 1,
            localUserId = "you", isHost = true, pendingUserIds = skip.lib.Array(listOf("w1")), pendingFirstName = "Sam",
            liveNotesProviders = providers)
        center.applyState(inputs("Sarvam,OpenAI"), nowMillis = 0.0)
        assertEquals("a waiting guest and the notice are shown together", NoticeKind.knock, center.banner?.kind)
        val notice = center.aiNotice!!
        assertEquals(NoticeKind.liveNotesStarted, notice.kind)
        assertEquals(listOf("ok", "leave"), notice.actions.toList().map { it.id })
        assertTrue(notice.needsAnswer)
        assertFalse(notice.hasCloseButton)
        assertFalse(center.expireIfDue(nowMillis = 3_600_000.0))
        center.dismiss(id = notice.id, nowMillis = 3_600_001.0)
        assertNull(center.aiNotice)
        center.applyState(inputs(""), nowMillis = 3_600_002.0)
        center.applyState(inputs("Sarvam,OpenAI"), nowMillis = 3_600_003.0)
        assertNull(center.aiNotice)
        center.applyState(inputs("Sarvam"), nowMillis = 3_600_004.0)
        assertNull("a company that leaves is not news", center.aiNotice)
        center.applyState(inputs("Sarvam,Anthropic"), nowMillis = 3_600_005.0)
        assertEquals("Sarvam,Anthropic", center.aiNotice?.detail)
        assertEquals(NoticeKind.knock, center.banner?.kind)
    }

    @Test fun whoeverStartedTheNotesHearsOnlyAboutCompaniesOthersAdd() {
        val center = MeetingNoticeCenter(platform = NoticePlatform.android)
        fun mine(providers: String) = StageNoticeInputs.make(callSession = 1, localUserId = "you",
            liveNotesProviders = providers, agreedLiveNotesProviders = "Sarvam,OpenAI")
        center.applyState(mine("Sarvam,OpenAI"), nowMillis = 0.0)
        assertNull(center.aiNotice)
        center.applyState(mine("Sarvam,Anthropic,OpenAI"), nowMillis = 1.0)
        assertEquals("Sarvam,Anthropic,OpenAI", center.aiNotice?.detail)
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
