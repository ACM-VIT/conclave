package conclave.module

import java.util.concurrent.Executor

internal class OngoingNotification<T : Any>(
    private val background: Executor,
    private val post: (T, isNewest: () -> Boolean) -> Unit,
    private val cancel: (T) -> Unit,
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

    fun end(isFromEndedCall: (T) -> Boolean) {
        if (wanted?.let(isFromEndedCall) == false) return
        wanted = null
        background.execute { catchUp() }
    }

    private fun catchUp() {
        while (wanted !== posted) {
            val previous = posted
            val next = wanted
            posted = next
            if (next != null) post(next) { wanted === next } else if (previous != null) cancel(previous)
        }
    }
}
