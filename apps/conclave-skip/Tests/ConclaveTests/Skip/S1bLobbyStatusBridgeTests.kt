package conclave.module

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class S1bLobbyStatusBridgeTests {
    private val permissionConfigs = listOf(
        Pair(MediaPermissionState.granted, false), Pair(MediaPermissionState.notDetermined, true),
        Pair(MediaPermissionState.denied, true), Pair(MediaPermissionState.denied, false),
        Pair(MediaPermissionState.restricted, false), Pair(MediaPermissionState.unavailable, false),
    )

    private fun media(
        microphone: MediaPermissionState,
        camera: MediaPermissionState,
        askMicrophone: Boolean = false,
        askCamera: Boolean = false,
    ): LobbyMediaSnapshot = LobbySnapshotPolicy.media(
        routeId = 1, micIntentOn = false, cameraIntentOn = false,
        device = LobbyDeviceInputs.initial.withPermissions(microphone = microphone, camera = camera,
            canAskAgainMicrophone = askMicrophone, canAskAgainCamera = askCamera),
        avatarName = "Avery", avatarSeed = "",
    )

    private fun row(
        kind: LobbyStatusRowKind,
        action: LobbyStatusRowAction,
        restricted: Boolean = false,
        mediaKind: LobbyMediaKind = LobbyMediaKind.microphone,
    ): LobbyStatusRowModel = LobbyStatusRowModel(kind = kind, mediaKind = mediaKind, restricted = restricted, action = action)

    private fun shown(media: LobbyMediaSnapshot?, android: Boolean): LobbyStatusRowModel? =
        LobbyStatusPolicy.row(media = media, supportsRationale = android)

    private fun expectedAction(priming: PermissionPrimingKind): LobbyStatusRowAction = when (priming) {
        PermissionPrimingKind.rationale -> LobbyStatusRowAction.allow
        PermissionPrimingKind.openSettings -> LobbyStatusRowAction.openSettings
        else -> LobbyStatusRowAction.none
    }

    @Test fun rowsFollowTheMergeRuleForEveryPrimingPairOnBothPlatforms() {
        assertTrue(PermissionPrimingPolicy.platformSupportsRationale)
        for (android in listOf(true, false)) {
            for (mic in permissionConfigs) {
                for (camera in permissionConfigs) {
                    val result = shown(media(mic.first, camera.first, askMicrophone = mic.second, askCamera = camera.second), android)
                    val label = "$android ${mic.first.rawValue} ${mic.second} ${camera.first.rawValue} ${camera.second}"
                    val micPriming = PermissionPrimingPolicy.priming(permission = mic.first, canAskAgain = mic.second,
                        supportsRationale = android, rationaleDismissed = false)
                    val cameraPriming = PermissionPrimingPolicy.priming(permission = camera.first, canAskAgain = camera.second,
                        supportsRationale = android, rationaleDismissed = false)
                    val bothRestricted = micPriming == PermissionPrimingKind.restricted
                    val expected: LobbyStatusRowModel? = if (micPriming == cameraPriming &&
                        (micPriming == PermissionPrimingKind.openSettings || micPriming == PermissionPrimingKind.restricted)) {
                        row(LobbyStatusRowKind.media,
                            if (bothRestricted) LobbyStatusRowAction.none else LobbyStatusRowAction.openSettings,
                            restricted = bothRestricted)
                    } else if (expectedAction(micPriming) != LobbyStatusRowAction.none) {
                        row(LobbyStatusRowKind.microphone, expectedAction(micPriming))
                    } else if (expectedAction(cameraPriming) != LobbyStatusRowAction.none) {
                        row(LobbyStatusRowKind.camera, expectedAction(cameraPriming), mediaKind = LobbyMediaKind.camera)
                    } else if (micPriming == PermissionPrimingKind.restricted) {
                        row(LobbyStatusRowKind.microphone, LobbyStatusRowAction.none, restricted = true)
                    } else if (cameraPriming == PermissionPrimingKind.restricted) {
                        row(LobbyStatusRowKind.camera, LobbyStatusRowAction.none, restricted = true, mediaKind = LobbyMediaKind.camera)
                    } else {
                        null
                    }
                    assertEquals(label, expected, result)
                    if (micPriming == PermissionPrimingKind.rationale || cameraPriming == PermissionPrimingKind.rationale) {
                        assertNotEquals("$label: no merged row when either priming is askable", LobbyStatusRowKind.media, result?.kind)
                    }
                    if ((micPriming == PermissionPrimingKind.restricted && cameraPriming == PermissionPrimingKind.openSettings) ||
                        (micPriming == PermissionPrimingKind.openSettings && cameraPriming == PermissionPrimingKind.restricted)) {
                        assertEquals("$label: a restricted permission never shares a row with a Settings fix", false, result?.restricted)
                        assertEquals(label, LobbyStatusRowAction.openSettings, result?.action)
                    }
                    if (!android) assertNotEquals("$label: iOS has no Allow", LobbyStatusRowAction.allow, result?.action)
                }
            }
        }
    }

    @Test fun rowVectorsForTheOwnerStates() {
        val denied = MediaPermissionState.denied
        val restricted = MediaPermissionState.restricted
        val granted = MediaPermissionState.granted
        val notDetermined = MediaPermissionState.notDetermined
        assertEquals(row(LobbyStatusRowKind.media, LobbyStatusRowAction.openSettings), shown(media(denied, denied), android = false))
        assertEquals(row(LobbyStatusRowKind.media, LobbyStatusRowAction.openSettings), shown(media(denied, denied), android = true))
        assertEquals("iOS has no rationale, so both denied always merge",
            row(LobbyStatusRowKind.media, LobbyStatusRowAction.openSettings),
            shown(media(denied, denied, askMicrophone = true, askCamera = true), android = false))
        assertEquals("Allow asks for the microphone alone", row(LobbyStatusRowKind.microphone, LobbyStatusRowAction.allow),
            shown(media(denied, denied, askMicrophone = true, askCamera = true), android = true))
        assertEquals(row(LobbyStatusRowKind.microphone, LobbyStatusRowAction.openSettings),
            shown(media(denied, denied, askMicrophone = false, askCamera = true), android = true))
        assertEquals(row(LobbyStatusRowKind.microphone, LobbyStatusRowAction.allow),
            shown(media(denied, denied, askMicrophone = true, askCamera = false), android = true))
        assertEquals(row(LobbyStatusRowKind.camera, LobbyStatusRowAction.openSettings, mediaKind = LobbyMediaKind.camera),
            shown(media(granted, denied), android = false))
        assertEquals(row(LobbyStatusRowKind.camera, LobbyStatusRowAction.allow, mediaKind = LobbyMediaKind.camera),
            shown(media(notDetermined, denied, askCamera = true), android = true))
        assertEquals(row(LobbyStatusRowKind.camera, LobbyStatusRowAction.openSettings, mediaKind = LobbyMediaKind.camera),
            shown(media(restricted, denied), android = false))
        assertEquals(row(LobbyStatusRowKind.camera, LobbyStatusRowAction.openSettings, mediaKind = LobbyMediaKind.camera),
            shown(media(restricted, denied), android = true))
        assertEquals(row(LobbyStatusRowKind.media, LobbyStatusRowAction.none, restricted = true),
            shown(media(restricted, restricted), android = true))
        assertEquals(row(LobbyStatusRowKind.microphone, LobbyStatusRowAction.none, restricted = true),
            shown(media(restricted, notDetermined), android = false))
        assertEquals(row(LobbyStatusRowKind.microphone, LobbyStatusRowAction.none, restricted = true),
            shown(media(restricted, notDetermined), android = true))
        assertEquals(row(LobbyStatusRowKind.camera, LobbyStatusRowAction.none, restricted = true, mediaKind = LobbyMediaKind.camera),
            shown(media(granted, restricted), android = false))
        assertEquals(row(LobbyStatusRowKind.camera, LobbyStatusRowAction.none, restricted = true, mediaKind = LobbyMediaKind.camera),
            shown(media(granted, restricted), android = true))
        assertNull("camera unavailable is the tile's label, not a row", shown(media(granted, MediaPermissionState.unavailable), android = false))
        assertNull(shown(media(granted, MediaPermissionState.unavailable), android = true))
        assertNull("the toggle asks; nothing is said before",
            shown(media(notDetermined, notDetermined, askMicrophone = true, askCamera = true), android = true))
        assertNull(shown(null, android = true))
    }
}
