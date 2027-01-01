package conclave.module

import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.IOException
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import skip.foundation.ProcessInfo

object NativeGoogleSignInBridge {
    const val ERROR_CANCELLED = "cancelled"
    const val ERROR_NOT_CONFIGURED = "not_configured"
    const val ERROR_UNAVAILABLE = "unavailable"
    const val ERROR_IN_PROGRESS = "in_progress"
    const val ERROR_INVALID_RESPONSE = "invalid_response"
    const val ERROR_FAILED = "failed"

    private class Attempt(
        val signIn: GoogleBrowserSignIn,
        val callback: (String?, String?, String?, String?, String?) -> Unit,
    ) {
        var exchange: Call? = null
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var attempt: Attempt? = null

    fun isAvailable(): Boolean = clientId().isNotEmpty()

    fun requestIdToken(callback: (String?, String?, String?, String?, String?) -> Unit) {
        onMain { begin(clientId(), callback, NativeExternalHandoff::openWebLink) }
    }

    internal fun begin(
        clientId: String,
        callback: (String?, String?, String?, String?, String?) -> Unit,
        openPage: (String) -> Boolean,
    ) {
        if (clientId.isEmpty()) {
            callback(null, null, null, ERROR_NOT_CONFIGURED, "Google Sign-In is not configured for this native build.")
            return
        }
        if (attempt != null) {
            callback(null, null, null, ERROR_IN_PROGRESS, "Google Sign-In is already in progress.")
            return
        }
        val next = Attempt(GoogleBrowserSignIn(clientId), callback)
        attempt = next
        if (!openPage(next.signIn.pageUrl)) finish(next, null, ERROR_UNAVAILABLE, "No browser could open Google Sign-In.")
    }

    fun handleRedirect(url: String): Boolean {
        if (!GoogleBrowserSignIn.isRedirect(url)) return false
        val current = attempt ?: return true
        if (current.exchange != null) return true
        when (val redirect = current.signIn.read(url)) {
            is GoogleRedirect.Code -> exchange(current, redirect.value)
            is GoogleRedirect.Cancelled -> cancel()
            is GoogleRedirect.Refused -> fail(current, redirect.reason)
            is GoogleRedirect.Unrelated -> Unit
        }
        return true
    }

    fun handleActivityResumed() {
        if (attempt?.exchange == null) cancel()
    }

    fun cancel() {
        onMain { attempt?.let { finish(it, null, ERROR_CANCELLED, "Google Sign-In was cancelled.") } }
    }

    private fun exchange(current: Attempt, code: String) {
        val call = AndroidNativeHttpClient.authClient.newCall(current.signIn.tokenRequest(code))
        current.exchange = call
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                mainHandler.post { fail(current, e.javaClass.simpleName) }
            }

            override fun onResponse(call: Call, response: Response) {
                val status = response.code
                val body = try {
                    response.use { it.body.string() }
                } catch (_: IOException) {
                    ""
                }
                val token = GoogleBrowserSignIn.idToken(body)
                mainHandler.post {
                    when {
                        status !in 200..299 -> fail(current, listOfNotNull("status $status", GoogleBrowserSignIn.refusal(body)).joinToString(" "))
                        token == null -> finish(current, null, ERROR_INVALID_RESPONSE, "Google Sign-In did not return an identity token.")
                        else -> finish(current, token, null, null)
                    }
                }
            }
        })
    }

    private fun fail(current: Attempt, reason: String) {
        Log.w("ConclaveAuth", "Google Sign-In failed: $reason")
        finish(current, null, ERROR_FAILED, "Google Sign-In failed.")
    }

    private fun finish(current: Attempt, token: String?, errorCode: String?, error: String?) {
        if (attempt !== current) return
        attempt = null
        current.exchange?.cancel()
        current.callback(token, null, null, errorCode, error)
    }

    private fun onMain(work: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) work() else mainHandler.post(work)
    }

    private fun clientId(): String {
        val key = "GOOGLE_ANDROID_CLIENT_ID"
        val configured = ProcessInfo.processInfo.environment[key] ?: AndroidRuntimeConfig.metadataValue(key)
        return configured.orEmpty().trim()
    }
}
