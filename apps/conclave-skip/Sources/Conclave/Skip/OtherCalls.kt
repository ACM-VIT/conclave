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

internal class OtherCalls(private val context: Context, private val handler: Handler) {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val appOps = context.getSystemService(AppOpsManager::class.java)
    private var onOver: (() -> Unit)? = null

    private val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
        )
        .setAcceptsDelayedFocusGain(true)
        .setOnAudioFocusChangeListener({ change -> focusChanged(change) }, handler)
        .build()

    private val ask = Runnable { askForFocus() }

    fun isOn(): Boolean = isPhoneCallOn() || isOtherAppRecordingCall()

    fun whenOver(done: () -> Unit) {
        stopWaiting()
        onOver = done
        askForFocus()
    }

    fun stopWaiting() {
        if (onOver == null) return
        onOver = null
        handler.removeCallbacks(ask)
        manager.abandonAudioFocusRequest(request)
    }

    private fun askForFocus() {
        if (onOver == null) return
        when (manager.requestAudioFocus(request)) {
            AudioManager.AUDIOFOCUS_REQUEST_GRANTED -> over()
            AudioManager.AUDIOFOCUS_REQUEST_DELAYED -> Unit
            else -> askLater()
        }
    }

    private fun focusChanged(change: Int) {
        if (onOver == null) return
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> over()
            AudioManager.AUDIOFOCUS_LOSS -> askLater()
        }
    }

    private fun askLater() {
        handler.removeCallbacks(ask)
        handler.postDelayed(ask, ASK_AGAIN_MILLIS)
    }

    private fun over() {
        if (isPhoneCallOn()) {
            askLater()
            return
        }
        val done = onOver ?: return
        stopWaiting()
        done()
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

    private companion object {
        const val ASK_AGAIN_MILLIS = 1_000L
    }
}
