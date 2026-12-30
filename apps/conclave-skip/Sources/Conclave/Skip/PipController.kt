package conclave.module

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

object PipController {
    @Volatile var isInCall: Boolean = false
        private set

    var inPipMode by mutableStateOf(false)

    @set:JvmName("updateNativeRootComposed")
    var nativeRootComposed by mutableStateOf(false)
        private set

    var isTransitioningToPip by mutableStateOf(false)
        private set

    var isStashed by mutableStateOf(false)
        private set

    var paramsReadout by mutableStateOf("aspect=16:9 rect=none autoEnter=0")
        private set

    var suppressionCount by mutableStateOf(0)
        private set
    var lastSuppressionReason by mutableStateOf("")
        private set

    fun pipAwaitsCallRoot(entrySettled: Boolean): Boolean =
        inPipMode && isInCall && (!nativeRootComposed || !entrySettled)

    val chromeHiddenForPip: Boolean
        get() = inPipMode || isTransitioningToPip

    val feedbackSuspended: Boolean
        get() = PipLifetimePolicy.suspendsFeedback(isInPictureInPicture = inPipMode, isTransitioningToPip = isTransitioningToPip)

    fun setNativeRootComposed(value: Boolean) {
        if (nativeRootComposed != value) nativeRootComposed = value
    }

    var onStashedChanged: (Boolean) -> Unit = { stashed -> MeetingViewModel.shared.setPipStashed(stashed) }

    fun setPictureInPictureUiState(stashed: Boolean, transitioningToPip: Boolean) {
        if (isStashed != stashed) {
            isStashed = stashed
            onStashedChanged(stashed)
        }
        if (isTransitioningToPip != transitioningToPip) isTransitioningToPip = transitioningToPip
    }

    internal fun recordParams(readout: String) {
        if (paramsReadout != readout) paramsReadout = readout
    }

    internal fun recordSuppression(reason: String) {
        suppressionCount += 1
        lastSuppressionReason = reason
    }

    val suppressionReadout: String
        get() = ExternalHandoffPolicy.readout(count = suppressionCount, lastReason = lastSuppressionReason)

    fun setInCall(active: Boolean) {
        isInCall = active
        if (!active) {
            inPipMode = false
            isTransitioningToPip = false
        }
    }
}
