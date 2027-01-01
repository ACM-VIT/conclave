package conclave.module

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler

internal class CallAudioFocus(
    context: Context,
    private val handler: Handler,
    private val onOtherCallChanged: (Boolean) -> Unit,
) {
    private enum class Claim { None, Held, GivenUp }

    private val manager = context.getSystemService(AudioManager::class.java)
    private val otherCalls = OtherCalls(context, handler)
    private var claim = Claim.None
    private var otherCallHasAudio = false

    private val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
        )
        .setAcceptsDelayedFocusGain(false)
        .setOnAudioFocusChangeListener({ change -> focusChanged(change) }, handler)
        .build()

    private val lookForOtherCall = object : Runnable {
        override fun run() {
            setOtherCall(otherCalls.isOn())
            handler.postDelayed(this, LOOK_INTERVAL_MILLIS)
        }
    }

    val isHeld: Boolean get() = claim == Claim.Held
    val isInterrupted: Boolean get() = claim == Claim.None || otherCallHasAudio

    fun claim() {
        if (claim != Claim.None) return
        val result = manager.requestAudioFocus(request)
        if (result != AudioManager.AUDIOFOCUS_REQUEST_FAILED) claim = Claim.Held
        NativePerformanceDiagnostics.event("audio_focus_request", "result=$result held=$isHeld")
    }

    fun release() {
        handler.removeCallbacks(lookForOtherCall)
        claim = Claim.None
        otherCallHasAudio = false
        manager.abandonAudioFocusRequest(request)
    }

    fun handOver() {
        val wasInterrupted = otherCallHasAudio
        release()
        if (wasInterrupted) onOtherCallChanged(false)
    }

    private fun focusChanged(change: Int) {
        if (claim != Claim.Held) return
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> setOtherCall(false)
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> setOtherCall(true)
            AudioManager.AUDIOFOCUS_LOSS -> {
                claim = Claim.GivenUp
                lookForOtherCall.run()
            }
        }
    }

    private fun setOtherCall(hasAudio: Boolean) {
        if (otherCallHasAudio == hasAudio) return
        otherCallHasAudio = hasAudio
        onOtherCallChanged(hasAudio)
    }

    private companion object {
        const val LOOK_INTERVAL_MILLIS = 1_000L
    }
}
