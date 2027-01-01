package conclave.module

import android.content.Context
import android.media.AudioDeviceInfo
import android.net.Uri
import android.telecom.DisconnectCause
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlResult
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallsManager
import androidx.webkit.WebViewCompat
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine

internal class SystemCallRoute(
    private val current: CallEndpointCompat,
    private val available: List<CallEndpointCompat>,
) {
    fun outputsIn(devices: List<AudioDeviceInfo>): List<AudioDeviceInfo> =
        devices.filter { endpointFor(it, devices) != null }

    fun currentIn(devices: List<AudioDeviceInfo>): AudioDeviceInfo? =
        devices.firstOrNull { isFor(current, it, devices) }

    fun endpointFor(device: AudioDeviceInfo, devices: List<AudioDeviceInfo>): CallEndpointCompat? =
        available.firstOrNull { isFor(it, device, devices) }

    private fun isFor(endpoint: CallEndpointCompat, device: AudioDeviceInfo, devices: List<AudioDeviceInfo>): Boolean =
        when (endpoint.type) {
            CallEndpointCompat.TYPE_EARPIECE -> device.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
            CallEndpointCompat.TYPE_SPEAKER -> device.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
            CallEndpointCompat.TYPE_WIRED_HEADSET ->
                CallRouteDevices.isExternal(device) && !CallRouteDevices.isBluetooth(device)
            CallEndpointCompat.TYPE_BLUETOOTH -> isNamed(endpoint, device) || isOnlyBluetooth(endpoint, device, devices)
            else -> false
        }

    private fun isNamed(endpoint: CallEndpointCompat, device: AudioDeviceInfo): Boolean =
        CallRouteDevices.isBluetooth(device) && device.productName?.toString() == endpoint.name.toString()

    private fun isOnlyBluetooth(endpoint: CallEndpointCompat, device: AudioDeviceInfo, devices: List<AudioDeviceInfo>): Boolean =
        CallRouteDevices.isBluetooth(device) &&
            available.count { it.type == CallEndpointCompat.TYPE_BLUETOOTH } <= 1 &&
            devices.none { isNamed(endpoint, it) }
}

internal interface SystemCallEvents {
    fun hungUp()
    fun putOnHold()
    fun takenOffHold()
}

internal interface SystemCallControls {
    val routes: Flow<SystemCallRoute>
    val isMuted: Flow<Boolean>
    suspend fun activate(): Boolean
    suspend fun move(endpoint: CallEndpointCompat): Boolean
    suspend fun hangUp()
}

internal interface SystemCallLine {
    suspend fun open(title: String, startsOnEarpiece: Boolean, events: SystemCallEvents, opened: (SystemCallControls) -> Unit)
}

internal object WebPageSound {
    private const val FIRST_VERSION_THAT_WAITS_FOR_FOCUS = 150

    fun playsDuringCalls(webViewVersion: String?): Boolean {
        if (webViewVersion == null) return true
        val major = webViewVersion.substringBefore('.').toIntOrNull() ?: return false
        return major >= FIRST_VERSION_THAT_WAITS_FOR_FOCUS
    }
}

internal class CoreTelecomLine(private val context: Context) : SystemCallLine {
    private val calls: CallsManager by lazy {
        CallsManager(context).apply { registerAppWithTelecom(CallsManager.CAPABILITY_SUPPORTS_VIDEO_CALLING) }
    }

    override suspend fun open(
        title: String,
        startsOnEarpiece: Boolean,
        events: SystemCallEvents,
        opened: (SystemCallControls) -> Unit,
    ) {
        check(WebPageSound.playsDuringCalls(WebViewCompat.getCurrentWebViewPackage(context)?.versionName)) { "This WebView stops page sound during a call" }
        calls.addCall(
            callAttributes = CallAttributesCompat(
                displayName = title,
                address = Uri.fromParts("sip", "call", null),
                direction = CallAttributesCompat.DIRECTION_OUTGOING,
                callType = if (startsOnEarpiece) CallAttributesCompat.CALL_TYPE_AUDIO_CALL else CallAttributesCompat.CALL_TYPE_VIDEO_CALL,
                callCapabilities = CallAttributesCompat.SUPPORTS_SET_INACTIVE,
                isLogExcluded = true,
            ),
            onAnswer = {},
            onDisconnect = { events.hungUp() },
            onSetActive = { events.takenOffHold() },
            onSetInactive = { events.putOnHold() },
        ) { opened(Controls(this)) }
    }

    private class Controls(private val call: CallControlScope) : SystemCallControls {
        override val routes: Flow<SystemCallRoute> =
            combine(call.currentCallEndpoint, call.availableEndpoints) { current, available -> SystemCallRoute(current, available) }
        override val isMuted: Flow<Boolean> = call.isMuted

        override suspend fun activate(): Boolean = isDone { call.setActive() }

        override suspend fun move(endpoint: CallEndpointCompat): Boolean = isDone { call.requestEndpointChange(endpoint) }

        override suspend fun hangUp() {
            isDone { call.disconnect(DisconnectCause(DisconnectCause.LOCAL)) }
        }

        private suspend fun isDone(ask: suspend () -> CallControlResult): Boolean {
            return try {
                ask() is CallControlResult.Success
            } catch (error: Throwable) {
                currentCoroutineContext().ensureActive()
                debugLog("[Call] The system refused a call request: ${error}")
                false
            }
        }
    }
}
