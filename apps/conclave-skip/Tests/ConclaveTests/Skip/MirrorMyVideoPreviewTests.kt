package conclave.module

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import skip.foundation.ProcessInfo

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class MirrorMyVideoPreviewTests {
    private val app get() = RuntimeEnvironment.getApplication()

    @Before fun launch() {
        ProcessInfo.launch(app)
        LocalVideoMirrorPreference.shared.update(true)
    }

    @After fun restore() = LocalVideoMirrorPreference.shared.update(true)

    @Test fun theFrontCameraPreviewKeepsTheMirroringOfTheSystemWhenTheChoiceIsOn() {
        val controller = LocalPreviewController()
        val view = controller.makePreviewView(app)
        controller.attach(view)
        assertEquals(1f, view.scaleX, 0f)
    }

    @Test fun theChoiceOffTurnsTheFrontCameraPreviewBack() {
        LocalVideoMirrorPreference.shared.update(false)
        val controller = LocalPreviewController()
        val view = controller.makePreviewView(app)
        controller.attach(view)
        assertEquals(-1f, view.scaleX, 0f)
    }

    @Test fun aChoiceMadeWhileThePreviewIsOpenReachesIt() {
        val controller = LocalPreviewController()
        val view = controller.makePreviewView(app)
        controller.attach(view)
        LocalVideoMirrorPreference.shared.update(false)
        controller.applyMirrorChoice(view)
        assertEquals(-1f, view.scaleX, 0f)
        LocalVideoMirrorPreference.shared.update(true)
        controller.applyMirrorChoice(view)
        assertEquals(1f, view.scaleX, 0f)
    }
}
