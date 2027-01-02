package conclave.module

import io.socket.client.Ack
import io.socket.client.Socket
import io.socket.emitter.Emitter
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import skip.lib.ErrorException

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class ErrorSentenceTests {
    private class Wire(private val answer: JSONObject = JSONObject()) : Socket(null, "/", null) {
        override fun emit(event: String?, vararg args: Any?): Emitter {
            (args.last() as? Ack)?.call(answer)
            return this
        }

        fun receive(event: String, packet: JSONObject) {
            for (listener in listeners(event)) listener.call(packet)
        }
    }

    private fun managerOn(wire: Wire): SocketIOManager {
        val manager = SocketIOManager()
        SocketIOManager::class.java.getDeclaredField("socket").apply { isAccessible = true }.set(manager, wire)
        SocketIOManager::class.java.getDeclaredMethod("registerEventHandlers", Socket::class.java)
            .apply { isAccessible = true }.invoke(manager, wire)
        return manager
    }

    @Test fun anErrorIsShownAsItsSentenceWithoutTheClassItWasThrownAs() {
        val sentence = "You are not allowed to join this meeting."
        assertEquals(sentence, JoinRefusal(message = sentence, endNotice = null).sentence)
        assertEquals(sentence, SfuConnectionError(message = sentence, isRefusal = true).sentence)
        assertEquals(sentence, NativeConclaveAssistantService.presentationMessage(for_ = NativeConclaveAssistantError(message = sentence, requiresApiKey = false)))
        assertEquals(sentence, ErrorException(sentence).sentence)
        assertEquals("no route", ErrorException(java.net.ConnectException("no route")).sentence)
        assertEquals("", ErrorException(IllegalStateException()).sentence)
    }

    @Test fun aRemovedPersonWhoTriesAgainReadsOnlyWhatTheServerSaid() {
        val sentence = "You are not allowed to join this meeting."
        val manager = managerOn(Wire(JSONObject().put("error", sentence)))
        runBlocking {
            try {
                manager.joinRoom(roomId = "abc-mnop-xyz", sessionId = "session", displayName = null)
                fail("the refusal did not reach the app")
            } catch (refusal: JoinRefusal) {
                val shown = MeetingErrorClassifier.classify(refusal, context = MeetingErrorContext.join)
                assertEquals(sentence, shown.serverText)
                assertEquals(sentence, MeetingErrorLegacyCopy.message(shown))
            }
        }
    }

    @Test fun aShareTakenOverByAnotherPersonArrivesWithTheirName() {
        val wire = Wire(JSONObject().put("status", "joined").put("roomId", "abc-mnop-xyz"))
        val manager = managerOn(wire)
        val lost = mutableListOf<AdminMediaEnforcedNotification>()
        manager.onAdminMediaEnforced = { lost.add(it) }
        runBlocking { manager.joinRoom(roomId = "abc-mnop-xyz", sessionId = "session", displayName = null) }
        val share = JSONObject().put("producerId", "p1").put("kind", "video").put("type", "screen")
        val packet = JSONObject().put("roomId", "abc-mnop-xyz").put("userId", "you").put("producers", JSONArray().put(share))
        wire.receive(SfuServerEvent.adminMediaEnforced.rawValue, packet)
        wire.receive(SfuServerEvent.adminMediaEnforced.rawValue, packet.put("replacedBy", JSONObject().put("userId", "amara").put("displayName", "Amara")))
        assertNull(lost[0].replacedBy)
        assertEquals(PresenterName(userId = "amara", displayName = "Amara"), lost[1].replacedBy)
        assertEquals(listOf(StageEventKind.hostStoppedShare, StageEventKind.presenterReplaced),
            lost.map { MeetingNoticePolicy.events(forEnforcedMedia = it).first()!!.kind })
    }
}
