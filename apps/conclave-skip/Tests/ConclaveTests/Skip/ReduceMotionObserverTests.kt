package conclave.module

import android.provider.Settings
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class ReduceMotionObserverTests {
    private val scale = Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE)
    private val resolver get() = RuntimeEnvironment.getApplication().contentResolver
    private val stage = ComposeTestStage()
    private var rows by mutableIntStateOf(1)
    private val seen = mutableMapOf<Int, Boolean>()

    private fun observers() = shadowOf(resolver).getContentObservers(scale).toSet()

    @Composable
    private fun Row(index: Int) {
        seen[index] = rememberReduceMotion()
        Text("$index")
    }

    @After
    fun close() = stage.close()

    @Test
    fun aScreenFullOfMovingPartsWatchesTheSettingOnce() {
        stage.show { Column { for (index in 0 until rows) Row(index) } }
        val first = observers()
        rows = 12
        stage.settle()
        val full = observers()
        rows = 2
        stage.settle()

        assertEquals(1, first.size)
        assertEquals("rows that appear register again", first, full)
        assertEquals("rows that go away unregister", first, observers())
    }

    @Test
    fun everyPartFollowsAChangeOfTheSetting() {
        rows = 3
        stage.show { Column { for (index in 0 until rows) Row(index) } }
        assertEquals(setOf(false), seen.values.toSet())

        Settings.Global.putFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        resolver.notifyChange(scale, null)
        stage.settle()

        assertEquals(mapOf(0 to true, 1 to true, 2 to true), seen.toMap())
    }
}
