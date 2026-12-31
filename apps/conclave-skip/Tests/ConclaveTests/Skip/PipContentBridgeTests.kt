package conclave.module

import androidx.compose.ui.semantics.SemanticsProperties
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33])
class PipContentBridgeTests {
    private val compose by lazy { ComposeTestStage() }
    private val stage = StagePresenter(shell = MeetingShellPresenter(defaults = IsolatedDefaults.make()))

    @After
    fun close() = compose.close()

    private fun call(sharer: String = "", shareVideoKey: String = ""): StageInputs {
        val people = listOf("you" to "You", "maya" to "Maya", "leo" to "Leo").mapIndexed { serial, (id, name) ->
            StageParticipantInput.make(userId = id, displayName = name, isLocal = id == "you", isScreenSharing = id == sharer,
                joinSerial = serial, shareVideoKey = if (id == sharer) shareVideoKey else "")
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

        stage.pip.pictureReady(slotId = "share:leo")
        assertEquals("[ds_is_presenting]", words())
    }
}
