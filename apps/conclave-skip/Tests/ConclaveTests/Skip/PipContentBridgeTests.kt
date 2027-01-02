package conclave.module

import android.opengl.EGL14
import android.view.View
import android.view.ViewGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.dp
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter
import org.webrtc.VideoTrack

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33], instrumentedPackages = ["org.webrtc"])
class PipContentBridgeTests {
    private val compose by lazy { ComposeTestStage() }
    private val stage = StagePresenter(shell = MeetingShellPresenter(defaults = IsolatedDefaults.make()))
    private val renderers = RendererIdentityLedger()

    @After
    fun close() {
        PipController.inPipMode = false
        compose.close()
        MeetingViewModel.shared.webRTCClient.remoteVideoTracks.removeValue(forKey = "maya")
    }

    private inline fun <reified T> noHandle(): T =
        ReflectionHelpers.callConstructor(T::class.java, ClassParameter.from(Long::class.javaPrimitiveType, 0L))

    private fun prepareScreen() {
        EGL14.EGL_NO_DISPLAY = noHandle()
        EGL14.EGL_NO_CONTEXT = noHandle()
        EGL14.EGL_NO_SURFACE = noHandle()
        stage.setViewport(stageViewportFrom(width = 360.0, height = 800.0, top = 24.0, bottom = 48.0, leading = 0.0, trailing = 0.0))
    }

    private fun showStage() {
        prepareScreen()
        val chrome = StageChromeVisibilityState()
        val live = StageRenderers(renderers, RendererProbePattern.none, usesProbes = false)
        compose.show {
            CompositionLocalProvider(LocalRendererLedger provides renderers) {
                Box(Modifier.requiredSize(220.dp)) { StageCanvas(stage, live, chrome) }
            }
        }
    }

    private fun openWindow() {
        PipController.inPipMode = true
        stage.pip.setShowing(true)
        compose.settle()
        assertEquals("p:maya", stage.pip.shown.slotId)
    }

    private fun call(sharer: String = "", shareVideoKey: String = "", mayasCamera: String = "", isMayasCameraOff: Boolean = true): StageInputs {
        val people = listOf("you" to "You", "maya" to "Maya", "leo" to "Leo").mapIndexed { serial, (id, name) ->
            StageParticipantInput.make(userId = id, displayName = name, isLocal = id == "you", isScreenSharing = id == sharer,
                isCameraOff = id != "maya" || isMayasCameraOff, joinSerial = serial, videoKey = if (id == "maya") mayasCamera else "", shareVideoKey = if (id == sharer) shareVideoKey else "")
        }
        return StageInputs.make(callSession = 1, isInCall = true, localUserId = "you", participants = skip.lib.Array(people),
            screenShareUserId = sharer)
    }

    private fun words(): String {
        compose.settle()
        return compose.tagged("pip.content").config[SemanticsProperties.ContentDescription].single()
    }

    @Test
    fun aShareTakesTheWindowOnlyWithItsFirstPicture() {
        stage.apply(call())
        stage.pip.setShowing(true)
        compose.show { NativePipOverlay(stage, PipStatus.none) }
        assertEquals("Maya", words())

        stage.apply(call(sharer = "leo"))
        assertEquals("Maya", words())
        stage.apply(call(sharer = "leo", shareVideoKey = "screen"))
        assertEquals("Maya", words())

        stage.pip.pictureReady(slotId = "share:leo", videoKey = stage.pip.nextVideoKey)
        assertEquals("[ds_is_presenting]", words())
    }

    @Test
    fun aShareThatStartsLeavesThePersonInTheWindowOnTheSameSurface() {
        MeetingViewModel.shared.webRTCClient.remoteVideoTracks["maya"] =
            VideoTrackWrapper(id = "camera", userId = "maya", isLocal = false, track = VideoTrack(1L))
        stage.apply(call(mayasCamera = "camera"))
        showStage()
        openWindow()
        val surface = renderers.serial("stage:p:maya")
        assertNotNull(surface)

        stage.apply(call(sharer = "leo", mayasCamera = "camera"))
        compose.settle()
        assertEquals(StageKind.presentation, stage.layout.kind)
        assertEquals("p:maya", stage.pip.shown.slotId)
        assertEquals(surface, renderers.serial("stage:p:maya"))
    }

    @Test
    fun aPersonWhoComesIntoTheWindowDuringAShareDoesNotFadeWithTheControls() {
        stage.apply(call(sharer = "leo"))
        openWindow()
        showStage()
        assertEquals(StageKind.presentation, stage.layout.kind)
        assertTrue(renderers.compositions("p:maya") > 0)
        assertNull(renderers.serial("stage:p:maya"))
    }

    private fun mayaSends(id: String) {
        MeetingViewModel.shared.webRTCClient.remoteVideoTracks["maya"] =
            VideoTrackWrapper(id = id, userId = "maya", isLocal = false, track = VideoTrack(1L))
        stage.apply(call(mayasCamera = id, isMayasCameraOff = false))
        compose.settle()
    }

    private fun showsMayasAvatar(): Boolean {
        compose.settle()
        return compose.nodes(merged = false).any { it.config.getOrNull(SemanticsProperties.TestTag) == "stage.avatar.p:maya" }
    }

    private fun videoHosts(view: View): List<VideoHost> =
        listOfNotNull(view as? VideoHost) + if (view is ViewGroup) (0 until view.childCount).flatMap { videoHosts(view.getChildAt(it)) } else emptyList()

    private fun mayasPictureNotice(): () -> Unit = videoHosts(compose.activity.window.decorView).firstNotNullOf { it.onPicture }

    @Test
    fun aTileShowsTheAvatarUntilItsFirstPictureAndNotForAReplacedTrack() {
        stage.apply(call(isMayasCameraOff = false))
        showStage()
        assertTrue(showsMayasAvatar())
        mayaSends("camera")
        assertTrue(showsMayasAvatar())
        mayasPictureNotice()()
        assertFalse(showsMayasAvatar())
        mayaSends("camera-2")
        assertFalse(showsMayasAvatar())
        stage.apply(call(isMayasCameraOff = false))
        assertTrue(showsMayasAvatar())
    }

    @Test
    fun aCameraTurnedOffAndOnWithinOneFrameWaitsForANewPictureOnTheSameTrack() {
        showStage()
        mayaSends("camera")
        val before = mayasPictureNotice()
        before()
        assertFalse(showsMayasAvatar())
        stage.apply(call())
        stage.apply(call(mayasCamera = "camera", isMayasCameraOff = false))
        assertTrue(showsMayasAvatar())
        before()
        assertTrue(showsMayasAvatar())
        mayasPictureNotice()()
        assertFalse(showsMayasAvatar())
    }

    @Test
    fun theWindowShowsTheAvatarUntilTheFirstPicture() {
        mayaSends("camera")
        stage.pip.setShowing(true)
        compose.show { NativePipOverlay(stage, PipStatus.none) }
        assertEquals("Maya", words())
        val picture = stage.tileChrome.entry("maya").picture
        picture.drawn(inTurn = picture.turn)
        assertEquals("[sys_pip_content]", words())
    }

    private fun mayasFaceInTheSmallWindow(): Boolean {
        compose.settle()
        val seed = stage.tileChrome.entry("maya").model.avatarSeed
        return compose.nodes(merged = false).any { it.config.getOrNull(SemanticsProperties.TestTag) == "call.miniTile.face.$seed" }
    }

    private fun openChatOverTheCall() {
        prepareScreen()
        val slot = stage.layout.slots.first { it.userId == "maya" }!!
        compose.show { StageMiniTileVideo(stage, slot) }
    }

    private fun mayasPictureStalls(isStalled: Boolean) {
        MeetingViewModel.shared.webRTCClient.remoteVideoTracks["maya"]!!.isReceivingFrames = !isStalled
    }

    @Test
    fun theSmallWindowOverTheChatShowsThePersonsFaceUntilItsOwnFirstPicture() {
        mayaSends("camera")
        val stagePicture = stage.tileChrome.entry("maya").picture
        stagePicture.drawn(inTurn = stagePicture.turn)

        openChatOverTheCall()

        assertTrue("an empty box until the picture counts as stuck", mayasFaceInTheSmallWindow())
        mayasPictureNotice()()
        assertFalse(mayasFaceInTheSmallWindow())
    }

    @Test
    fun theSmallWindowOverTheChatShowsThePersonsFaceWhenThePictureStalls() {
        mayaSends("camera")
        openChatOverTheCall()
        mayasPictureNotice()()
        assertFalse(mayasFaceInTheSmallWindow())

        mayasPictureStalls(true)
        assertTrue(mayasFaceInTheSmallWindow())
        mayasPictureStalls(false)
        assertFalse(mayasFaceInTheSmallWindow())
    }

    private fun theSmallWindowWaitsForANewPictureAfter(loss: StageInputs) {
        mayaSends("camera")
        openChatOverTheCall()
        val before = mayasPictureNotice()
        before()
        assertFalse(mayasFaceInTheSmallWindow())

        stage.apply(loss)
        stage.apply(call(mayasCamera = "camera", isMayasCameraOff = false))

        assertTrue("the picture from before is still shown", mayasFaceInTheSmallWindow())
        before()
        assertTrue("a late picture from before counted as new", mayasFaceInTheSmallWindow())
        mayasPictureNotice()()
        assertFalse(mayasFaceInTheSmallWindow())
    }

    @Test
    fun aCameraTurnedOffAndOnWithinOneFrameWaitsForANewPictureInTheSmallWindow() =
        theSmallWindowWaitsForANewPictureAfter(loss = call())

    @Test
    fun aTrackLostAndRegainedWithinOneFrameWaitsForANewPictureInTheSmallWindow() =
        theSmallWindowWaitsForANewPictureAfter(loss = call(isMayasCameraOff = false))

    @Test
    fun aTrackThatArrivesWhileTheChatIsOpenReachesTheSmallWindow() {
        stage.apply(call(isMayasCameraOff = false))
        openChatOverTheCall()
        assertTrue(mayasFaceInTheSmallWindow())

        mayaSends("camera")
        mayasPictureNotice()()

        assertFalse(mayasFaceInTheSmallWindow())
    }
}
