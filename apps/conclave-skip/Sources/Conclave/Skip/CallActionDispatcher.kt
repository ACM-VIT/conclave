package conclave.module

import android.os.Handler
import android.os.Looper

object CallActionDispatcher {

    const val ACTION_RETURN_TO_CALL = CallNotificationBuilder.ACTION_RETURN_TO_CALL
    const val EXTRA_PRESENCE_SESSION = CallNotificationModel.EXTRA_PRESENCE_SESSION

    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile private var presence: CallPresence? = null

    @Volatile
    internal var lastResult: SystemCommandResult? = null
        private set

    internal fun attach(presence: CallPresence) {
        this.presence = presence
    }

    internal fun attachedPresence(): CallPresence? = presence

    internal fun handle(kind: SystemCallCommandKind, source: SystemCallSource, presenceSession: Int, handled: () -> Unit = {}) {
        onMain {
            lastResult = presence?.handle(kind, source = source, presenceSession = presenceSession)
            handled()
        }
    }

    internal fun handleCurrent(kind: SystemCallCommandKind, source: SystemCallSource) {
        onMain { handleCurrentOnMain(kind, source) }
    }

    internal fun handleCurrentNow(kind: SystemCallCommandKind, source: SystemCallSource) {
        onMain { handleCurrentOnMain(kind, source) }
    }

    internal fun toggleMute(source: SystemCallSource) {
        onMain {
            val current = presence ?: return@onMain
            val snapshot = current.snapshot
            val kind = if (snapshot.isMuted) SystemCallCommandKind.unmute else SystemCallCommandKind.mute
            lastResult = current.handle(kind, source = source, presenceSession = snapshot.presenceSession)
        }
    }

    fun returnToCall(presenceSession: Int) {
        handle(SystemCallCommandKind.returnToCall, SystemCallSource.notification, presenceSession)
    }

    fun reportForegroundServiceTypes(microphone: Boolean, camera: Boolean) {
        onMain { presence?.reportForegroundServiceTypes(microphone = microphone, camera = camera) }
    }

    internal fun reportSurface(status: CallSurfaceStatus) {
        onMain { presence?.reportSurface(CallSystemSurfaceKind.androidNotification, status = status) }
    }

    private fun handleCurrentOnMain(kind: SystemCallCommandKind, source: SystemCallSource) {
        val current = presence ?: return
        lastResult = current.handle(kind, source = source, presenceSession = current.snapshot.presenceSession)
    }

    private inline fun onMain(crossinline block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            block()
        } else {
            mainHandler.post { block() }
        }
    }
}
