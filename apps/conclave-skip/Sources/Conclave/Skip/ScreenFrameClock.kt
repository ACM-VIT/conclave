package conclave.module

import android.view.Choreographer
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

internal object ScreenFrameClock {
    suspend fun drawn(limitMillis: Int) {
        withContext(Dispatchers.Main.immediate) {
            withTimeoutOrNull(limitMillis.toLong()) { repeat(2) { nextFrame() } }
        }
    }

    private suspend fun nextFrame() = suspendCancellableCoroutine<Unit> { waiting ->
        val choreographer = Choreographer.getInstance()
        val frame = Choreographer.FrameCallback { waiting.resume(Unit) }
        choreographer.postFrameCallback(frame)
        waiting.invokeOnCancellation { choreographer.removeFrameCallback(frame) }
    }
}
