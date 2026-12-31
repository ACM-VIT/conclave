package conclave.module

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

internal class LatestReading<T : Any>(private val scope: CoroutineScope) {
    var value: T? = null
        private set
    private var reading: Job? = null

    fun refresh(read: suspend () -> T?) {
        if (reading?.isActive == true) return
        reading = scope.launch(start = CoroutineStart.UNDISPATCHED) { value = read() }
    }

    fun clear() {
        reading?.cancel()
        reading = null
        value = null
    }
}
