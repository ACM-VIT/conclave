package conclave.module

import io.socket.client.Ack
import io.socket.client.Socket
import io.socket.emitter.Emitter
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class JoinTransportsWireTests {
    private class Wire(private val answers: Map<String, String>) : Socket(null, "/", null) {
        val sent = mutableMapOf<String, JSONObject>()

        override fun emit(event: String?, vararg args: Any?): Emitter {
            val answer = answers[event] ?: return this
            sent[event!!] = args.first() as JSONObject
            (args.last() as Ack).call(JSONObject(answer))
            return this
        }
    }

    private fun manager(wire: Wire) = SocketIOManager().also { manager ->
        SocketIOManager::class.java.getDeclaredField("socket").apply { isAccessible = true }.set(manager, wire)
        SocketIOManager::class.java.getDeclaredField("isConnected").apply { isAccessible = true }.set(manager, true)
    }

    private fun transport(id: String, extra: String = "") =
        """{"id":"$id","iceParameters":{"usernameFragment":"u","password":"p","iceLite":true},"iceCandidates":[],"dtlsParameters":{"role":"auto","fingerprints":[{"algorithm":"sha-256","value":"AA"}]}$extra}"""

    private suspend fun join(manager: SocketIOManager, asks: JoinTransportsRequest?) =
        manager.joinRoom(roomId = "room", sessionId = "session", displayName = null, transports = asks)

    @Test fun theJoinAsksForTransportsAndReadsThemFromTheAnswer() = runBlocking {
        val reserved = ""","producerIds":{"audio":"mic-id","video":"camera-id"}"""
        val wire = Wire(mapOf("joinRoom" to
            """{"status":"joined","roomId":"room","transports":{"producer":${transport("send", reserved)},"consumer":${transport("receive")}}}"""))

        val joined = join(manager(wire), JoinTransportsRequest(producer = true, consumer = true))

        val asked = wire.sent.getValue("joinRoom").getJSONObject("transports")
        assertTrue(asked.getBoolean("producer") && asked.getBoolean("consumer"))
        assertEquals("send", joined.transports?.producer?.id)
        assertEquals("mic-id", joined.transports?.producer?.producerIds?.audio)
        assertEquals("camera-id", joined.transports?.producer?.producerIds?.video)
        assertEquals("receive", joined.transports?.consumer?.id)
        assertNull(joined.transports?.consumer?.producerIds)
    }

    @Test fun anAnswerWithoutTransportsStillJoins() = runBlocking {
        val wire = Wire(mapOf("joinRoom" to """{"status":"joined","roomId":"room","transports":{"producer":{"id":7}}}"""))

        val joined = join(manager(wire), null)

        assertFalse(wire.sent.getValue("joinRoom").has("transports"))
        assertEquals("joined", joined.status)
        assertNull(joined.transports)
    }

    @Test fun aReservedIdIsSentOnlyWhenThereIsOne() = runBlocking {
        val wire = Wire(mapOf("produce" to """{"producerId":"mic-id"}"""))
        val manager = manager(wire)

        assertEquals("mic-id", manager.produceRaw("send", "audio", "{}", ProducerType.webcam, false, reservedProducerId = "mic-id"))
        assertEquals("mic-id", wire.sent.getValue("produce").getString("producerId"))
        manager.produceRaw("send", "audio", "{}", ProducerType.webcam, false)
        assertFalse(wire.sent.getValue("produce").has("producerId"))
    }
}
