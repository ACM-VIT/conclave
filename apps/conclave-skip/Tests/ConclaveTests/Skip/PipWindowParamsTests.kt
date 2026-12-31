package conclave.module

import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.os.Looper
import android.util.Rational
import androidx.activity.ComponentActivity
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import skip.ui.UIApplication

class WindowRecordingActivity : ComponentActivity() {
    val steps = mutableListOf<String>()

    override fun setPictureInPictureParams(params: PictureInPictureParams) {
        steps += "set ${params.aspectRatio}"
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class PipWindowParamsTests {
    private val lane = HeldExecutor()
    private val normalParams = PipManager.windowParams
    private val controller = Robolectric.buildActivity(WindowRecordingActivity::class.java)
    private val activity get() = controller.get()
    private val params = PipWindowParams(lane)

    private fun shape(width: Int) = PictureInPictureParams.Builder().setAspectRatio(Rational(width, 1)).build()

    private fun forgetEarlierCalls() {
        fun field(name: String) = PipManager::class.java.getDeclaredField(name).apply { isAccessible = true }
        field("paramsUpdatePending").setBoolean(PipManager, false)
        field("lastAppliedModel").set(PipManager, null)
    }

    @Before
    fun openTheApp() {
        useThisTestsContext()
        shadowOf(RuntimeEnvironment.getApplication().packageManager)
            .setSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE, true)
        forgetEarlierCalls()
        UIApplication.launch(activity)
        controller.create()
        activity.steps.clear()
        PipManager.windowParams = params
    }

    @After
    fun closeTheApp() {
        PipManager.presenceAdapter(CallPresence())
        PipManager.windowParams = normalParams
        controller.destroy()
    }

    @Test
    fun aChangeInTheCallDoesNotTalkToTheSystemOnTheTouchThread() {
        val presence = CallPresence()
        presence.adapters = CallPresenceAdapters(skip.lib.Array(listOf(PipManager.presenceAdapter(presence))))
        presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.entering))
        presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.inCall, isMuted = true))
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(emptyList<String>(), activity.steps)
        lane.drain()
        assertEquals(1, activity.steps.size)
    }

    @Test
    fun onlyTheNewestSettingsAreSent() {
        params.sendLater(activity, shape(1))
        params.sendLater(activity, shape(2))
        lane.drain()

        assertEquals(listOf("set 2/1"), activity.steps)
    }

    @Test
    fun olderSettingsDoNotFollowTheWindowOpening() {
        params.sendLater(activity, shape(1))
        params.now { activity.steps += "open" }
        lane.drain()

        assertEquals(listOf("open"), activity.steps)
    }
}
