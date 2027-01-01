package conclave.module

import android.net.Uri
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import okhttp3.FormBody
import okhttp3.Request
import org.json.JSONException
import org.json.JSONObject

internal sealed interface GoogleRedirect {
    data class Code(val value: String) : GoogleRedirect
    data object Cancelled : GoogleRedirect
    data class Refused(val reason: String) : GoogleRedirect
    data object Unrelated : GoogleRedirect
}

internal class GoogleBrowserSignIn(
    private val clientId: String,
    private val state: String = randomToken(),
    private val verifier: String = randomToken(),
) {
    val pageUrl: String
        get() = Uri.parse(PAGE).buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", REDIRECT)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", "openid email profile")
            .appendQueryParameter("prompt", "select_account")
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray())))
            .appendQueryParameter("code_challenge_method", "S256")
            .build().toString()

    fun read(url: String): GoogleRedirect {
        val uri = Uri.parse(url)
        if (!isRedirect(url) || uri.getQueryParameter("state") != state) return GoogleRedirect.Unrelated
        val error = uri.getQueryParameter("error")
        if (error == "access_denied") return GoogleRedirect.Cancelled
        val code = uri.getQueryParameter("code").orEmpty()
        return if (error == null && code.isNotEmpty()) GoogleRedirect.Code(code) else GoogleRedirect.Refused(error ?: "no code")
    }

    fun tokenRequest(code: String): Request = Request.Builder()
        .url(TOKEN)
        .post(
            FormBody.Builder()
                .add("client_id", clientId)
                .add("redirect_uri", REDIRECT)
                .add("grant_type", "authorization_code")
                .add("code", code)
                .add("code_verifier", verifier)
                .build()
        )
        .build()

    companion object {
        private const val PAGE = "https://accounts.google.com/o/oauth2/v2/auth"
        private const val TOKEN = "https://oauth2.googleapis.com/token"
        private const val REDIRECT = "com.acmvit.conclave:/oauthredirect"

        fun isRedirect(url: String): Boolean = url.substringBefore('?') == REDIRECT

        fun idToken(body: String): String? = try {
            JSONObject(body).optString("id_token").ifBlank { null }
        } catch (_: JSONException) {
            null
        }

        fun refusal(body: String): String? = try {
            JSONObject(body).optString("error").takeIf(ERROR_NAME::matches)
        } catch (_: JSONException) {
            null
        }

        private val ERROR_NAME = Regex("[a-z_]{1,40}")

        private fun randomToken(): String = encode(ByteArray(32).also { SecureRandom().nextBytes(it) })

        private fun encode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }
}
