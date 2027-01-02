package conclave.module

import java.io.DataInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okio.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class NewLineClientTests {
    @Test fun aQuestionDoesNotJoinTheConnectionOfOneThatHangs() {
        SilentHttp2Server(expected = 2).use { server ->
            val first = ask(AndroidNativeHttpClient.newLineClient(), server.url)
            assertTrue(server.firstQuestion.await(5, TimeUnit.SECONDS))
            val second = ask(AndroidNativeHttpClient.newLineClient(), server.url)
            server.allOpened.await(5, TimeUnit.SECONDS)
            assertEquals(2, server.opened.get())
            first.cancel()
            second.cancel()
        }
    }

    private fun ask(client: OkHttpClient, url: String): Call {
        val call = client.newBuilder().protocols(listOf(Protocol.H2_PRIOR_KNOWLEDGE)).build()
            .newCall(Request.Builder().url(url).build())
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = Unit
            override fun onResponse(call: Call, response: Response) = response.close()
        })
        return call
    }

    private class SilentHttp2Server(expected: Int) : AutoCloseable {
        private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val url = "http://127.0.0.1:${server.localPort}/"
        val opened = AtomicInteger()
        val allOpened = CountDownLatch(expected)
        val firstQuestion = CountDownLatch(1)

        init {
            thread(isDaemon = true) {
                runCatching {
                    while (true) {
                        val socket = server.accept()
                        opened.incrementAndGet()
                        allOpened.countDown()
                        thread(isDaemon = true) { runCatching { listen(DataInputStream(socket.getInputStream()), socket.getOutputStream()) } }
                    }
                }
            }
        }

        private fun listen(input: DataInputStream, output: java.io.OutputStream) {
            input.readFully(ByteArray(PREFACE_BYTES))
            output.write(byteArrayOf(0, 0, 0, SETTINGS_FRAME, 0, 0, 0, 0, 0))
            output.flush()
            while (true) {
                val header = ByteArray(FRAME_HEADER_BYTES).also(input::readFully)
                val length = (header[0].toInt() and 0xff shl 16) or (header[1].toInt() and 0xff shl 8) or (header[2].toInt() and 0xff)
                input.readFully(ByteArray(length))
                if (header[3] == HEADERS_FRAME) firstQuestion.countDown()
            }
        }

        override fun close() = server.close()
    }

    private companion object {
        const val PREFACE_BYTES = 24
        const val FRAME_HEADER_BYTES = 9
        const val HEADERS_FRAME: Byte = 1
        const val SETTINGS_FRAME: Byte = 4
    }
}
