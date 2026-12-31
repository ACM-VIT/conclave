package conclave.module

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.SystemClock
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.max

internal class NativeMicTestAudio {
    private val lock = Any()
    @Volatile private var generation = 0
    @Volatile var status = MicTestAudioStatus.idle
        private set
    @Volatile var level = 0.0
        private set
    private var samples: ShortArray? = null
    val hasPermission: Boolean get() = PermissionHelper.hasRecordAudioPermission()

    fun record(noiseSuppression: Boolean) {
        stop()
        if (!hasPermission) { status = MicTestAudioStatus.failed; return }
        val token = generation
        status = MicTestAudioStatus.recording
        device.execute {
            if (generation != token) return@execute
            var capture: AudioRecord? = null
            var suppressor: NoiseSuppressor? = null
            val pcm = ShortArray(sampleRate * 5)
            try {
                val minimum = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                check(minimum > 0)
                val audio = AudioRecord.Builder()
                    .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
                    .setAudioFormat(AudioFormat.Builder().setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_IN_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setBufferSizeInBytes(max(minimum, chunkSize * 4)).build()
                capture = audio
                check(audio.state == AudioRecord.STATE_INITIALIZED)
                if (NoiseSuppressor.isAvailable()) {
                    suppressor = NoiseSuppressor.create(audio.audioSessionId)
                    suppressor?.enabled = noiseSuppression
                }
                if (generation != token) return@execute
                audio.startRecording()
                check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                var offset = 0
                while (offset < pcm.size && generation == token) {
                    val read = audio.read(pcm, offset, minOf(chunkSize, pcm.size - offset), AudioRecord.READ_BLOCKING)
                    check(read > 0)
                    if (Build.VERSION.SDK_INT >= 29) check(audio.activeRecordingConfiguration?.isClientSilenced != true)
                    var peak = 0
                    for (index in offset until offset + read) peak = max(peak, abs(pcm[index].toInt()))
                    synchronized(lock) { if (generation == token) level = peak / 32768.0 }
                    offset += read
                }
                synchronized(lock) {
                    if (generation == token) {
                        samples = pcm
                        status = MicTestAudioStatus.recorded
                    } else pcm.fill(0)
                }
            } catch (_: Throwable) {
                pcm.fill(0)
                synchronized(lock) { if (generation == token) status = MicTestAudioStatus.failed }
            } finally {
                runCatching { capture?.stop() }
                suppressor?.release()
                capture?.release()
                synchronized(lock) { if (generation == token) level = 0.0 }
            }
        }
    }

    fun play() {
        val token = generation
        val pcm = synchronized(lock) {
            if (status != MicTestAudioStatus.recorded) return
            val captured = samples ?: return
            samples = null
            status = MicTestAudioStatus.playing
            captured
        }
        device.execute {
            var track: AudioTrack? = null
            try {
                if (generation != token) return@execute
                val minimum = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
                check(minimum > 0)
                val audio = AudioTrack.Builder()
                    .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setAudioFormat(AudioFormat.Builder().setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setBufferSizeInBytes(max(minimum, chunkSize * 4)).setTransferMode(AudioTrack.MODE_STREAM).build()
                track = audio
                if (generation != token) return@execute
                audio.play()
                var offset = 0
                while (offset < pcm.size && generation == token) {
                    val written = audio.write(pcm, offset, minOf(chunkSize, pcm.size - offset), AudioTrack.WRITE_BLOCKING)
                    check(written > 0)
                    offset += written
                }
                val deadline = SystemClock.elapsedRealtime() + 2_000
                while (generation == token && audio.playbackHeadPosition < pcm.size && SystemClock.elapsedRealtime() < deadline) {
                    Thread.sleep(20)
                }
                synchronized(lock) {
                    if (generation == token) status = if (audio.playbackHeadPosition >= pcm.size) MicTestAudioStatus.idle else MicTestAudioStatus.failed
                }
            } catch (_: Throwable) {
                synchronized(lock) { if (generation == token) status = MicTestAudioStatus.failed }
            } finally {
                pcm.fill(0)
                runCatching { track?.pause(); track?.flush() }
                track?.release()
            }
        }
    }

    fun stop() {
        synchronized(lock) {
            generation += 1
            status = MicTestAudioStatus.idle
            level = 0.0
            samples?.fill(0)
            samples = null
        }
    }

    private companion object {
        const val sampleRate = 48_000
        const val chunkSize = 960
        val device = ThreadPoolExecutor(1, 1, 5, TimeUnit.SECONDS, LinkedBlockingQueue()) { work ->
            Thread(work, "ConclaveMicTest").apply { isDaemon = true }
        }.apply { allowCoreThreadTimeOut(true) }
    }
}
