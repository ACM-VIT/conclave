package conclave.module

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import skip.foundation.ProcessInfo

internal class NetworkReachabilityMonitor {
    internal var onStatusChanged: ((Boolean) -> Unit)? = null
    internal var onUsablePathChanged: (() -> Unit)? = null
    private var pathChangeTracker = NetworkPathChangeTracker()
    internal var onQualityHintChanged: ((ConnectionQuality) -> Unit)? = null

    internal var onCaptivePortalChanged: ((Boolean) -> Unit)? = null

    internal var onThermalLevelChanged: ((SystemThermalLevel) -> Unit)? = null

    internal var onLowPowerModeChanged: ((Boolean) -> Unit)? = null

    internal var onSystemDataSaverChanged: ((Boolean) -> Unit)? = null
    private var lastSystemDataSaver: Boolean? = null
    private var dataSaverReceiver: BroadcastReceiver? = null

    private val appContext: Context = ProcessInfo.processInfo.androidContext.applicationContext
    private val connectivityManager =
        appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val powerManager: PowerManager? =
        appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
    private var watch: DefaultNetworkWatch? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var lastLoggedQualityHint: ConnectionQuality? = null
    private var lastLoggedOffline: Boolean? = null
    private var lastLoggedQualityReason: String? = null
    private var lastCaptivePortal: Boolean? = null

    private var thermalListener: Any? = null
    private var powerSaveReceiver: BroadcastReceiver? = null
    private var lastThermalLevel: SystemThermalLevel? = null
    private var lastLowPowerMode: Boolean? = null

    private companion object {
        val CARRIER_TRANSPORTS = listOf(
            NetworkCapabilities.TRANSPORT_CELLULAR,
            NetworkCapabilities.TRANSPORT_WIFI,
            NetworkCapabilities.TRANSPORT_BLUETOOTH,
            NetworkCapabilities.TRANSPORT_ETHERNET,
        )
    }

    private data class QualityHint(
        val quality: ConnectionQuality,
        val reason: String,
    )

    private data class NetworkReading(
        val network: Network?,
        val capabilities: NetworkCapabilities?,
        val isBlocked: Boolean,
    ) {
        private fun has(capability: Int): Boolean = capabilities?.hasCapability(capability) == true

        val isCaptivePortal: Boolean
            get() = NetworkCaptivePortalPolicy.isCaptivePortal(
                hasCaptivePortalCapability = has(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL),
                isValidated = has(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
            )

        val isOffline: Boolean
            get() = network == null || isBlocked || !NetworkUsablePolicy.isUsable(
                hasInternet = has(NetworkCapabilities.NET_CAPABILITY_INTERNET),
                isValidated = has(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
                hasCaptivePortalCapability = has(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL),
            )

        val vpnCarrier: String
            get() {
                val current = capabilities?.takeIf { it.hasTransport(NetworkCapabilities.TRANSPORT_VPN) } ?: return ""
                return CARRIER_TRANSPORTS.filter { current.hasTransport(it) }.joinToString("+")
            }

        val isMetered: Boolean
            get() = !has(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)

        val qualityHint: QualityHint
            get() {
                if (network == null) return QualityHint(ConnectionQuality.unknown, "no_active_network")
                if (isBlocked) return QualityHint(ConnectionQuality.unknown, "blocked")
                val current = capabilities ?: return QualityHint(ConnectionQuality.unknown, "no_capabilities")
                if (!has(NetworkCapabilities.NET_CAPABILITY_INTERNET) || !has(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                    return QualityHint(ConnectionQuality.unknown, "not_validated")
                }
                val bandwidthQuality = AndroidNetworkReachabilityQualityPolicy.bandwidthQuality(
                    upstreamKbps = current.linkUpstreamBandwidthKbps,
                    downstreamKbps = current.linkDownstreamBandwidthKbps,
                )
                val details = "metered=$isMetered cellular=${current.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)} upKbps=${current.linkUpstreamBandwidthKbps} downKbps=${current.linkDownstreamBandwidthKbps}"
                if (bandwidthQuality != ConnectionQuality.unknown) {
                    return QualityHint(bandwidthQuality, "bandwidth_hint $details")
                }
                return QualityHint(ConnectionQuality.good, "validated $details")
            }
    }

    private inner class DefaultNetworkWatch : ConnectivityManager.NetworkCallback() {
        private var network: Network? = null
        private var capabilities: NetworkCapabilities? = null
        private var isBlocked: Boolean? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) null else false

        override fun onAvailable(network: Network) {
            this.network = network
            capabilities = null
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) isBlocked = null
        }

        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            this.network = network
            this.capabilities = capabilities
            publishWhenComplete()
        }

        override fun onBlockedStatusChanged(network: Network, blocked: Boolean) {
            this.network = network
            isBlocked = blocked
            publishWhenComplete()
        }

        override fun onLost(network: Network) {
            if (this.network != network) return
            this.network = null
            capabilities = null
            publish(this, NetworkReading(network = null, capabilities = null, isBlocked = false))
        }

        private fun publishWhenComplete() {
            publish(this, NetworkReading(network, capabilities ?: return, isBlocked ?: return))
        }
    }

    internal fun start() {
        startSystemPressureListeners()
        if (watch == null) watchDefaultNetwork(isReturn = false)
    }

    internal fun refresh() {
        val previous = watch ?: return
        unregister(previous)
        watchDefaultNetwork(isReturn = true)
    }

    internal fun stop() {
        stopSystemPressureListeners()
        val current = watch ?: return
        unregister(current)
        watch = null
        pathChangeTracker = NetworkPathChangeTracker()
    }

    @SuppressLint("MissingPermission")
    private fun watchDefaultNetwork(isReturn: Boolean) {
        val next = DefaultNetworkWatch()
        watch = next
        val active = connectivityManager.activeNetwork
        if (active == null) {
            publish(next, NetworkReading(network = null, capabilities = null, isBlocked = false), keepsPath = isReturn)
        }
        try {
            connectivityManager.registerDefaultNetworkCallback(next)
        } catch (error: Throwable) {
            debugLog("[Network] Failed to register reachability callback: ${error}")
            if (active != null) {
                publish(next, NetworkReading(active, connectivityManager.getNetworkCapabilities(active), isBlocked = false))
            }
        }
    }

    private fun unregister(previous: DefaultNetworkWatch) {
        runCatching { connectivityManager.unregisterNetworkCallback(previous) }
    }

    private fun publish(source: DefaultNetworkWatch, reading: NetworkReading, keepsPath: Boolean = false) {
        val systemDataSaver = isSystemDataSaverOn { reading.isMetered }
        mainHandler.post {
            if (watch !== source) return@post
            val isOffline = reading.isOffline
            logQualityHintIfNeeded(reading.qualityHint, isOffline)
            val pathChanged = !keepsPath &&
                pathChangeTracker.record(
                    usablePathId = if (isOffline) null else reading.network?.toString(),
                    vpnCarrier = reading.vpnCarrier,
                )
            onStatusChanged?.invoke(isOffline)
            if (pathChanged) onUsablePathChanged?.invoke()
            onQualityHintChanged?.invoke(reading.qualityHint.quality)
            publishCaptivePortal(reading.isCaptivePortal)
            publishSystemDataSaver(systemDataSaver)
        }
    }

    private fun publishCaptivePortal(isCaptivePortal: Boolean) {
        if (lastCaptivePortal == isCaptivePortal) return
        lastCaptivePortal = isCaptivePortal
        NativePerformanceDiagnostics.event("network_captive_portal", details = "captive=$isCaptivePortal")
        onCaptivePortalChanged?.invoke(isCaptivePortal)
    }

    private fun isSystemDataSaverOn(isMetered: () -> Boolean): Boolean {
        return try {
            connectivityManager.restrictBackgroundStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED && isMetered()
        } catch (_: Throwable) {
            false
        }
    }

    private fun publishSystemDataSaver(isOn: Boolean) {
        if (lastSystemDataSaver == isOn) return
        lastSystemDataSaver = isOn
        NativePerformanceDiagnostics.event("system_data_saver", details = "on=$isOn")
        onSystemDataSaverChanged?.invoke(isOn)
    }

    private fun logQualityHintIfNeeded(qualityHint: QualityHint, isOffline: Boolean) {
        if (
            lastLoggedQualityHint == qualityHint.quality &&
            lastLoggedOffline == isOffline &&
            lastLoggedQualityReason == qualityHint.reason
        ) {
            return
        }
        lastLoggedQualityHint = qualityHint.quality
        lastLoggedOffline = isOffline
        lastLoggedQualityReason = qualityHint.reason
        NativePerformanceDiagnostics.event(
            "network_quality_hint",
            details = "quality=${qualityHint.quality} offline=$isOffline reason=${qualityHint.reason}"
        )
    }

    private fun startSystemPressureListeners() {
        val power = powerManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && thermalListener == null) {
            registerThermalListener(power)
        }
        if (powerSaveReceiver == null) {
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    val current = powerManager ?: return
                    publishLowPowerMode(current.isPowerSaveMode)
                }
            }
            try {
                ContextCompat.registerReceiver(
                    appContext,
                    receiver,
                    IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED),
                    ContextCompat.RECEIVER_NOT_EXPORTED,
                )
                powerSaveReceiver = receiver
            } catch (error: Throwable) {
                debugLog("[Network] Failed to register the battery saver receiver: ${error}")
            }
        }
        if (dataSaverReceiver == null) {
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    val systemDataSaver = isSystemDataSaverOn { connectivityManager.isActiveNetworkMetered }
                    mainHandler.post { publishSystemDataSaver(systemDataSaver) }
                }
            }
            try {
                ContextCompat.registerReceiver(
                    appContext,
                    receiver,
                    IntentFilter(ConnectivityManager.ACTION_RESTRICT_BACKGROUND_CHANGED),
                    ContextCompat.RECEIVER_NOT_EXPORTED,
                )
                dataSaverReceiver = receiver
            } catch (error: Throwable) {
                debugLog("[Network] Failed to register the data saver receiver: ${error}")
            }
        }
        publishLowPowerMode(power.isPowerSaveMode)
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun registerThermalListener(power: PowerManager) {
        val listener = PowerManager.OnThermalStatusChangedListener { status ->
            publishThermalLevel(SystemThermalLevel.fromAndroidThermalStatus(status))
        }
        try {
            power.addThermalStatusListener(ContextCompat.getMainExecutor(appContext), listener)
            thermalListener = listener
            publishThermalLevel(SystemThermalLevel.fromAndroidThermalStatus(power.currentThermalStatus))
        } catch (error: Throwable) {
            thermalListener = null
            debugLog("[Network] Failed to register the thermal status listener: ${error}")
        }
    }

    private fun stopSystemPressureListeners() {
        val power = powerManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && power != null) {
            unregisterThermalListener(power)
        }
        thermalListener = null
        powerSaveReceiver?.let { receiver -> runCatching { appContext.unregisterReceiver(receiver) } }
        powerSaveReceiver = null
        dataSaverReceiver?.let { receiver -> runCatching { appContext.unregisterReceiver(receiver) } }
        dataSaverReceiver = null
        lastSystemDataSaver = null
        lastThermalLevel = null
        lastLowPowerMode = null
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun unregisterThermalListener(power: PowerManager) {
        val listener = thermalListener as? PowerManager.OnThermalStatusChangedListener ?: return
        runCatching { power.removeThermalStatusListener(listener) }
    }

    private fun publishThermalLevel(level: SystemThermalLevel) {
        if (lastThermalLevel == level) return
        lastThermalLevel = level
        NativePerformanceDiagnostics.event("system_thermal_level", details = "level=${level.rawValue}")
        onThermalLevelChanged?.invoke(level)
    }

    private fun publishLowPowerMode(isLowPowerMode: Boolean) {
        if (lastLowPowerMode == isLowPowerMode) return
        lastLowPowerMode = isLowPowerMode
        NativePerformanceDiagnostics.event("system_low_power_mode", details = "on=$isLowPowerMode")
        onLowPowerModeChanged?.invoke(isLowPowerMode)
    }
}
