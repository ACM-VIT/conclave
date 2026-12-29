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

class TranscriptWebSocketBridge(url: String, onEvent: (String, String?) -> Unit) {

    private enum class State { CONNECTING, OPEN, CLOSED }

    private val lock = Any()
    private var state = State.CONNECTING
    private var eventCallback: ((String, String?) -> Unit)? = onEvent
    private val webSocket: WebSocket

    init {
        val httpUrl = url
            .replaceFirst("wss://", "https://")
            .replaceFirst("ws://", "http://")

        val request = Request.Builder().url(httpUrl).build()
        webSocket = transcriptClient.newWebSocket(request, object : WebSocketListener() {

            override fun onOpen(ws: WebSocket, response: Response) {
                val callback = synchronized(lock) {
                    if (state == State.CLOSED) {
                        null
                    } else {
                        state = State.OPEN
                        eventCallback
                    }
                }
                if (callback == null) {
                    ws.cancel()
                    return
                }
                callback("open", null)
            }

            override fun onMessage(ws: WebSocket, text: String) {
                val callback = synchronized(lock) { eventCallback }
                callback?.invoke("message", text)
            }

            override fun onClosing(ws: WebSocket, code: Int, reason: String) {
                ws.close(1000, null)
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                finish("closed", reason)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                finish("error", t.localizedMessage ?: t.toString())
            }
        })
    }

    private fun finish(event: String, payload: String) {
        val callback = synchronized(lock) {
            state = State.CLOSED
            eventCallback.also { eventCallback = null }
        }
        callback?.invoke(event, payload)
    }

    fun send(text: String) {
        webSocket.send(text)
    }

    fun close() {
        val wasOpen = synchronized(lock) {
            if (state == State.CLOSED) return
            val opened = state == State.OPEN
            state = State.CLOSED
            eventCallback = null
            opened
        }
        if (wasOpen) {
            webSocket.close(1000, null)
        } else {
            webSocket.cancel()
        }
    }
}
