package conclave.module

import android.app.AppOpsManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Process

internal class CallAudioFocus(
    private val context: Context,
    private val handler: Handler,
    private val onOtherCallChanged: (Boolean) -> Unit,
) {
    private enum class Claim { None, Held, GivenUp }

    private val manager = context.getSystemService(AudioManager::class.java)
    private val appOps = context.getSystemService(AppOpsManager::class.java)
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
            setOtherCall(isPhoneCallOn() || isOtherAppRecordingCall())
            handler.postDelayed(this, LOOK_INTERVAL_MILLIS)
        }
    }

    val isHeld: Boolean get() = claim == Claim.Held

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

    private fun isPhoneCallOn(): Boolean {
        val mode = manager.mode
        return mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_IN_CALL
    }

    private fun isOtherAppRecordingCall(): Boolean {
        if (Build.VERSION.SDK_INT < 30) return false
        val isCallRecorded = manager.activeRecordingConfigurations.any {
            it.clientAudioSource == MediaRecorder.AudioSource.VOICE_COMMUNICATION && !it.isClientSilenced
        }
        return isCallRecorded &&
            !appOps.isOpActive(AppOpsManager.OPSTR_RECORD_AUDIO, Process.myUid(), context.packageName)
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
