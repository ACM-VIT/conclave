package conclave.module

import skip.foundation.LocalizedError
import skip.lib.ErrorException

internal object ErrorSentence {
    fun of(error: Any?): String {
        (error as? LocalizedError)?.errorDescription?.let { return it }
        val throwable = error as? Throwable ?: return ""
        val cause = throwable.cause
        if (throwable is ErrorException && cause != null && throwable.message == cause.toString()) return of(cause)
        return throwable.message.orEmpty()
    }
}
