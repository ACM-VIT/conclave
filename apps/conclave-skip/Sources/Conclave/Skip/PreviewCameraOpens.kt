package conclave.module

import android.hardware.camera2.CameraDevice
import androidx.annotation.OptIn
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.Camera
import androidx.camera.core.Preview
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

@OptIn(ExperimentalCamera2Interop::class)
internal class PreviewCameraOpens {
    private class PendingOpen(val cameraId: String) {
        val opened = CompletableDeferred<Unit>()
    }

    private val lock = Any()
    private var openCameraId: String? = null
    private var pending: PendingOpen? = null

    private val deviceEvents = object : CameraDevice.StateCallback() {
        override fun onOpened(device: CameraDevice) = opened(device.id)
        override fun onClosed(device: CameraDevice) = closed(device.id)
        override fun onDisconnected(device: CameraDevice) = closed(device.id)
        override fun onError(device: CameraDevice, error: Int) = closed(device.id)
    }

    fun buildPreview(): Preview {
        val builder = Preview.Builder()
        Camera2Interop.Extender(builder).setDeviceStateCallback(deviceEvents)
        return builder.build()
    }

    fun bound(camera: Camera) {
        val cameraId = try {
            Camera2CameraInfo.from(camera.cameraInfo).cameraId
        } catch (error: Throwable) {
            debugLog("[CameraPreview] Bound camera has no camera2 id: ${error}")
            return
        }
        requested(cameraId)
    }

    fun requested(cameraId: String) = synchronized(lock) {
        pending = if (openCameraId == cameraId) null else PendingOpen(cameraId)
    }

    fun opened(cameraId: String) = synchronized(lock) {
        openCameraId = cameraId
        val open = pending
        if (open?.cameraId == cameraId) {
            pending = null
            open.opened.complete(Unit)
        }
    }

    fun closed(cameraId: String) = synchronized(lock) {
        if (openCameraId == cameraId) openCameraId = null
    }

    suspend fun awaitPendingOpen(timeoutMillis: Long = OPEN_WAIT_MILLIS): Boolean {
        val open = synchronized(lock) { pending } ?: return true
        val opened = withTimeoutOrNull(timeoutMillis) { open.opened.await() } != null
        if (!opened) synchronized(lock) { if (pending === open) pending = null }
        return opened
    }

    companion object {
        const val OPEN_WAIT_MILLIS = 5_000L
        val shared = PreviewCameraOpens()
    }
}
