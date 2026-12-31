package conclave.module

import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.os.Bundle
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import skip.foundation.ProcessInfo

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class BundledSettingReadTests {
    private class CountingContext(base: Context) : ContextWrapper(base) {
        var packageReads = 0
        override fun getApplicationContext(): Context = this
        override fun getPackageManager(): PackageManager {
            packageReads += 1
            return super.getPackageManager()
        }
    }

    private val application: Context get() = RuntimeEnvironment.getApplication()
    private lateinit var context: CountingContext

    private fun forgetSettings() {
        AndroidRuntimeConfig::class.java.declaredFields.filter { it.type == Bundle::class.java }.forEach {
            it.isAccessible = true
            it.set(AndroidRuntimeConfig, null)
        }
    }

    @Before
    fun install() {
        forgetSettings()
        shadowOf(application.packageManager).getInternalMutablePackageInfo(application.packageName)
            .applicationInfo!!.metaData = Bundle().apply { putString("SFU_JOIN_URL", " https://call.example/join ") }
        context = CountingContext(application)
        ProcessInfo.launch(context)
        context.packageReads = 0
    }

    @After
    fun restore() {
        forgetSettings()
        ProcessInfo.launch(application)
    }

    @Test
    fun pressingJoinAgainDoesNotAskThePhoneForTheAppsOwnSettingsAgain() {
        repeat(5) {
            assertEquals("https://call.example/join", NativeRuntimeConfig.bundledString(forKey = "SFU_JOIN_URL"))
            assertNull(NativeRuntimeConfig.bundledString(forKey = "SFU_CLIENT_ID"))
        }
        assertEquals(1, context.packageReads)
    }
}
