package conclave.module

import java.util.concurrent.Executor

internal class OngoingNotification<T : Any>(
    private val background: Executor,
    private val post: (T) -> Unit,
    private val cancel: () -> Unit,
) {
    @Volatile private var wanted: T? = null
    private var posted: T? = null

    fun update(content: T) {
        wanted = content
        background.execute { catchUp() }
    }

    fun shownElsewhere(content: T) {
        wanted = content
    }

    fun end() {
        wanted = null
        background.execute { catchUp() }
    }

    private fun catchUp() {
        while (wanted !== posted) {
            val next = wanted
            posted = next
            if (next == null) cancel() else post(next)
        }
    }
}
