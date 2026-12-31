package conclave.module

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class ParticipantWriteBridgeTests {
    @Test fun changesAreAnnouncedOnceAndRepeatsAreSilent() {
        val state = MeetingState(userId = "local@example.com#local", sessionId = "local")
        var announced = 0
        state.onStageInputChanged = { announced += 1 }
        fun announcedBy(write: () -> Unit): Int {
            val before = announced
            write()
            return announced - before
        }

        assertEquals(1, announcedBy { state.participants["a"] = Participant(id = "a") })
        assertEquals(1, announcedBy { state.participants["a"]?.isMuted = false })
        assertEquals(false, state.participants["a"]?.isMuted)
        assertEquals(0, announcedBy { state.participants["a"]?.isMuted = false })
        assertEquals(1, announcedBy { state.participants["a"]?.isMuted = true })
        assertEquals(1, announcedBy { state.displayNames["a"] = "Asha" })
        assertEquals(0, announcedBy { state.displayNames["a"] = "Asha" })
        assertEquals(1, announcedBy { state.displayNames["a"] = "Asha Rao" })
    }
}
