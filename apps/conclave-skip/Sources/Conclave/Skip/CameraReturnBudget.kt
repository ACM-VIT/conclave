package conclave.module

internal class CameraReturnBudget {
    private var tries = 0
    private var pictureSinceMillis: Long? = null

    fun pictureArrived(nowMillis: Long) {
        if (pictureSinceMillis == null) pictureSinceMillis = nowMillis
    }

    fun cameraLost(nowMillis: Long) {
        val since = pictureSinceMillis
        pictureSinceMillis = null
        if (since != null && nowMillis - since >= STEADY_PICTURE_MILLIS) tries = 0
    }

    fun renew() {
        tries = 0
    }

    fun nextPauseMillis(): Long? = PAUSES_MILLIS.getOrNull(tries)?.also { tries += 1 }

    companion object {
        const val STEADY_PICTURE_MILLIS = 10_000L
        val PAUSES_MILLIS = listOf(1_000L, 2_000L, 4_000L, 8_000L, 8_000L)
    }
}
