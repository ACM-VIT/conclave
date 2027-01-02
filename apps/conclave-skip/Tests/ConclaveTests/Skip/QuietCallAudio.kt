package conclave.module

import android.os.Handler
import android.os.Looper
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.sync.Mutex
import org.robolectric.RuntimeEnvironment

private object NobodyListening : CallAudioRouterListener {
    override fun routeApplied(session: Long, result: CallAudioRouteResult) {}
    override fun devicesChanged(session: Long, reading: CallAudioRouteReading, added: Boolean, removed: Boolean) {}
    override fun routeMoved(session: Long, reading: CallAudioRouteReading, moves: Int) {}
    override fun otherCallAudioChanged(session: Long, hasAudio: Boolean) {}
}

internal fun systemCallNobodyTakes(): SystemCall {
    val lane = CallAudioLane(Handler(Looper.getMainLooper()))
    return SystemCall(
        lane = lane,
        makeLine = { throw UnsupportedOperationException("no calls here") },
        makeOtherCalls = { OtherCalls(RuntimeEnvironment.getApplication(), lane.handler) },
        command = { _, _, _ -> },
    )
}

internal fun beInACall() {
    val presence = CallPresence()
    presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.entering))
    presence.apply(CallPresenceInputs.make(callSession = 1, sessionPhase = MeetingPhaseKind.inCall))
    useCallPresence(presence)
}

internal fun useCallPresence(presence: CallPresence) {
    CallNotificationBridge.presenceAdapters(presence, systemCallNobodyTakes())
}

internal fun useThisTestsContext() {
    skip.foundation.ProcessInfo::class.java.getDeclaredField("launchContext").apply { isAccessible = true }
        .set(skip.foundation.ProcessInfo.processInfo, null)
}

internal fun useQuietCallAudio(media: WebRTCClient) {
    fun set(name: String, value: Any) =
        WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }.set(media, value)

    val mainHandler = Handler(Looper.getMainLooper())
    val lane = CallAudioLane(mainHandler)
    val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    set("mainHandler", mainHandler)
    set("callAudioLane", lane)
    set("callAudioRouter\$delegate", lazyOf(CallAudioRouter(RuntimeEnvironment.getApplication(), lane, NobodyListening)))
    set("callAudioRepair", CallAudioRepairPacer(now = { 0L }, schedule = { _, _ -> }, cancel = {}))
    set("lastAppliedAudioRouteSignature", "settled")
    set("microphoneLevel", LatestReading<Double>(scope))
    set("audioLevels", LatestReading<skip.lib.Dictionary<String, Double>>(scope))
}

internal fun useUnansweredTransports(media: WebRTCClient) {
    fun set(name: String, value: Any) =
        WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }.set(media, value)

    set("transportConnectScope", CoroutineScope(Dispatchers.Main.immediate + SupervisorJob()))
    set("sendTransportCreation", Mutex())
    set("receiveTransportCreation", Mutex())
    set("transportConnects", ConcurrentHashMap<String, Any>())
    set("produceAnswers", ConcurrentHashMap<String, Any>())
    set("produceFailures", ConcurrentHashMap<String, Throwable>())
}
