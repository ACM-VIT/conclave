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
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowConnectivityManager
import org.robolectric.shadows.ShadowNetwork
import org.robolectric.shadows.ShadowNetworkCapabilities
import org.robolectric.util.ReflectionHelpers

@Implements(ConnectivityManager::class)
class ConnectivityThatTakesNoCallbacks : ShadowConnectivityManager() {
    var takesCallbacks = true

    @Implementation
    override fun registerDefaultNetworkCallback(callback: ConnectivityManager.NetworkCallback) {
        check(takesCallbacks) { "too many callbacks" }
        super.registerDefaultNetworkCallback(callback)
    }
}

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

    private fun working(vararg transports: Int): NetworkCapabilities = ShadowNetworkCapabilities.newInstance().also {
        shadowOf(it).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(it).addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        transports.forEach(shadowOf(it)::addTransportType)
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
    fun aVpnThatMovesFromWifiToMobileDataRestartsTheCallsMediaOnce() {
        val vpn = ShadowNetwork.newInstance(103)
        fun over(vararg transports: Int) = tell {
            it.onCapabilitiesChanged(vpn, working(NetworkCapabilities.TRANSPORT_VPN, *transports))
        }
        replay(vpn)
        recoveries = 0

        over(NetworkCapabilities.TRANSPORT_WIFI)
        over(NetworkCapabilities.TRANSPORT_WIFI)
        over()
        over(NetworkCapabilities.TRANSPORT_WIFI)
        assertEquals(0, recoveries)

        over()
        over(NetworkCapabilities.TRANSPORT_CELLULAR)
        over(NetworkCapabilities.TRANSPORT_CELLULAR)
        assertEquals(1, recoveries)
        assertEquals(false, offline.last())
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
        replay(wifi)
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
    fun openingTheAppOnANetworkThatIsStillBlockedNeverSaysOnline() {
        tell { it.onBlockedStatusChanged(wifi, true) }
        offline.clear()

        monitor.refresh()
        shadowOf(Looper.getMainLooper()).idle()
        replay(wifi, blocked = true)

        assertEquals(listOf(true), offline)
        assertEquals(0, recoveries)
    }

    @Test
    fun aNetworkMissingForAMomentAsTheAppOpensDoesNotRestartTheCallsMedia() {
        systemReports(null)
        monitor.refresh()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(true, offline.last())
        systemReports(wifiInfo)

        replay(wifi)

        assertEquals(false, offline.last())
        assertEquals(0, recoveries)
    }

    @Test
    fun anotherNetworkThatArrivesAsTheAppOpensRestartsTheCallsMediaOnce() {
        systemReports(null)
        monitor.refresh()
        shadowOf(Looper.getMainLooper()).idle()

        replay(mobile)

        assertEquals(false, offline.last())
        assertEquals(1, recoveries)
    }

    @Test
    fun theFirstNetworkAfterAStartWithoutOneIsAChange() {
        monitor.stop()
        systemReports(null)
        monitor.start()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(true, offline.last())

        replay(wifi)

        assertEquals(false, offline.last())
        assertEquals(1, recoveries)
    }

    @Test
    @Config(shadows = [ConnectivityThatTakesNoCallbacks::class])
    fun whenAndroidTakesNoCallbackTheNetworkIsReadOnce() {
        systemReports(null)
        tell { it.onLost(wifi) }
        assertEquals(true, offline.last())
        systemReports(wifiInfo)
        Shadow.extract<ConnectivityThatTakesNoCallbacks>(manager).takesCallbacks = false

        monitor.refresh()
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(false, offline.last())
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
