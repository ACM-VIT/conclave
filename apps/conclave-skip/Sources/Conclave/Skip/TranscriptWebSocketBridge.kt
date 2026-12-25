package conclave.module

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

private val transcriptClient = OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(0, TimeUnit.MILLISECONDS)
    .pingInterval(20, TimeUnit.SECONDS)
    .build()

class TranscriptWebSocketBridge(url: String, private val onEvent: (String, String?) -> Unit) {

    @Volatile
    private var isClosed = false

    private val webSocket: WebSocket

    init {
        val httpUrl = url
            .replaceFirst("wss://", "https://")
            .replaceFirst("ws://", "http://")

        val request = Request.Builder().url(httpUrl).build()
        webSocket = transcriptClient.newWebSocket(request, object : WebSocketListener() {

            override fun onOpen(ws: WebSocket, response: Response) {
                emit("open", null)
            }

            override fun onMessage(ws: WebSocket, text: String) {
                emit("message", text)
            }

            override fun onClosing(ws: WebSocket, code: Int, reason: String) {
                ws.close(1000, null)
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                emit("closed", reason)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                emit("error", t.localizedMessage ?: t.toString())
            }
        })
    }

    private fun emit(event: String, payload: String?) {
        if (!isClosed) {
            onEvent(event, payload)
        }
    }

    fun send(text: String) {
        webSocket.send(text)
    }

    fun close() {
        isClosed = true
        webSocket.close(1000, null)
    }
}
