package conclave.module

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString

internal object SfuWebSocketFactory : WebSocket.Factory {
    private val client = OkHttpClient()

    override fun newWebSocket(request: Request, listener: WebSocketListener): WebSocket =
        client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) =
                listener.onOpen(webSocket, response)

            override fun onMessage(webSocket: WebSocket, text: String) =
                listener.onMessage(webSocket, text)

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) =
                listener.onMessage(webSocket, bytes)

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                listener.onClosing(webSocket, code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) =
                listener.onClosed(webSocket, code, reason)

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
                listener.onFailure(webSocket, t, response)
        })
}
