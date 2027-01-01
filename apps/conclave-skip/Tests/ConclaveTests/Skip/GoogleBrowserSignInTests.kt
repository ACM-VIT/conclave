package conclave.module

import android.net.Uri
import java.security.MessageDigest
import java.util.Base64
import okhttp3.FormBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class GoogleBrowserSignInTests {
    private val redirect = "com.acmvit.conclave:/oauthredirect"
    private val results = mutableListOf<String?>()
    private var page = ""

    @After fun clear() = NativeGoogleSignInBridge.cancel()

    private fun begin(opens: Boolean = true) {
        NativeGoogleSignInBridge.begin("android-client", { _, _, _, code, _ -> results.add(code) }) {
            page = it
            opens
        }
    }

    private fun state(): String = Uri.parse(page).getQueryParameter("state").orEmpty()

    @Test fun theCodeIsRedeemedWithTheSecretBehindThePagesChallenge() {
        val signIn = GoogleBrowserSignIn("android-client")
        val sent = Uri.parse(signIn.pageUrl)
        assertEquals("accounts.google.com", sent.host)
        assertEquals("S256", sent.getQueryParameter("code_challenge_method"))
        assertEquals("select_account", sent.getQueryParameter("prompt"))
        assertEquals(redirect, sent.getQueryParameter("redirect_uri"))
        val answer = signIn.read("$redirect?state=${sent.getQueryParameter("state")}&code=4%2Fabc")
        assertEquals(GoogleRedirect.Code("4/abc"), answer)

        val form = signIn.tokenRequest("4/abc").body as FormBody
        val fields = (0 until form.size).associate { form.name(it) to form.value(it) }
        assertEquals("4/abc", fields["code"])
        assertEquals("android-client", fields["client_id"])
        assertEquals(redirect, fields["redirect_uri"])
        val digest = MessageDigest.getInstance("SHA-256").digest(fields.getValue("code_verifier").toByteArray())
        assertEquals(sent.getQueryParameter("code_challenge"), Base64.getUrlEncoder().withoutPadding().encodeToString(digest))
    }

    @Test fun anAnswerForAnotherSignInIsNotRead() {
        val signIn = GoogleBrowserSignIn("android-client")
        assertEquals(GoogleRedirect.Unrelated, signIn.read("$redirect?state=other&code=abc"))
        assertEquals(GoogleRedirect.Unrelated, signIn.read("$redirect?code=abc"))
    }

    @Test fun onlyAnIdentityTokenCounts() {
        assertEquals("a.b.c", GoogleBrowserSignIn.idToken("""{"id_token":"a.b.c","access_token":"x"}"""))
        assertNull(GoogleBrowserSignIn.idToken("""{"access_token":"x"}"""))
        assertNull(GoogleBrowserSignIn.idToken("<html>"))
    }

    @Test fun onlyTheNameOfARefusalIsKept() {
        assertEquals("invalid_grant", GoogleBrowserSignIn.refusal("""{"error":"invalid_grant","error_description":"Bad Request"}"""))
        assertNull(GoogleBrowserSignIn.refusal("""{"error":"code 4/abc for a@b.test"}"""))
        assertNull(GoogleBrowserSignIn.refusal("""{"error":{"message":"x"}}"""))
        assertNull(GoogleBrowserSignIn.refusal("<html>"))
    }

    @Test fun closingThePageEndsTheSignInQuietlyAndOnce() {
        begin()
        NativeGoogleSignInBridge.handleActivityResumed()
        NativeGoogleSignInBridge.handleActivityResumed()
        assertEquals(listOf<String?>(NativeGoogleSignInBridge.ERROR_CANCELLED), results)
    }

    @Test fun refusalsAreTellableFromACancel() {
        begin()
        assertTrue(NativeGoogleSignInBridge.handleRedirect("$redirect?state=${state()}&error=access_denied"))
        begin()
        assertTrue(NativeGoogleSignInBridge.handleRedirect("$redirect?state=${state()}&error=server_error"))
        begin(opens = false)
        assertEquals(
            listOf<String?>(NativeGoogleSignInBridge.ERROR_CANCELLED, NativeGoogleSignInBridge.ERROR_FAILED, NativeGoogleSignInBridge.ERROR_UNAVAILABLE),
            results,
        )
    }

    @Test fun meetingLinksPassThroughAndStrayAnswersDoNot() {
        assertFalse(NativeGoogleSignInBridge.handleRedirect("conclave://meet/abc-def-ghi"))
        assertTrue(NativeGoogleSignInBridge.handleRedirect("$redirect?state=stale&code=abc"))
        assertTrue(results.isEmpty())
    }
}
