package conclave.module

import android.os.Looper
import io.socket.client.Ack
import io.socket.emitter.Emitter
import java.io.BufferedInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class SocketLineTests {
    @Test fun aLostLineIsReportedOnceAndTheLibraryDoesNotReconnect() {
        RestartedSfu().use { sfu ->
            val manager = SocketIOManager()
            val lost = CompletableFuture<Boolean>()
            val losses = AtomicInteger()
            manager.onDisconnected = {
                losses.incrementAndGet()
                lost.complete(manager.isConnected)
            }
            try {
                onMain { manager.connect(SfuOpening(url = sfu.url, directURL = null, token = "token")) }
                sfu.restart.countDown()
                assertFalse(lost.get(12, TimeUnit.SECONDS))
                assertFalse(sfu.openedAgain.await(3, TimeUnit.SECONDS))
                assertEquals(1, losses.get())
            } finally {
                manager.disconnect()
            }
        }
    }

    @Test fun onlyASocketOpenedBeforeThePressSaysItIsEarly() {
        for (isEarly in listOf(true, false)) {
            RestartedSfu().use { sfu ->
                val route = SfuRoute(url = sfu.url, isDirect = false, isWebSocketOnly = false, headStartMilliseconds = 0)
                val link = SfuLink(route = route, token = "token", isEarly = isEarly)
                try {
                    onMain { link.opened() }
                    assertEquals(isEarly, sfu.greetings.single().contains(EARLY))
                    assertTrue(sfu.greetings.single().contains("token"))
                } finally {
                    link.close()
                }
            }
        }
    }

    @Test fun aLineThatClosesWhileItIsHandedOverIsNotConnected() {
        val manager = SocketIOManager()
        val route = SfuRoute(url = "http://127.0.0.1:1", isDirect = false, isWebSocketOnly = false, headStartMilliseconds = 0)
        val link = SfuLink(route = route, token = "token", isEarly = true)
        set(link, "socket", LineSocket())
        set(link, "isOpen", true)
        manager.adopt(link)
        assertFalse(manager.isConnected)
    }

    @Test fun anAnswerReadAfterTheLineWasDroppedIsNotAJoin() {
        val manager = SocketIOManager()
        val socket = LineSocket()
        socket.onAsked = { answer ->
            answer.call(JSONObject("""{"rtpCapabilities":{},"existingProducers":[],"status":"joined","roomId":"room-a"}"""))
            manager.disconnect()
        }
        set(manager, "socket", socket)
        val joined = runCatching { onMain { manager.joinRoom(roomId = "room-a", sessionId = "session", displayName = "Ana") } }
        assertTrue(joined.exceptionOrNull()?.message.orEmpty().contains("Socket changed"))
    }

    private fun set(owner: Any, name: String, value: Any) {
        owner.javaClass.getDeclaredField(name).apply { isAccessible = true }.set(owner, value)
    }

    private class LineSocket : io.socket.client.Socket(null, "/", null) {
        var onAsked: ((Ack) -> Unit)? = null
        private var isOpen = true

        override fun connected(): Boolean {
            if (!isOpen) return false
            isOpen = false
            listeners(EVENT_DISCONNECT).forEach { it.call("transport close") }
            return true
        }

        override fun disconnect(): io.socket.client.Socket = this

        override fun emit(event: String?, vararg args: Any?): Emitter {
            (args.lastOrNull() as? Ack)?.let { onAsked?.invoke(it) }
            return this
        }
    }

    private fun onMain(action: suspend () -> Unit) {
        val result = CoroutineScope(Dispatchers.Main).async { action() }
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!result.isCompleted) {
            assertTrue(System.nanoTime() < deadline)
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(2)
        }
        result.getCompletionExceptionOrNull()?.let { throw it }
    }

    private companion object {
        const val EARLY = "\"early\":true"
    }

    private class RestartedSfu : AutoCloseable {
        private val server = ServerSocket(0, 20, InetAddress.getLoopbackAddress())
        private val greeted = CountDownLatch(1)
        private val welcomed = AtomicInteger()
        private val opened = AtomicInteger()
        val restart = CountDownLatch(1)
        val openedAgain = CountDownLatch(1)
        val greetings = CopyOnWriteArrayList<String>()
        val url = "http://127.0.0.1:${server.localPort}"

        init {
            thread(isDaemon = true) {
                while (!server.isClosed) {
                    val peer = runCatching { server.accept() }.getOrNull() ?: break
                    thread(isDaemon = true) { runCatching { peer.use(::answer) } }
                }
            }
        }

        private fun answer(peer: Socket) {
            val input = BufferedInputStream(peer.getInputStream())
            val request = input.line()
            var length = 0
            while (true) {
                val header = input.line()
                if (header.isEmpty()) break
                if (header.startsWith("Content-Length:", ignoreCase = true)) length = header.substringAfter(":").trim().toInt()
            }
            val sent = ByteArray(length) { input.read().toByte() }.toString(Charsets.UTF_8)
            val (status, body) = when {
                request.contains("transport=websocket") -> 404 to ""
                !request.contains("sid=") -> open()
                request.startsWith("POST") -> {
                    if (sent.startsWith("40")) greetings.add(sent)
                    greeted.countDown()
                    200 to "ok"
                }
                else -> { greeted.await(5, TimeUnit.SECONDS); poll() }
            }
            val bytes = body.toByteArray()
            peer.getOutputStream().apply {
                write("HTTP/1.1 $status X\r\nContent-Type: text/plain\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
                write(bytes)
                flush()
            }
        }

        private fun open(): Pair<Int, String> {
            if (opened.incrementAndGet() > 1) openedAgain.countDown()
            return 200 to """0{"sid":"seat","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}"""
        }

        private fun poll(): Pair<Int, String> {
            if (welcomed.getAndIncrement() == 0) return 200 to """40{"sid":"seat"}"""
            restart.await(20, TimeUnit.SECONDS)
            return 400 to ""
        }

        private fun BufferedInputStream.line(): String = buildString {
            while (true) {
                when (val byte = read()) {
                    -1, 10 -> break
                    13 -> Unit
                    else -> append(byte.toChar())
                }
            }
        }

        override fun close() {
            restart.countDown()
            server.close()
        }
    }
}
