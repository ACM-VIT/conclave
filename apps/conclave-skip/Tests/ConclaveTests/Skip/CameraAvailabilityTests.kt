package conclave.module

import android.content.Context
import android.hardware.camera2.CameraManager
import android.os.Looper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowCameraCharacteristics
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class CameraAvailabilityTests {
    private val context = RuntimeEnvironment.getApplication()
    private val cameras = shadowOf(context.getSystemService(Context.CAMERA_SERVICE) as CameraManager)
    private val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())

    private fun report(id: String, free: Boolean) {
        ReflectionHelpers.callInstanceMethod<Unit>(
            cameras,
            if (free) "triggerOnCameraAvailable" else "triggerOnCameraUnavailable",
            ClassParameter.from(String::class.java, id),
        )
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun aHeldRearCameraKeepsTheFrontCameraWaitingUntilItIsFree() {
        for (id in listOf("0", "1")) cameras.addCamera(id, ShadowCameraCharacteristics.newCameraCharacteristics())
        val free = scope.async(start = CoroutineStart.UNDISPATCHED) { CameraAvailability.awaitAllFree(context) }
        report("0", free = false)
        report("1", free = true)
        assertFalse("the front camera was opened while another app used the rear one", free.isCompleted)
        report("0", free = true)
        assertTrue(free.isCompleted)
    }

    @Test
    fun aCameraThatWasUnpluggedDoesNotKeepTheOthersWaiting() {
        for (id in listOf("0", "9")) cameras.addCamera(id, ShadowCameraCharacteristics.newCameraCharacteristics())
        val free = scope.async(start = CoroutineStart.UNDISPATCHED) { CameraAvailability.awaitAllFree(context) }
        report("9", free = false)
        assertFalse(free.isCompleted)
        cameras.removeCamera("9")
        report("0", free = true)
        assertTrue(free.isCompleted)
    }
}
