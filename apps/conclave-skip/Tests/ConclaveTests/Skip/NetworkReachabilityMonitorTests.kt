package conclave.module

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkInfo
import android.os.Build
import android.os.Looper
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetwork
import org.robolectric.shadows.ShadowNetworkCapabilities
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28, 33])
class NetworkReachabilityMonitorTests {
    private val manager = RuntimeEnvironment.getApplication().getSystemService(ConnectivityManager::class.java)
    private val wifiInfo = checkNotNull(manager.getNetworkInfo(ConnectivityManager.TYPE_WIFI))
    private lateinit var wifi: Network
    private val mobile: Network = ShadowNetwork.newInstance(102)
    private val offline = mutableListOf<Boolean>()
    private var recoveries = 0
    private lateinit var monitor: NetworkReachabilityMonitor

    @Before
    fun startOnWorkingWifi() {
        useThisTestsContext()
        systemReports(wifiInfo)
        wifi = checkNotNull(manager.activeNetwork)
        shadowOf(manager).setNetworkCapabilities(wifi, working())
        monitor = NetworkReachabilityMonitor()
        monitor.onStatusChanged = { offline += it }
        monitor.onUsablePathChanged = { recoveries += 1 }
        monitor.start()
        replay(wifi)
    }

    @After
    fun stop() = monitor.stop()

    private fun working(): NetworkCapabilities = ShadowNetworkCapabilities.newInstance().also {
        shadowOf(it).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(it).addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    private fun systemReports(info: NetworkInfo?) = shadowOf(manager).setActiveNetworkInfo(info)

    private fun tell(say: (ConnectivityManager.NetworkCallback) -> Unit) {
        shadowOf(manager).networkCallbacks.toList().forEach(say)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun replay(network: Network, blocked: Boolean = false) = tell {
        it.onAvailable(network)
        it.onCapabilitiesChanged(network, working())
        if (Build.VERSION.SDK_INT >= 29) it.onBlockedStatusChanged(network, blocked)
    }

    @Test
    @Config(sdk = [33])
    fun networkGivenBackToTheAppAfterAndroidBlockedItInTheBackgroundIsNotOffline() {
        systemReports(null)
        tell { it.onBlockedStatusChanged(wifi, true) }
        assertEquals(true, offline.last())

        systemReports(wifiInfo)
        tell { it.onBlockedStatusChanged(wifi, false) }

        assertEquals(false, offline.last())
        assertEquals(1, recoveries)
    }

    @Test
    fun aNetworkThatArrivesIsBelievedEvenWhileAndroidStillAnswersWithTheOldState() {
        systemReports(null)
        tell { it.onLost(wifi) }
        assertEquals(true, offline.last())

        replay(mobile)

        assertEquals(false, offline.last())
        assertEquals(1, recoveries)
    }

    @Test
    fun theLossOfTheNetworkTheCallAlreadyLeftChangesNothing() {
        replay(mobile)
        systemReports(null)

        tell { it.onLost(wifi) }

        assertEquals(false, offline.last())
    }

    @Test
    fun openingTheAppReadsTheTrueStateAgainAndForgetsTheOldWatch() {
        systemReports(null)
        tell { it.onLost(wifi) }
        val old = shadowOf(manager).networkCallbacks.single()
        systemReports(wifiInfo)

        monitor.refresh()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(false, offline.last())

        old.onLost(wifi)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(false, offline.last())
        assertEquals(1, shadowOf(manager).networkCallbacks.size)
    }

    @Test
    fun openingTheAppWithoutAnyNetworkSaysOffline() {
        systemReports(null)

        monitor.refresh()
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(true, offline.last())
    }

    @Test
    fun openingTheAppOnTheSameNetworkDoesNotRestartTheCallsMedia() {
        monitor.refresh()
        replay(wifi)

        assertEquals(0, recoveries)
    }

    @Test
    @Config(sdk = [33])
    fun theCallWatchesTheNetworkAfreshEachTimeTheAppComesToTheFront() {
        monitor.stop()
        val call = MeetingViewModel.shared
        val watching = ReflectionHelpers.getField<NetworkReachabilityMonitor>(call, "networkMonitor")
        val asked = shadowOf(ReflectionHelpers.getField<ConnectivityManager>(watching, "connectivityManager"))
        val before = asked.networkCallbacks.toSet()

        call.handleAppBecameActive()

        val after = asked.networkCallbacks.toSet()
        assertTrue(after.isNotEmpty())
        assertTrue("the old watch is still the only answer", after.none(before::contains))
    }
}
