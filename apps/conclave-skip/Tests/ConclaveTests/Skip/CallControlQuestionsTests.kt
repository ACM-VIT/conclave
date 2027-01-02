package conclave.module

import androidx.compose.runtime.CompositionLocalProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33], qualifiers = "w411dp-h914dp")
class CallControlQuestionsTests {
    @Test fun aQuestionStaysOnTheScreenWhenTheControlsHide() {
        val call = ControlsFixtureSession(state = ControlsFixtureState.remoteShare)
        val chrome = StageChromeVisibilityState()
        val screen = ComposeTestStage()
        screen.show {
            CompositionLocalProvider(LocalCallControls provides call.controls) {
                StageControls(call.shell, call.stage, chrome, forceScreenReader = false)
            }
        }
        assertEquals(MeetingDispatch.dispatched, call.shell.toggleScreenShare())
        screen.settle()
        assertNotNull(screen.find("control.bar"))
        assertTrue(ShadowDialog.getLatestDialog().isShowing)

        chrome.setCanAutoHide(true)
        chrome.send(ChromeVisibilityEvent.timerFired)
        screen.settle()

        assertNull(screen.find("control.bar"))
        assertTrue(ShadowDialog.getLatestDialog().isShowing)
        screen.close()
    }
}
