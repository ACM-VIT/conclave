package conclave.module

import android.os.Looper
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
class SocketRefusalTests {
    @Test fun aTokenRefusedAfterARestartAsksForAFreshOneAtOnce() {
        RestartedSfu().use { sfu ->
            val manager = SocketIOManager()
            val askedAfterRefusal = CompletableFuture<Boolean>()
            val asked = AtomicInteger()
            manager.onReconnectFailed = {
                asked.incrementAndGet()
                askedAfterRefusal.complete(sfu.refused.count == 0L)
            }
            try {
                onMain { manager.connect(SfuOpening(url = sfu.url, directURL = null, token = "token-from-before")) }
                sfu.restart.countDown()
                assertTrue(askedAfterRefusal.get(12, TimeUnit.SECONDS))
                assertEquals(1, sfu.unavailableAnswers.get())
                assertEquals(1, asked.get())
            } finally {
                manager.disconnect()
            }
        }
    }

    @Test fun aSocketOpenedBeforeThePressReconnectsAsAnOrdinaryOne() {
        RestartedSfu().use { sfu ->
            val manager = SocketIOManager()
            val refused = CompletableFuture<Boolean>()
            manager.onReconnectFailed = { refused.complete(true) }
            try {
                val route = SfuRoute(url = sfu.url, isDirect = false, isWebSocketOnly = false, headStartMilliseconds = 0)
                val link = SfuLink(route = route, token = "token-from-before", isEarly = true)
                onMain { link.opened() }
                assertTrue(sfu.greetings.single().contains(EARLY))
                manager.adopt(link)
                sfu.restart.countDown()
                assertTrue(refused.get(12, TimeUnit.SECONDS))
                assertEquals(2, sfu.greetings.size)
                assertFalse(sfu.greetings.last().contains(EARLY))
                assertTrue(sfu.greetings.last().contains("token-from-before"))
            } finally {
                manager.disconnect()
            }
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
        private val greeted = mapOf("before" to CountDownLatch(1), "after" to CountDownLatch(1))
        private val welcomed = AtomicInteger()
        private val opened = AtomicInteger()
        private val closed = CountDownLatch(1)
        val restart = CountDownLatch(1)
        val refused = CountDownLatch(1)
        val unavailableAnswers = AtomicInteger()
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
            val session = Regex("sid=(\\w+)").find(request)?.groupValues?.get(1)
            val (status, body) = when {
                request.contains("transport=websocket") -> 404 to ""
                session == null -> open()
                request.startsWith("POST") -> {
                    if (sent.startsWith("40")) greetings.add(sent)
                    greeted.getValue(session).countDown()
                    200 to "ok"
                }
                else -> { greeted.getValue(session).await(5, TimeUnit.SECONDS); poll(session) }
            }
            val bytes = body.toByteArray()
            peer.getOutputStream().apply {
                write("HTTP/1.1 $status X\r\nContent-Type: text/plain\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
                write(bytes)
                flush()
            }
        }

        private fun open(): Pair<Int, String> = when (opened.incrementAndGet()) {
            1 -> 200 to handshake("before")
            2 -> { unavailableAnswers.incrementAndGet(); 503 to "" }
            else -> 200 to handshake("after")
        }

        private fun handshake(session: String) =
            """0{"sid":"$session","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}"""

        private fun poll(session: String): Pair<Int, String> {
            if (session == "after" && refused.count == 1L) {
                refused.countDown()
                return 200 to """44{"message":"Authentication error"}"""
            }
            if (session == "before" && welcomed.getAndIncrement() == 0) return 200 to """40{"sid":"seat"}"""
            (if (session == "before") restart else closed).await(20, TimeUnit.SECONDS)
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
            closed.countDown()
            server.close()
        }
    }
}
