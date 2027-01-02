package conclave.module

import java.util.Collections
import java.util.IdentityHashMap
import java.util.WeakHashMap
import org.mediasoup.droid.Consumer
import org.webrtc.VideoSink
import org.webrtc.VideoTrack

internal object VideoTrackLedger {
    private class Life {
        var isOver = false
        val sinks: MutableSet<VideoSink> = Collections.newSetFromMap(IdentityHashMap())
    }

    private val lives = WeakHashMap<VideoTrack, Life>()

    private fun lifeOf(track: VideoTrack): Life = synchronized(lives) { lives.getOrPut(track) { Life() } }

    fun attach(track: VideoTrack, sink: VideoSink): Boolean {
        val life = lifeOf(track)
        return synchronized(life) {
            if (life.isOver) return@synchronized false
            try {
                track.addSink(sink)
                life.sinks.add(sink)
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    fun detach(track: VideoTrack, sink: VideoSink) {
        val life = lifeOf(track)
        synchronized(life) {
            if (life.sinks.remove(sink)) takeOff(track, sink)
        }
    }

    fun end(track: VideoTrack) {
        val life = lifeOf(track)
        synchronized(life) {
            life.isOver = true
            val sinks = life.sinks.toList()
            life.sinks.clear()
            for (sink in sinks) takeOff(track, sink)
        }
    }

    fun end(consumer: Consumer) {
        (consumer.track as? VideoTrack)?.let { end(it) }
    }

    fun dispose(track: VideoTrack) {
        end(track)
        track.dispose()
    }

    fun recordClosed(consumer: Consumer) {
        val track = consumer.track as? VideoTrack ?: return
        val life = lifeOf(track)
        synchronized(life) {
            life.isOver = true
            life.sinks.clear()
        }
    }

    fun isOver(track: VideoTrack): Boolean {
        val life = lifeOf(track)
        return synchronized(life) { life.isOver }
    }

    private fun takeOff(track: VideoTrack, sink: VideoSink) {
        try {
            track.removeSink(sink)
        } catch (_: Throwable) {
        }
    }
}

internal class VideoSinkAttachment private constructor(private val track: VideoTrack?, private val sink: VideoSink) {
    private var attached = false

    fun detach() {
        if (!attached) return
        attached = false
        track?.let { VideoTrackLedger.detach(it, sink) }
    }

    companion object {
        fun attach(track: VideoTrack?, sink: VideoSink): VideoSinkAttachment {
            val attachment = VideoSinkAttachment(track, sink)
            attachment.attached = track != null && VideoTrackLedger.attach(track, sink)
            return attachment
        }
    }
}
