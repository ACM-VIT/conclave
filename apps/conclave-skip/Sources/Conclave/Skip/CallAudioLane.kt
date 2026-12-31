package conclave.module

import android.os.Handler
import android.os.HandlerThread
import kotlinx.coroutines.CompletableDeferred

internal class CallAudioLane(val handler: Handler) {
    fun post(work: () -> Unit) {
        handler.post { runLogged(work) }
    }

    fun postDelayed(delayMillis: Long, work: Runnable) {
        handler.postDelayed(work, delayMillis)
    }

    fun cancel(work: Runnable) {
        handler.removeCallbacks(work)
    }

    suspend fun settle() {
        val reached = CompletableDeferred<Unit>()
        handler.post { reached.complete(Unit) }
        reached.await()
    }

    private fun runLogged(work: () -> Unit) {
        try {
            work()
        } catch (error: Throwable) {
            debugLog("[WebRTC] Call audio work failed: ${error}")
        }
    }

    companion object {
        val shared: CallAudioLane by lazy {
            CallAudioLane(Handler(HandlerThread("ConclaveCallAudio").apply { start() }.looper))
        }
    }
}
