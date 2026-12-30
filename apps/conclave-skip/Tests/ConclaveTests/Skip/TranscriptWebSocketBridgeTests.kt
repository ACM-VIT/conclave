package conclave.module

import android.os.Looper
import java.io.DataInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Base64
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
@LooperMode(LooperMode.Mode.PAUSED)
class TranscriptWebSocketBridgeTests {
    private val server = ServerSocket(0, 50, InetAddress.getLoopbackAddress()).apply { soTimeout = 5_000 }
    private val url = "ws://127.0.0.1:${server.localPort}/notes"
    private val peers = mutableListOf<Peer>()
    private val clients = mutableListOf<Client>()

    private class Peer(private val socket: Socket) {
        private val input = DataInputStream(socket.getInputStream())

        init {
            socket.soTimeout = 5_000
            var key = ""
            while (true) {
                val line = readLine()
                if (line.isEmpty()) break
                if (line.startsWith("Sec-WebSocket-Key:", ignoreCase = true)) key = line.substringAfter(":").trim()
            }
            val digest = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray())
            write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: ${Base64.getEncoder().encodeToString(digest)}\r\n\r\n").toByteArray())
        }

        private fun readLine(): String {
            val line = StringBuilder()
            while (true) {
                val next = input.readByte().toInt().toChar()
                if (next == '\n') return line.toString().trimEnd('\r')
                line.append(next)
            }
        }

        private fun write(bytes: ByteArray) = socket.getOutputStream().run { write(bytes); flush() }

        fun say(text: String) = write(byteArrayOf(0x81.toByte(), text.length.toByte()) + text.toByteArray())

        fun awaitMessageRead() {
            write(byteArrayOf(0x89.toByte(), 0))
            assertEquals(10 to "", nextFrame())
        }

        fun hangUp() = socket.close()

        fun nextFrame(): Pair<Int, String> {
            val opcode = input.readUnsignedByte() and 0x0F
            val length = input.readUnsignedByte() and 0x7F
            val mask = ByteArray(4).also { input.readFully(it) }
            val body = ByteArray(length).also { input.readFully(it) }
            return opcode to String(ByteArray(length) { (body[it].toInt() xor mask[it % 4].toInt()).toByte() })
        }
    }

    private class Client {
        val events = mutableListOf<String>()
        val socket = TranscriptWebSocket().also { socket ->
            socket.onOpen = { events.add("open") }
            socket.onMessage = { events.add(it) }
            socket.onClosed = { events.add("closed") }
        }
    }

    private fun newClient() = Client().also { clients.add(it) }

    private fun acceptPeer() = Peer(server.accept()).also { peers.add(it) }

    private fun connect(): Pair<Client, Peer> {
        val client = newClient()
        client.socket.connect(urlString = url)
        val peer = acceptPeer()
        waitFor(client, listOf("open"))
        return client to peer
    }

    private fun waitFor(client: Client, expected: List<String>) {
        val deadline = System.nanoTime() + 5_000_000_000L
        while (client.events != expected && System.nanoTime() < deadline) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        assertEquals(expected, client.events)
    }

    @After fun hangUp() {
        clients.forEach { it.socket.close() }
        peers.forEach { it.hangUp() }
        server.close()
    }

    @Test fun closingBeforeTheUpgradeDisconnectsThePeer() {
        val client = newClient()
        client.socket.connect(urlString = url)
        server.accept().use { peer ->
            peer.soTimeout = 5_000
            val input = peer.getInputStream().bufferedReader()
            while (input.readLine()?.isNotEmpty() == true) {
            }

            client.socket.close()

            assertEquals("closing aborts the pending upgrade", -1, input.read())
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(emptyList<String>(), client.events)
    }

    @Test fun closingTheOldConnectionLeavesTheNewOneReceiving() {
        val (old, oldPeer) = connect()
        val (new, newPeer) = connect()

        oldPeer.say("queued")
        oldPeer.awaitMessageRead()
        old.socket.close()
        assertEquals("the old connection says goodbye", 8, oldPeer.nextFrame().first)
        oldPeer.say("late")

        newPeer.say("hello")
        waitFor(new, listOf("open", "hello"))
        new.socket.send("start")
        assertEquals(1 to "start", newPeer.nextFrame())
        assertEquals("a closed connection reports nothing more", listOf("open"), old.events)
    }

    @Test fun replacingAConnectionDropsItsQueuedMessage() {
        val (client, oldPeer) = connect()
        oldPeer.say("queued")
        oldPeer.awaitMessageRead()

        client.socket.connect(urlString = url)
        val newPeer = acceptPeer()
        waitFor(client, listOf("open", "open"))
        newPeer.say("hello")
        waitFor(client, listOf("open", "open", "hello"))
    }

    @Test fun eventsFromTheOldConnectionStayWithTheOldConnection() {
        val (old, oldPeer) = connect()
        val (new, newPeer) = connect()

        oldPeer.say("late")
        waitFor(old, listOf("open", "late"))
        oldPeer.hangUp()
        waitFor(old, listOf("open", "late", "closed"))

        newPeer.say("hello")
        waitFor(new, listOf("open", "hello"))
    }
}
