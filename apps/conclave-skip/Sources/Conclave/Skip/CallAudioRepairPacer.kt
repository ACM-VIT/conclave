package conclave.module

internal class CallAudioRepairPacer(
    private val now: () -> Long,
    private val schedule: (Long, Runnable) -> Unit,
    private val cancel: (Runnable) -> Unit,
) {
    private var repairs = 0
    private var lastRepairAtMillis = 0L
    private var recoversCapture = false
    private var pending: Runnable? = null

    fun failed(recoverCapture: Boolean, repair: (Boolean) -> Unit) {
        recoversCapture = recoversCapture || recoverCapture
        if (pending != null) return
        if (now() - lastRepairAtMillis >= HEALTHY_MILLIS) repairs = 0
        val waitMillis = WAITS_MILLIS[minOf(repairs, WAITS_MILLIS.lastIndex)]
        val run = Runnable {
            pending = null
            repairs += 1
            lastRepairAtMillis = now()
            val capture = recoversCapture
            recoversCapture = false
            repair(capture)
        }
        if (waitMillis == 0L) {
            run.run()
            return
        }
        pending = run
        schedule(waitMillis, run)
    }

    fun retryNow() {
        repairs = 0
        val waiting = pending ?: return
        cancel(waiting)
        waiting.run()
    }

    fun reset() {
        pending?.let(cancel)
        pending = null
        repairs = 0
        recoversCapture = false
    }

    companion object {
        val WAITS_MILLIS = listOf(0L, 1_000L, 3_000L, 8_000L, 60_000L)
        const val HEALTHY_MILLIS = 30_000L
    }
}
