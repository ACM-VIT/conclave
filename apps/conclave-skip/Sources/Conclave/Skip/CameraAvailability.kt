package conclave.module

import android.content.Context
import android.hardware.camera2.CameraManager
import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

internal object CameraAvailability {
    suspend fun await(context: Context, cameraId: String, timeoutMillis: Long): Boolean =
        withTimeoutOrNull(timeoutMillis) {
            awaitStatus(context) { _, free -> free[cameraId] == true }
        } ?: false

    suspend fun awaitAllFree(context: Context): Boolean =
        awaitStatus(context) { manager, free -> manager.cameraIdList.all { free[it] == true } }

    private suspend fun awaitStatus(
        context: Context,
        isReached: (CameraManager, Map<String, Boolean>) -> Boolean,
    ): Boolean {
        val manager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return false
        val reached = CompletableDeferred<Boolean>()
        val callback = object : CameraManager.AvailabilityCallback() {
            private val free = mutableMapOf<String, Boolean>()
            override fun onCameraAvailable(id: String) = changed(id, true)
            override fun onCameraUnavailable(id: String) = changed(id, false)
            private fun changed(id: String, isFree: Boolean) {
                free[id] = isFree
                try {
                    if (isReached(manager, free)) reached.complete(true)
                } catch (error: Throwable) {
                    debugLog("[Camera] Camera list unavailable: ${error}")
                }
            }
        }
        try {
            manager.registerAvailabilityCallback(callback, Handler(Looper.getMainLooper()))
        } catch (_: Throwable) {
            return false
        }
        return try {
            reached.await()
        } finally {
            try {
                manager.unregisterAvailabilityCallback(callback)
            } catch (_: Throwable) {
            }
        }
    }
}
