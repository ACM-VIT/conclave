package conclave.module

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationManager
import android.app.Person
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Looper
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
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowNotificationManager
import org.robolectric.shadows.ShadowService

internal class HeldExecutor : Executor {
    private val waiting = ArrayDeque<Runnable>()

    override fun execute(work: Runnable) {
        waiting += work
    }

    fun drain() {
        while (waiting.isNotEmpty()) waiting.removeFirst().run()
    }
}

@Implements(NotificationManager::class)
class InterruptedNotificationManager : ShadowNotificationManager() {
    var beforePosting: (() -> Unit)? = null

    @Implementation
    override fun notify(tag: String?, id: Int, notification: Notification) {
        val interrupt = beforePosting
        beforePosting = null
        interrupt?.invoke()
        super.notify(tag, id, notification)
    }
}

@Implements(Service::class)
class ServiceThatKeepsItsStops : ShadowService() {
    val stops = mutableListOf<Int>()

    @Implementation
    override fun stopSelf() {
        super.stopSelf()
        stops += EVERY_START
    }

    @Implementation
    override fun stopSelf(startId: Int) {
        super.stopSelf(startId)
        stops += startId
    }

    companion object {
        const val EVERY_START = -1
    }
}

class OngoingNotificationTests {
    private val lane = HeldExecutor()
    private val steps = mutableListOf<String>()
    private var duringBuild: (String) -> Unit = {}
    private var duringPost: (String) -> Unit = {}
    private val ongoing = OngoingNotification<String>(
        background = lane,
        post = { content, isNewest ->
            duringBuild(content)
            if (isNewest()) {
                steps += "post $content"
                duringPost(content)
            }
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
        ongoing.end { true }

        lane.drain()

        assertEquals(emptyList<String>(), steps)
    }

    @Test
    fun aCallThatEndsDuringAPostTakesThatNotificationAwayAgain() {
        duringPost = { ongoing.end { true } }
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

    @Test
    fun contentReplacedWhileItIsBuiltIsNotPosted() {
        duringBuild = { if (it == "older") ongoing.shownElsewhere("newer") }
        ongoing.update("older")

        lane.drain()

        assertEquals(listOf("post newer"), steps)
    }

    @Test
    fun theEndOfAnOldCallLeavesTheNextCallsNotificationAlone() {
        ongoing.update("first call")
        lane.drain()
        ongoing.shownElsewhere("second call")
        ongoing.end { it == "first call" }

        lane.drain()

        assertEquals(listOf("post first call"), steps)
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33], shadows = [InterruptedNotificationManager::class, ServiceThatKeepsItsStops::class])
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
        beInACall()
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
        ScreenCaptureManager.armRequestForTesting()
        ScreenCaptureManager.stopCapture()
        CallNotificationBridge.startGate.setAppActive(false)
        CallNotificationBridge.startGate.reset()
        useCallPresence(previousPresence ?: CallPresence())
    }

    private fun model(muted: Boolean, title: String = "Test call") = CallNotificationModel(
        presenceSession = 7, title = title, joinedAtMillis = 1000.0,
        isMuted = muted, isCameraOn = false, isPresenting = false, isAttendee = false,
        status = CallNotificationStatusKind.none.rawValue,
        action = (if (muted) CallNotificationActionKind.unmute else CallNotificationActionKind.mute).rawValue,
        showsChronometer = true,
    )

    private fun deliver(action: String, muted: Boolean, title: String = "Test call") {
        val intent = Intent(action)
        model(muted, title).putInto(intent)
        service.onStartCommand(intent, 0, 1)
    }

    private fun posted(): Notification? =
        shadowOf(context.getSystemService(NotificationManager::class.java)).getNotification(CallForegroundService.NOTIFICATION_ID)

    private fun shownTitle(): CharSequence? =
        posted()?.extras?.getParcelable(Notification.EXTRA_CALL_PERSON, Person::class.java)?.name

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
    fun aMutePressReachesTheRunningServiceWithoutStartingItAgain() {
        useThisTestsContext()
        val presence = CallPresence()
        fun apply(muted: Boolean) = presence.apply(
            CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.inCall, isMuted = muted),
        )
        presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.entering))
        apply(muted = true)
        presence.adapters = CallNotificationBridge.presenceAdapters(presence, systemCallNobodyTakes())

        for (muted in listOf(false, true, false)) apply(muted)
        shadowOf(Looper.getMainLooper()).idle()

        assertNull("the running service was started again", shadowOf(context).nextStartedService)
        assertEquals(false, CallForegroundService.lastModel?.isMuted)
    }

    @Test
    fun aNewCallQueuesBehindTheStopOfTheOldOne() {
        useThisTestsContext()
        val presence = CallPresence()
        fun apply(callSession: Int, phase: MeetingPhaseKind, muted: Boolean = true) =
            presence.apply(CallPresenceInputs.make(callSession = callSession, sessionPhase = phase, isMuted = muted))
        apply(1, MeetingPhaseKind.entering)
        apply(1, MeetingPhaseKind.inCall)
        presence.adapters = CallNotificationBridge.presenceAdapters(presence, systemCallNobodyTakes())

        apply(1, MeetingPhaseKind.home)
        val stop = shadowOf(context).nextStartedService
        assertEquals(CallForegroundService.ACTION_STOP, stop?.action)
        apply(2, MeetingPhaseKind.entering)
        apply(2, MeetingPhaseKind.inCall, muted = false)

        val queued = generateSequence { shadowOf(context).nextStartedService }.toList()
        assertTrue("the new call never reached the service queue", queued.isNotEmpty())
        (listOf(stop) + queued).forEach { service.onStartCommand(it, 0, 1) }
        shadowOf(Looper.getMainLooper()).idle()
        lane.drain()

        assertEquals(true, CallForegroundService.isRunning)
        assertEquals(false, CallForegroundService.lastModel?.isMuted)
        assertNotNull(posted())
    }

    @Test
    fun aMutePressThatArrivesAfterTheCallEndedDoesNotBringTheServiceBack() {
        assertTrue(CallForegroundService.updateRunning(model(muted = false), fixtureOnly = false))
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)
        shadowOf(Looper.getMainLooper()).idle()
        lane.drain()

        assertNull(posted())
        assertEquals(false, CallForegroundService.isRunning)
        assertEquals(false, CallForegroundService.updateRunning(model(muted = false), fixtureOnly = false))
    }

    @Test
    fun anOldCallThatIsStillPostingDoesNotReplaceTheNextCall() {
        val notifications = Shadow.extract<InterruptedNotificationManager>(context.getSystemService(NotificationManager::class.java))
        deliver(CallForegroundService.ACTION_UPDATE, muted = false)
        notifications.beforePosting = {
            service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)
            service.onDestroy()
            service = Robolectric.buildService(CallForegroundService::class.java).create().get()
            deliver(CallForegroundService.ACTION_START, muted = true, title = "Next call")
            assertEquals("Next call", shownTitle())
        }

        lane.drain()

        assertNull("the old call never posted", notifications.beforePosting)
        assertEquals("Next call", shownTitle())
    }

    @Test
    fun anUpdateStillWaitingWhenTheCallEndsLeavesNoNotificationBehind() {
        deliver(CallForegroundService.ACTION_UPDATE, muted = false)
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)

        lane.drain()

        assertNull(posted())
    }

    @Test
    fun aServiceAndroidBringsBackWithoutACallEndsItselfAndTakesItsNotificationAway() {
        val leftBehind = posted()
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)
        service.onDestroy()
        lane.drain()
        context.getSystemService(NotificationManager::class.java).notify(CallForegroundService.NOTIFICATION_ID, leftBehind)
        service = Robolectric.buildService(CallForegroundService::class.java).create().get()

        val restart = service.onStartCommand(null, 0, 5)
        lane.drain()

        assertTrue("the empty service kept running", shadowOf(service).isStoppedBySelf)
        assertNull("the call that is gone is still announced", posted())
        assertEquals(Service.START_NOT_STICKY, restart)
    }

    @Test
    fun aStartLeftOverFromAProcessThatDiedIsAnsweredWithoutShowingItsCall() {
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)
        service.onDestroy()
        lane.drain()
        useCallPresence(CallPresence())

        for (action in listOf(CallForegroundService.ACTION_START, CallForegroundService.ACTION_UPDATE)) {
            service = Robolectric.buildService(CallForegroundService::class.java).create().get()
            val leftOver = Intent(action).also { model(muted = false).putInto(it) }

            service.onStartCommand(leftOver, Service.START_FLAG_RETRY, 5)
            shadowOf(Looper.getMainLooper()).idle()
            lane.drain()

            assertEquals("Android kills an app that leaves $action unanswered",
                CallForegroundService.NOTIFICATION_ID, shadowOf(service).lastForegroundNotificationId)
            assertNull("$action announced a call that is gone", posted())
            assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK, service.foregroundServiceType)
            assertEquals(false, CallForegroundService.isRunning)
            assertEquals(false, service.isCallWakeLockHeld)
            assertEquals(listOf(5), stops())
        }
    }

    @Test
    fun aRunningCallDoesNotAskAndroidToBringItsServiceBackEmpty() {
        val intent = Intent(CallForegroundService.ACTION_UPDATE)
        model(muted = false).putInto(intent)

        assertEquals(Service.START_NOT_STICKY, service.onStartCommand(intent, 0, 2))
        assertEquals(true, CallForegroundService.isRunning)
    }

    private fun stops() = Shadow.extract<ServiceThatKeepsItsStops>(service).stops

    private fun deliverAsAndroidDoes(queued: List<Intent>) {
        val firstStart = 8
        val newestStart = firstStart + queued.lastIndex
        queued.forEachIndexed { index, intent ->
            stops().clear()
            service.onStartCommand(intent, 0, firstStart + index)
            val endsTheService = stops().any { it == ServiceThatKeepsItsStops.EVERY_START || it == newestStart }
            assertTrue("${intent.action} ended the service under the next call", !endsTheService)
        }
        shadowOf(Looper.getMainLooper()).idle()
        lane.drain()
    }

    @Test
    fun joiningTheNextCallRightAfterLeavingWhileSharingTheScreenKeepsItsService() {
        useThisTestsContext()
        val presence = CallPresence()
        fun apply(callSession: Int, phase: MeetingPhaseKind, muted: Boolean = true) =
            presence.apply(CallPresenceInputs.make(callSession = callSession, sessionPhase = phase, isMuted = muted))
        fun asked() = generateSequence { shadowOf(context).nextStartedService }.toList()
        apply(1, MeetingPhaseKind.entering)
        apply(1, MeetingPhaseKind.inCall)
        presence.adapters = CallNotificationBridge.presenceAdapters(presence, systemCallNobodyTakes())
        ScreenCaptureManager.armRequestForTesting()
        ScreenCaptureManager.onConsentResult(Activity.RESULT_OK, Intent())
        service.onStartCommand(asked().single(), 0, 7)
        assertTrue("the call never shared the screen", ScreenCaptureManager.isCaptureActive())

        apply(1, MeetingPhaseKind.home)
        ScreenCaptureManager.stopCapture()
        apply(2, MeetingPhaseKind.entering)
        val queued = asked()
        assertEquals(
            listOf(CallForegroundService.ACTION_STOP, CallForegroundService.ACTION_SHARE_STOP),
            queued.dropLast(1).map { it.action },
        )
        assertEquals(presence.snapshot.presenceSession, CallNotificationModel.fromIntent(queued.last())?.presenceSession)
        deliverAsAndroidDoes(queued)

        assertEquals(true, CallForegroundService.isRunning)
        assertNotNull("the next call has no notification", posted())
    }

    @Test
    fun whateverFindsNoRunningCallStopsOnlyItsOwnStart() {
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 2)
        shadowOf(service).setThrowInStartForeground(SecurityException("refused"))
        val actions = listOf(
            CallForegroundService.ACTION_STOP, CallForegroundService.ACTION_SHARE_START,
            CallForegroundService.ACTION_SHARE_STOP, CallForegroundService.ACTION_START, null,
        )

        for ((index, action) in actions.withIndex()) {
            stops().clear()
            service.onStartCommand(action?.let(::Intent), 0, 20 + index)
            assertEquals("after $action", listOf(20 + index), stops())
        }
    }

    @Test
    fun aRunningCallIsNotStoppedByTheEndOfItsShare() {
        service.onStartCommand(Intent(CallForegroundService.ACTION_SHARE_STOP), 0, 2)

        assertEquals(emptyList<Int>(), stops())
    }

    @Test
    fun swipingTheAppAwayEndsTheServiceWhateverIsStillQueued() {
        service.onTaskRemoved(Intent())

        assertEquals(listOf(ServiceThatKeepsItsStops.EVERY_START), stops())
        assertEquals(false, CallForegroundService.isRunning)
    }

    @Test
    fun aCallThatOpensBeforeTheServiceStartsIsNotShownAsJoining() {
        val presence = CallPresence()
        presence.adapters = CallNotificationBridge.fixtureAdapters(presence)
        CallNotificationBridge.startGate.reset()
        service.onStartCommand(Intent(CallForegroundService.ACTION_STOP), 0, 1)
        lane.drain()
        val asked = mutableListOf<Intent>()
        CallNotificationBridge.startServiceForTesting = { asked.add(it) }
        try {
            presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.entering))
            presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.inCall))
            assertEquals(CallNotificationStatusKind.joining.rawValue, CallNotificationModel.fromIntent(asked.single())?.status)
            service.onStartCommand(asked.single(), 0, 2)
            assertEquals(CallNotificationStatusKind.none.rawValue, CallForegroundService.lastModel?.status)
        } finally {
            CallNotificationBridge.startServiceForTesting = null
            CallNotificationBridge.fixtureAdapters(CallPresence())
        }
    }
}
