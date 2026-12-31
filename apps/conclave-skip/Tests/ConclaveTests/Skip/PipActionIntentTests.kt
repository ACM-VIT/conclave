package conclave.module

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowPendingIntent

@Implements(PendingIntent::class)
class CountingPendingIntent : ShadowPendingIntent() {
    companion object {
        var made = 0
        private val original = ShadowPendingIntent::class.java.getDeclaredMethod(
            "getBroadcast", Context::class.java, Int::class.javaPrimitiveType, Intent::class.java, Int::class.javaPrimitiveType,
        ).apply { isAccessible = true }

        @JvmStatic
        @Implementation(methodName = "getBroadcast")
        fun countBroadcast(context: Context, requestCode: Int, intent: Intent, flags: Int): PendingIntent {
            made += 1
            return original.invoke(null, context, requestCode, intent, flags) as PendingIntent
        }
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33], shadows = [CountingPendingIntent::class])
class PipActionIntentTests {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val kinds = listOf(PipActionKind.mute, PipActionKind.unmute, PipActionKind.cameraOn, PipActionKind.leave)

    private fun session(intent: PendingIntent) =
        shadowOf(intent).savedIntent.getIntExtra(CallActionDispatcher.EXTRA_PRESENCE_SESSION, -1)

    @Test
    fun theButtonsOfOneCallAreMadeOnce() {
        CountingPendingIntent.made = 0
        repeat(20) { for (kind in kinds) assertEquals(3, session(PipManager.actionIntent(context, kind, 3))) }
        assertEquals(kinds.size, CountingPendingIntent.made)

        for (kind in kinds) assertEquals(4, session(PipManager.actionIntent(context, kind, 4)))
        assertEquals(kinds.size * 2, CountingPendingIntent.made)
    }
}
