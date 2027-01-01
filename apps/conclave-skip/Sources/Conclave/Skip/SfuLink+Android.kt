package conclave.module

import android.os.Handler
import android.os.Looper
import io.socket.client.IO
import io.socket.client.Manager
import io.socket.client.Socket
import io.socket.engineio.client.transports.Polling
import io.socket.engineio.client.transports.WebSocket
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONObject

private const val LINK_TIMEOUT_MS = 15_000L

internal class SfuLink(internal val route: SfuRoute, internal val token: String, isEarly: Boolean) {
    private val main = Handler(Looper.getMainLooper())
    private val auth = ConcurrentHashMap<String, Any>(mapOf("token" to token))
    internal val socket: Socket
    internal val manager: Manager
    private var opening: CancellableContinuation<Unit>? = null
    private val timeout = Runnable { end(SfuConnectionError.timedOut) }

    internal var isOpen = false
        private set
    internal var onEnded: (() -> Unit)? = null

    init {
        if (isEarly) auth["early"] = true
        socket = IO.socket(route.url, IO.Options().apply {
            forceNew = true
            reconnection = false
            reconnectionAttempts = 8
            reconnectionDelay = 1000
            reconnectionDelayMax = 5000
            webSocketFactory = SfuWebSocketFactory
            query = "token=${URLEncoder.encode(token, "UTF-8")}"
            transports = if (route.isWebSocketOnly) arrayOf(WebSocket.NAME) else arrayOf(Polling.NAME, WebSocket.NAME)
            @Suppress("UNCHECKED_CAST")
            auth = this@SfuLink.auth as Map<String, String>
        })
        manager = socket.io()
    }

    internal suspend fun opened() {
        suspendCancellableCoroutine<Unit> { continuation ->
            opening = continuation
            socket.on(Socket.EVENT_CONNECT) { main.post { didOpen() } }
            socket.on(Socket.EVENT_CONNECT_ERROR) { args -> main.post { end(connectionError(args.firstOrNull())) } }
            socket.on(Socket.EVENT_DISCONNECT) { main.post { end(SfuConnectionError.closed) } }
            main.postDelayed(timeout, LINK_TIMEOUT_MS)
            socket.connect()
        }
    }

    internal fun close() {
        end(SfuConnectionError.closed)
    }

    internal fun handOver() {
        main.removeCallbacks(timeout)
        onEnded = null
        isOpen = false
        socket.off()
        auth.remove("early")
        manager.reconnection(true)
    }

    private fun didOpen() {
        val waiting = opening ?: return
        opening = null
        main.removeCallbacks(timeout)
        isOpen = true
        waiting.resume(Unit)
    }

    private fun end(error: SfuConnectionError) {
        if (opening == null && !isOpen) return
        val waiting = opening
        val ended = onEnded
        opening = null
        onEnded = null
        isOpen = false
        main.removeCallbacks(timeout)
        socket.off()
        socket.disconnect()
        waiting?.resumeWithException(error)
        ended?.invoke()
    }

    private fun connectionError(value: Any?): SfuConnectionError {
        if (value is JSONObject) {
            return SfuConnectionError(message = value.optString("message").ifBlank { "Connection error" }, isRefusal = true)
        }
        val message = (value as? Throwable)?.localizedMessage?.trim().orEmpty()
        return SfuConnectionError(message = message.ifEmpty { "Connection error" }, isRefusal = false)
    }
}
