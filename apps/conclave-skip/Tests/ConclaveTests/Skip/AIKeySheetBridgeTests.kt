package conclave.module

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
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

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class AIKeySheetBridgeTests {
    private val stage by lazy { ComposeTestStage() }
    private val pasted = "sk-proj-AbCdEfGhIjKlMn3f9a"

    @After fun dispose() = stage.close()

    @Test fun nothingMovesWhileAKeyIsCheckedAndRefused() = expectNothingMoves(fontScale = 1f)

    @Test fun nothingMovesAtTheLargestTextEither() = expectNothingMoves(fontScale = 2f)

    private fun expectNothingMoves(fontScale: Float) {
        val editor = show(presenter(), fontScale) { it.openKey(RoomAIProvider.openai, on = AIConsentHost.panel) }.editor
        val buttons = listOf("ai.key.get", "ai.key.add")
        val field = heights("ai.key.field")
        val before = buttons.map { stage.tagged(it).boundsInRoot }
        editor.pasteKey(pasted)
        stage.settle()
        assertEquals("with a key", before, buttons.map { stage.tagged(it).boundsInRoot })
        assertTrue(editor.begin())
        stage.settle()
        assertEquals("while it is checked", before, buttons.map { stage.tagged(it).boundsInRoot })
        assertTrue(spoken(stage.tagged("ai.key.add")).contains("[ai_checking]"))
        editor.finish(RoomAIConfigureResponse(state = null, error = "OpenAI didn't accept this key."))
        stage.settle()
        assertEquals("once it is refused", before, buttons.map { stage.tagged(it).boundsInRoot })
        assertEquals(field, heights("ai.key.field"))
        assertTrue(spoken(stage.tagged("ai.key.field")).contains("OpenAI didn't accept this key."))
    }

    @Test fun theEndOfAKeyIsShownButNeverReadOut() {
        val editor = show(presenter()) { it.openKey(RoomAIProvider.openai, on = AIConsentHost.panel) }.editor
        editor.pasteKey(pasted)
        stage.settle()
        assertTrue(editor.shortForm.endsWith("3f9a"))
        val said = stage.nodes().flatMap { spoken(it) }
        assertTrue("no spoken text carries a part of the key: $said", said.none { it.contains("3f9a") || it.contains("sk-proj") })
        assertNotNull(stage.tagged("ai.key.field").config.getOrNull(SemanticsProperties.Password))
    }

    @Test fun pasteFillsTheFieldAndClearEmptiesIt() {
        clipboard().setPrimaryClip(ClipData.newPlainText("", " $pasted\n"))
        val editor = show(presenter()) { it.openKey(RoomAIProvider.openai, on = AIConsentHost.panel) }.editor
        stage.press(stage.tagged("ai.key.paste"))
        stage.settle()
        assertEquals(pasted, editor.key)
        assertNull(stage.find("ai.key.paste"))
        stage.press(stage.tagged("ai.key.field.clear"))
        stage.settle()
        assertEquals("", editor.key)
        assertNotNull(stage.find("ai.key.paste"))
    }

    @Test fun pasteIsAwayWhenThereIsNothingToPaste() {
        clipboard().clearPrimaryClip()
        show(presenter()) { it.openKey(RoomAIProvider.openai, on = AIConsentHost.panel) }
        assertNull(stage.find("ai.key.paste"))
        assertNotNull(stage.find("ai.key.field"))
    }

    @Test fun yourOwnKeySaysThatYouPayAndCanBeRemoved() {
        show(presenter(owner = "me")) { it.openKey(RoomAIProvider.openai, on = AIConsentHost.panel) }
        assertEquals(listOf("[ai_key_mine]"), spoken(stage.tagged("ai.key")))
        assertNotNull(stage.find("ai.key.remove"))
        assertTrue(everythingSaid().contains("[ai_key_terms]"))
    }

    @Test fun someoneElsesKeyDoesNotSayThatYouPayAndOffersNoRemoval() {
        val named = presenter(owner = "bob").apply {
            personName = { "Maya" }
            openKey(RoomAIProvider.openai, on = AIConsentHost.panel)
        }
        show(presenter(owner = "bob")) { it.openKey(RoomAIProvider.openai, on = AIConsentHost.panel) }
        assertEquals(listOf("[ai_key_added]"), spoken(stage.tagged("ai.key")))
        stage.show { AIKeySheetContent(named, named.request(AIConsentHost.panel)!!) }
        assertEquals(listOf("[ai_key_added_by]"), spoken(stage.tagged("ai.key")))
        assertNull(stage.find("ai.key.remove"))
        assertFalse(everythingSaid().contains("[ai_key_terms]"))
    }

    @Test fun liveNotesNameWhatTheKeyIsForUntilItNamesItsCompany() {
        val editor = show(presenter()) { it.openKey(RoomAIUse.notes, on = AIConsentHost.panel) }.editor
        assertTrue(everythingSaid().containsAll(listOf("[ai_use_notes]", "[ai_listens_with_names]")))
        val field = heights("ai.key.field")
        editor.pasteKey("sk_AbCdEfGhIjKl9876")
        stage.settle()
        assertTrue(everythingSaid().containsAll(listOf("Sarvam", "[ai_for_sarvam]")))
        assertEquals(field, heights("ai.key.field"))
    }

    private fun heights(tag: String): Pair<Float, Float> = stage.tagged(tag).boundsInRoot.let { it.top to it.bottom }

    private fun everythingSaid(): List<String> = stage.nodes().flatMap { spoken(it) }

    private fun spoken(node: SemanticsNode): List<String> =
        (node.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: emptyList()) +
            (node.config.getOrNull(SemanticsProperties.ContentDescription) ?: emptyList()) +
            listOfNotNull(node.config.getOrNull(SemanticsProperties.EditableText)?.text, node.config.getOrNull(SemanticsProperties.Error))

    private fun clipboard() = stage.activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

    private fun presenter(owner: String? = null) = RoomAIPresenter().apply {
        apply(RoomAIInputs.make(callSession = 1, userId = "me", isHost = false))
        applyRoom(if (owner == null) RoomAIState() else RoomAIState(openai = RoomAIKey(source = "room", ownerId = owner)))
    }

    private fun show(roomAI: RoomAIPresenter, fontScale: Float = 1f, open: (RoomAIPresenter) -> Unit): RoomAIKeyRequest {
        open(roomAI)
        val request = roomAI.request(AIConsentHost.panel)!!
        stage.show {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) { AIKeySheetContent(roomAI, request) }
        }
        return request
    }
}
