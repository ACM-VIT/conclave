package conclave.module

import java.io.BufferedInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.Assert.assertEquals
import org.junit.Test

class SfuWebSocketFactoryTests {
    @Test fun acknowledgesServerCloseAndDeliversCloseWithoutWaitingForTcpEof() {
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            server.soTimeout = 5_000
            val closed = CompletableFuture<Int>()
            val socket = SfuWebSocketFactory.newWebSocket(
                Request.Builder().url("ws://127.0.0.1:${server.localPort}/socket.io/").build(),
                object : WebSocketListener() {
                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                        closed.complete(code)
                    }
                },
            )
            try {
                server.accept().use { peer ->
                    peer.soTimeout = 5_000
                    val input = BufferedInputStream(peer.getInputStream())
                    val output = peer.getOutputStream()
                    val headers = generateSequence { input.readHeaderLine() }.takeWhile { it.isNotEmpty() }.toList()
                    val key = headers.first { it.startsWith("Sec-WebSocket-Key:", ignoreCase = true) }
                        .substringAfter(":").trim()
                    val digest = MessageDigest.getInstance("SHA-1")
                        .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray())
                    val accept = Base64.getEncoder().encodeToString(digest)
                    output.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n" +
                        "Connection: Upgrade\r\nSec-WebSocket-Accept: $accept\r\n\r\n").toByteArray())
                    output.write(byteArrayOf(0x88.toByte(), 0))
                    output.flush()

                    assertEquals(0x88, input.read())
                    assertEquals(1005, closed.get(5, TimeUnit.SECONDS))
                }
            } finally {
                socket.cancel()
            }
        }
    }

    private fun BufferedInputStream.readHeaderLine(): String = buildString {
        while (true) {
            when (val byte = read()) {
                -1 -> error("Connection closed during the WebSocket handshake")
                10 -> break
                13 -> Unit
                else -> append(byte.toChar())
            }
        }
    }
}
