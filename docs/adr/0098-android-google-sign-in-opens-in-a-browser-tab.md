# 0098. Android Google sign-in opens in a browser tab

- Status: Accepted
- Date: 2027-01-01

## Context

Android used Credential Manager. On the Play build, people picked an account in Google's dialog and then nothing happened. Google reports some refusals as a cancel, and the app stays quiet after a cancel. Credential Manager only works when the project has an Android OAuth client with the signing certificate of the installed build. That certificate cannot be read or changed without the console.

The project already has an Android OAuth client for `com.acmvit.conclave`. Google's authorization endpoint accepts it with a `com.acmvit.conclave:/oauthredirect` redirect, and rejects it with another package's scheme.

## Decision

**The app opens Google's page in a Custom Tab.** It uses the authorization code flow with PKCE and a random state. `GoogleBrowserSignIn` builds the page and the token request, and reads the redirect. `NativeGoogleSignInBridge` owns the one attempt in flight.

**Coming back without an answer is a cancel.** Android delivers the redirect before the activity resumes, so a resume with no code means that the person closed the tab.

**The website accepts tokens made for the Android client.** Its id is public and has a default in `auth.ts`, so no deployment can miss it.

## Consequences

- Sign-in no longer depends on the signing certificate or on Google Play services.
- People see a browser tab instead of a system dialog.
- Another app can declare the same redirect scheme. If it takes the answer to our attempt, it cannot redeem the code, because the verifier never leaves this app.
- A hostile app on the same phone can also start its own attempt with this public client id. If the person then picks an account on Google's page, that app gets a token the website accepts. The iPhone client, which the website also accepts, has the same limit. A redirect to a verified `https` link of ours would close it, and needs the website to run the exchange.
- If Android ends the app while the tab is open, the attempt is lost and the person has to tap the button again. Opening the app from its icon instead of closing the tab counts as a cancel.
- The website must be deployed before an app build with this change.
