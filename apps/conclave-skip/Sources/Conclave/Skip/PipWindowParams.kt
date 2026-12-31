package conclave.module

import android.app.Activity
import android.app.PictureInPictureParams
import android.os.Build
import androidx.annotation.RequiresApi
import java.util.concurrent.Executor
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

internal class PipWindowParams(
    private val background: Executor =
        ThreadPoolExecutor(1, 1, 10, TimeUnit.SECONDS, LinkedBlockingQueue()) { work ->
            Thread(work, "ConclavePipParams").apply { isDaemon = true }
        }.apply { allowCoreThreadTimeOut(true) },
) {
    private class Wanted(val activity: Activity, val params: PictureInPictureParams)

    private val sending = Any()
    private val waiting = AtomicReference<Wanted?>(null)

    @RequiresApi(Build.VERSION_CODES.O)
    fun sendLater(activity: Activity, params: PictureInPictureParams) {
        waiting.set(Wanted(activity, params))
        background.execute {
            synchronized(sending) {
                val wanted = waiting.getAndSet(null) ?: return@execute
                try {
                    wanted.activity.setPictureInPictureParams(wanted.params)
                } catch (t: Throwable) {
                    debugLog("[PiP] Failed to update picture-in-picture params: ${t}")
                }
            }
        }
    }

    fun <T> now(send: () -> T): T = synchronized(sending) {
        waiting.set(null)
        send()
    }
}
