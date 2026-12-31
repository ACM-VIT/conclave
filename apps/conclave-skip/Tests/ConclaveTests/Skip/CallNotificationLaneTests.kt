package conclave.module

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import java.util.concurrent.Executor
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

private class HeldExecutor : Executor {
    private val waiting = ArrayDeque<Runnable>()

    override fun execute(work: Runnable) {
        waiting += work
    }

    fun drain() {
        while (waiting.isNotEmpty()) waiting.removeFirst().run()
    }
}

class OngoingNotificationTests {
    private val lane = HeldExecutor()
    private val steps = mutableListOf<String>()
    private var duringPost: (String) -> Unit = {}
    private val ongoing = OngoingNotification<String>(
        background = lane,
        post = {
            steps += "post $it"
            duringPost(it)
        },
        cancel = { steps += "cancel" },
    )

    @Test
    fun severalUpdatesBeforeTheLaneRunsPostOnlyTheNewest() {
        ongoing.update("muted")
        ongoing.update("unmuted")
        ongoing.update("muted again")
        assertEquals(emptyList<String>(), steps)

        lane.drain()

        assertEquals(listOf("post muted again"), steps)
    }

    @Test
    fun anUpdateThatNeverRanIsNotPostedAfterTheCallEnded() {
        ongoing.update("muted")
        ongoing.end()

        lane.drain()

        assertEquals(emptyList<String>(), steps)
    }

    @Test
    fun aCallThatEndsDuringAPostTakesThatNotificationAwayAgain() {
        duringPost = { ongoing.end() }
        ongoing.update("muted")

        lane.drain()

        assertEquals(listOf("post muted", "cancel"), steps)
    }

    @Test
    fun aNotificationShownElsewhereDuringAPostIsNotLeftUnderAnOlderOne() {
        duringPost = { if (it == "older") ongoing.shownElsewhere("newer") }
        ongoing.update("older")

        lane.drain()

        assertEquals(listOf("post older", "post newer"), steps)
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class CallNotificationLaneTests {
    private val context get() = RuntimeEnvironment.getApplication()
    private val lane = HeldExecutor()
    private val normalLane = CallForegroundService.notificationLane
    private var previousPresence: CallPresence? = null
    private lateinit var service: CallForegroundService

    @Before
    fun startCall() {
        shadowOf(context).grantPermissions(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
        previousPresence = CallActionDispatcher.attachedPresence()
        CallActionDispatcher.attach(CallPresence())
        CallNotificationBridge.startGate.setAppActive(true)
        CallForegroundService.notificationLane = lane
        service = Robolectric.buildService(CallForegroundService::class.java).create().get()
        deliver(CallForegroundService.ACTION_START, muted = true)
        lane.drain()
    }

    @After
    fun endCall() {
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)
        service.onDestroy()
        lane.drain()
        CallForegroundService.notificationLane = normalLane
        CallNotificationBridge.startGate.setAppActive(false)
        CallNotificationBridge.startGate.reset()
        CallActionDispatcher.attach(previousPresence ?: CallPresence())
    }

    private fun model(muted: Boolean) = CallNotificationModel(
        presenceSession = 7, title = "Test call", joinedAtMillis = 1000.0,
        isMuted = muted, isCameraOn = false, isPresenting = false, isAttendee = false,
        status = CallNotificationStatusKind.none.rawValue,
        action = (if (muted) CallNotificationActionKind.unmute else CallNotificationActionKind.mute).rawValue,
        showsChronometer = true,
    )

    private fun deliver(action: String, muted: Boolean) {
        val intent = Intent(action)
        model(muted).putInto(intent)
        service.onStartCommand(intent, 0, 1)
    }

    private fun posted(): Notification? =
        shadowOf(context.getSystemService(NotificationManager::class.java)).getNotification(CallForegroundService.NOTIFICATION_ID)

    @Test
    fun pressingMuteDoesNotBuildOrPostTheNotificationOnTheTouchThread() {
        val before = posted()

        repeat(4) { deliver(CallForegroundService.ACTION_UPDATE, muted = it % 2 == 1) }

        assertTrue(before === posted())
        lane.drain()
        assertNotNull(posted())
        assertTrue(before !== posted())
    }

    @Test
    fun anUpdateStillWaitingWhenTheCallEndsLeavesNoNotificationBehind() {
        deliver(CallForegroundService.ACTION_UPDATE, muted = false)
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)

        lane.drain()

        assertNull(posted())
    }
}
