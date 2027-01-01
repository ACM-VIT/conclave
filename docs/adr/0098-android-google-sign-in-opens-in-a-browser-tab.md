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
- Another app can declare the same redirect scheme. It would get a code that it cannot redeem, because the verifier never leaves this app.
- The website must be deployed before an app build with this change.
