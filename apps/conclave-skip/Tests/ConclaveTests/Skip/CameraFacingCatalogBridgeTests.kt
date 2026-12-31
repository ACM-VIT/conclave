package conclave.module

import android.content.Context
import android.content.ContextWrapper
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowCameraCharacteristics
import org.webrtc.Camera1Enumerator
import org.webrtc.Camera2Enumerator

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class CameraFacingCatalogBridgeTests {
    private class Harness(var names: CameraFacingNames) {
        var probes = 0
        var failNext = false
        val queued = mutableListOf<Runnable>()
        val posted = mutableListOf<Runnable>()
        var changes = 0
        val catalog = CameraFacingCatalog(
            probe = {
                probes += 1
                if (failNext) { failNext = false; throw IllegalStateException("camera service died") }
                names
            },
            background = { queued.add(it) },
            postToMain = { posted.add(it) },
        ).also { it.onChanged = { changes += 1 } }

        fun runBackground() { while (queued.isNotEmpty()) queued.removeAt(0).run() }
        fun runMain() { while (posted.isNotEmpty()) posted.removeAt(0).run() }
    }

    private val both = CameraFacingNames(front = "1", back = "0")
    private val frontOnly = CameraFacingNames(front = "1", back = null)

    @Test fun readsNeverProbeOnceTheFacingsAreKnown() {
        val h = Harness(both)
        assertNull(h.catalog.current)
        h.catalog.refresh()
        assertEquals(0, h.probes)
        h.runBackground()
        assertEquals(1, h.probes)
        repeat(1_000) { assertTrue(h.catalog.current?.canSwitch == true) }
        assertEquals(1, h.probes)
    }

    @Test fun refreshesQueuedTogetherShareOneProbe() {
        val h = Harness(both)
        repeat(5) { h.catalog.refresh() }
        assertEquals(1, h.queued.size)
        h.runBackground()
        assertEquals(1, h.probes)
        h.catalog.refresh()
        h.runBackground()
        assertEquals(2, h.probes)
    }

    @Test fun theFirstProbeAndLaterChangesNotifyTheMainThread() {
        val h = Harness(both)
        h.catalog.refresh(); h.runBackground()
        assertEquals(0, h.changes)
        h.runMain()
        assertEquals(1, h.changes)
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertEquals(1, h.changes)
        h.names = frontOnly
        h.catalog.refresh(); h.runBackground()
        assertEquals(1, h.changes)
        h.runMain()
        assertEquals(2, h.changes)
        assertFalse(h.catalog.current!!.canSwitch)
        assertEquals("1", h.catalog.current!!.name(LocalCameraFacing.front))
        assertNull(h.catalog.current!!.name(LocalCameraFacing.back))
    }

    @Test fun aFailedProbeKeepsTheLastKnownFacings() {
        val h = Harness(both)
        h.catalog.refresh(); h.runBackground(); h.runMain()
        h.failNext = true
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertEquals(both, h.catalog.current)
        assertEquals(1, h.changes)
    }

    @Test fun aFailedFirstProbeCachesNothingSoTheNextRefreshRetries() {
        val h = Harness(both)
        h.failNext = true
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertNull(h.catalog.current)
        assertEquals(0, h.changes)
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertEquals(both, h.catalog.current)
        assertEquals(1, h.changes)
    }

    @Test fun anEmptyInventoryIsReportedButNotCachedAsFinal() {
        val h = Harness(CameraFacingNames.none)
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertEquals(CameraFacingNames.none, h.catalog.current)
        assertEquals(1, h.changes)
        val probes = h.probes
        assertFalse(h.catalog.snapshotOrProbe().canSwitch)
        assertEquals(probes + 1, h.probes)
        h.names = both
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertEquals(both, h.catalog.current)
        assertEquals(2, h.changes)
    }

    @Test fun aSuccessfulEmptyScanClearsStaleFacingsAndNotifies() {
        val h = Harness(both)
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertTrue(h.catalog.current?.canSwitch == true)
        h.names = CameraFacingNames.none
        h.catalog.refresh(); h.runBackground(); h.runMain()
        assertEquals(CameraFacingNames.none, h.catalog.current)
        assertEquals(2, h.changes)
    }

    @Test fun anOlderScanThatFinishesLastNeverRestoresAVanishedCamera() {
        var nestedScanRan = false
        lateinit var catalog: CameraFacingCatalog
        catalog = CameraFacingCatalog(
            probe = {
                if (!nestedScanRan) {
                    nestedScanRan = true
                    catalog.snapshotOrProbe()
                    both
                } else {
                    frontOnly
                }
            },
            background = { it.run() },
            postToMain = { it.run() },
        )

        catalog.refresh()

        assertTrue(nestedScanRan)
        assertEquals(frontOnly, catalog.current)
    }

    @Test fun snapshotOrProbeProbesOnlyWhenNothingIsCached() {
        val h = Harness(frontOnly)
        assertEquals(frontOnly, h.catalog.snapshotOrProbe())
        assertEquals(frontOnly, h.catalog.snapshotOrProbe())
        assertEquals(1, h.probes)
        assertTrue(h.queued.isEmpty())
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class CameraSystemChoiceTests {
    private class AskedContext(base: Context) : ContextWrapper(base) {
        var asks = 0

        override fun getSystemService(name: String): Any? {
            if (name == CAMERA_SERVICE) asks += 1
            return super.getSystemService(name)
        }
    }

    private val context = AskedContext(RuntimeEnvironment.getApplication())

    private fun phoneWithCamera(level: Int) {
        val camera = ShadowCameraCharacteristics.newCameraCharacteristics()
        shadowOf(camera).set(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL, level)
        shadowOf(RuntimeEnvironment.getApplication().getSystemService(CameraManager::class.java)).addCamera("0", camera)
        CameraFacingCatalog.usesCamera2 = null
    }

    @After fun forgetTheAnswer() {
        CameraFacingCatalog.usesCamera2 = null
    }

    @Test fun aPhoneWithoutTheNewCameraSystemIsAskedOnce() {
        phoneWithCamera(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_LEGACY)

        repeat(4) { assertTrue(CameraFacingCatalog.enumerator(context) is Camera1Enumerator) }

        assertEquals(1, context.asks)
    }

    @Test fun aPhoneWithTheNewCameraSystemIsAskedOnce() {
        phoneWithCamera(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_FULL)
        val made = 4

        repeat(made) { assertTrue(CameraFacingCatalog.enumerator(context) is Camera2Enumerator) }

        assertEquals(1, context.asks - made)
    }
}
