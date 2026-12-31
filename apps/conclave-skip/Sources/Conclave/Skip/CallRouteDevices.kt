package conclave.module

import android.media.AudioDeviceInfo
import android.os.Build

internal enum class CallRouteDirection(val prefix: String) {
    input("in"),
    output("out")
}

internal object CallRouteDevices {
    fun label(info: AudioDeviceInfo): String {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Speaker"
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Earpiece"
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> "Phone microphone"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> productNameOr(info, "Bluetooth")
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired headset"
            AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE -> "USB audio"
            else -> productNameOr(info, "Audio device")
        }
    }

    private fun productNameOr(info: AudioDeviceInfo, fallback: String): String {
        val name = info.productName?.toString()
        return if (name.isNullOrBlank()) fallback else name
    }

    fun isExternal(info: AudioDeviceInfo): Boolean {
        return when (info.type) {
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE -> true
            else -> isBluetooth(info)
        }
    }

    fun isBluetooth(info: AudioDeviceInfo): Boolean {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> true
            else -> false
        }
    }

    private fun isBluetoothOutputOnly(info: AudioDeviceInfo): Boolean {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> true
            else -> false
        }
    }

    fun canApply(info: AudioDeviceInfo): Boolean {
        return Build.VERSION.SDK_INT < 31 ||
            !isBluetooth(info) ||
            PermissionHelper.hasBluetoothConnectPermission()
    }

    fun applicable(devices: List<AudioDeviceInfo>): List<AudioDeviceInfo> {
        if (Build.VERSION.SDK_INT < 31 || PermissionHelper.hasBluetoothConnectPermission()) return devices
        return devices.filterNot { isBluetooth(it) }
    }

    fun isInput(info: AudioDeviceInfo): Boolean {
        if (!isSource(info)) return false
        return when (info.type) {
            AudioDeviceInfo.TYPE_BUILTIN_MIC,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET -> true
            else -> false
        }
    }

    fun isOutput(info: AudioDeviceInfo): Boolean {
        if (!isSink(info)) return false
        return when (info.type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> true
            else -> isExternal(info)
        }
    }

    private fun priority(info: AudioDeviceInfo): Int {
        return when (info.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> 0
            AudioDeviceInfo.TYPE_BLE_HEADSET -> 1
            AudioDeviceInfo.TYPE_WIRED_HEADSET -> 2
            AudioDeviceInfo.TYPE_USB_HEADSET -> 3
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> 4
            AudioDeviceInfo.TYPE_USB_DEVICE -> 5
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> 6
            AudioDeviceInfo.TYPE_BLE_SPEAKER -> 7
            AudioDeviceInfo.TYPE_HEARING_AID -> 8
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> 9
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> 10
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> 11
            else -> 20
        }
    }

    fun sorted(devices: List<AudioDeviceInfo>): List<AudioDeviceInfo> {
        return devices.sortedWith(compareBy<AudioDeviceInfo> { priority(it) }.thenBy { label(it) })
    }

    fun dedupe(devices: List<AudioDeviceInfo>): List<AudioDeviceInfo> {
        val seen = mutableSetOf<String>()
        return devices.filter { seen.add("${key(it)}:${isSource(it)}:${isSink(it)}") }
    }

    fun selectionId(info: AudioDeviceInfo, direction: CallRouteDirection): String = "${direction.prefix}:${info.id}"

    fun matches(selectionId: String?, info: AudioDeviceInfo, direction: CallRouteDirection? = null): Boolean {
        val trimmed = selectionId?.trim().orEmpty()
        if (trimmed.isEmpty()) return false

        val separator = trimmed.indexOf(':')
        if (separator > 0) {
            val prefix = trimmed.substring(0, separator)
            if (direction != null && prefix != direction.prefix) return false
            if (CallRouteDirection.values().any { it.prefix == prefix }) {
                return trimmed.substring(separator + 1) == info.id.toString()
            }
        }

        return trimmed == info.id.toString()
    }

    private fun isSource(info: AudioDeviceInfo): Boolean {
        return try {
            info.isSource
        } catch (_: Throwable) {
            false
        }
    }

    private fun isSink(info: AudioDeviceInfo): Boolean {
        return try {
            info.isSink
        } catch (_: Throwable) {
            false
        }
    }

    fun key(info: AudioDeviceInfo?): String = if (info == null) "default" else "${info.type}:${info.id}"

    fun isSame(lhs: AudioDeviceInfo?, rhs: AudioDeviceInfo?): Boolean = key(lhs) == key(rhs)

    fun defaultTarget(
        devices: List<AudioDeviceInfo>,
        records: Boolean,
        excluding: AudioDeviceInfo? = null,
        hasCaptureInput: Boolean = !records || devices.any { isInput(it) }
    ): AudioDeviceInfo? {
        val candidates = if (excluding == null) devices else devices.filterNot { isSame(it, excluding) }
        return candidates.firstOrNull { isExternal(it) && isInput(it) && isOutput(it) }
            ?: automaticExternalOutput(candidates, records, hasCaptureInput)
            ?: candidates.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            ?: candidates.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            ?: candidates.firstOrNull { isExternal(it) && isOutput(it) }
    }

    fun automaticExternalOutput(
        devices: List<AudioDeviceInfo>,
        records: Boolean,
        hasCaptureInput: Boolean = !records || devices.any { isInput(it) }
    ): AudioDeviceInfo? {
        return devices.firstOrNull {
            isExternal(it) && isOutput(it) && (!isBluetoothOutputOnly(it) || hasCaptureInput)
        }
    }

    fun fallbackOutput(devices: List<AudioDeviceInfo>): AudioDeviceInfo? {
        return devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            ?: devices.firstOrNull { isOutput(it) }
    }

    fun captureInput(
        inputs: List<AudioDeviceInfo>,
        routeDevices: List<AudioDeviceInfo>,
        selectedInputId: String?,
        preferredOutput: AudioDeviceInfo?
    ): AudioDeviceInfo? {
        val sources = if (routeDevices.isEmpty()) {
            inputs
        } else {
            sorted(dedupe(routeDevices + inputs).filter { isInput(it) })
        }
        val candidates = applicable(sources)
        if (!selectedInputId.isNullOrBlank()) {
            candidates.firstOrNull { matches(selectedInputId, it, CallRouteDirection.input) }?.let { return it }
        }

        preferredOutput
            ?.takeIf { isInput(it) && canApply(it) }
            ?.let { return it }
        return candidates.firstOrNull { isExternal(it) }
            ?: candidates.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }
            ?: candidates.firstOrNull()
    }
}
