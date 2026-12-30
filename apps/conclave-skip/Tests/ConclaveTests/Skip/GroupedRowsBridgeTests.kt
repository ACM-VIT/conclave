package conclave.module

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.height
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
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
class GroupedRowsBridgeTests {
    private val stage by lazy { ComposeTestStage() }

    @After fun dispose() = stage.close()

    @Test fun aRowIsRoundWhereItsGroupStartsAndEnds() {
        val items = listOf("header", "a", "b", "c", "gap", "alone", "footer", "last")
        val edges = items.indices.map { groupedRowEdges(items, it) { item -> item !in setOf("header", "gap", "footer") } }
        assertNull(edges[0])
        assertEquals(GroupedRowEdges(first = true, last = false), edges[1])
        assertEquals(GroupedRowEdges(first = false, last = false), edges[2])
        assertEquals(GroupedRowEdges(first = false, last = true), edges[3])
        assertNull(edges[4])
        assertEquals(GroupedRowEdges(first = true, last = true), edges[5])
        assertEquals(GroupedRowEdges(first = true, last = true), edges[7])
    }

    @Test fun theRowAndItsSwitchAreTwoTargetsWithTheirOwnNames() {
        var opened = 0
        val changes = mutableListOf<Boolean>()
        stage.show {
            GroupedSplitSwitchRow("Chat assistant", "GPT-6.1 Sol", checked = true, identifier = "use", icon = ConclaveIcons.AutoAwesomeFill1,
                onClick = { opened += 1 }, onCheckedChange = { changes += it })
        }
        val row = stage.tagged("use")
        val switch = stage.tagged("use.switch")
        assertEquals(Role.Button, row.config.getOrNull(SemanticsProperties.Role))
        assertEquals(listOf("Chat assistant", "GPT-6.1 Sol"), row.config.getOrNull(SemanticsProperties.Text)?.map { it.text })
        assertEquals(Role.Switch, switch.config.getOrNull(SemanticsProperties.Role))
        assertEquals(listOf("Chat assistant"), switch.config.getOrNull(SemanticsProperties.ContentDescription))
        assertEquals(ToggleableState.On, switch.config.getOrNull(SemanticsProperties.ToggleableState))
        val least = 48 * stage.density
        for (target in listOf(row, switch)) {
            assertTrue(target.boundsInRoot.height >= least)
            assertTrue(target.boundsInRoot.width >= least)
        }
        assertTrue("the two targets do not overlap", row.boundsInRoot.right <= switch.boundsInRoot.left)
        stage.press(row)
        assertEquals(1, opened)
        assertTrue(changes.isEmpty())
        stage.press(switch)
        assertEquals(1, opened)
        assertEquals(listOf(false), changes)
    }

    @Test fun savingShowsOnTheRowWithoutMovingAnything() {
        var saving by mutableStateOf(false)
        var presses = 0
        stage.show {
            Column {
                GroupedSplitSwitchRow("Live notes", "OpenAI", checked = saving, identifier = "split", icon = ConclaveIcons.DescriptionFill1,
                    onClick = {}, pending = saving, onCheckedChange = { presses += 1 })
                GroupedSwitchRow("Lock meeting", saving, "switch", pending = saving, pendingState = "Updating") { presses += 1 }
                GroupedActionRow("Mute everyone", "action", { presses += 1 }, pending = saving)
            }
        }
        val tags = listOf("split", "split.switch", "switch", "action")
        val before = tags.map { stage.tagged(it).boundsInRoot }
        saving = true
        stage.settle()
        assertEquals(before, tags.map { stage.tagged(it).boundsInRoot })
        assertEquals("Updating", stage.tagged("switch").config.getOrNull(SemanticsProperties.StateDescription))
        for (tag in tags.drop(1)) {
            val node = stage.tagged(tag)
            assertTrue("$tag waits for the answer", node.config.getOrNull(SemanticsProperties.Disabled) != null)
            assertTrue("$tag says that it waits", node.config.getOrNull(SemanticsProperties.StateDescription) != null)
        }
        assertFalse("the details stay open to a tap", stage.tagged("split").config.getOrNull(SemanticsProperties.Disabled) != null)
        assertEquals(0, presses)
    }

    @Test fun choosingAnAudioOutputMovesNoRow() {
        val speaker = ConclaveAudioRouteRow(id = "speaker", kind = "speaker", name = "Speaker", selected = true)
        val buds = ConclaveAudioRouteRow(id = "buds", kind = "bluetooth", name = "Buds", selected = false)
        var rows by mutableStateOf(listOf(speaker, buds))
        val chosen = mutableListOf<String>()
        stage.show { AudioRouteList(rows, "routes", "Switching") { chosen += it.id } }
        val tags = listOf("routes.speaker", "routes.buds")
        val before = tags.map { stage.tagged(it).boundsInRoot }
        assertEquals(listOf(true, false), tags.map { stage.tagged(it).config.getOrNull(SemanticsProperties.Selected) })
        stage.press(stage.tagged("routes.buds"))
        assertEquals(listOf("buds"), chosen)
        rows = listOf(speaker, buds.copy(pending = true))
        stage.settle()
        assertEquals(before, tags.map { stage.tagged(it).boundsInRoot })
        assertEquals("Switching", stage.tagged("routes.buds").config.getOrNull(SemanticsProperties.StateDescription))
        rows = listOf(speaker.copy(selected = false), buds.copy(selected = true))
        stage.settle()
        assertEquals(before, tags.map { stage.tagged(it).boundsInRoot })
    }

    @Test fun theTitleSitsBesideTheBackArrowOnEveryPage() {
        var page by mutableStateOf("Settings")
        var subtitle by mutableStateOf("")
        stage.show {
            ConclavePageTitleBar(page, navigationIcon = { ConclaveIconButton("Back", ConclaveIcons.ArrowBackFill0, "back", {}) },
                modifier = Modifier.testTag("bar"), titleModifier = Modifier.testTag("title"),
                subtitle = { if (subtitle.isNotEmpty()) Text(subtitle) })
        }
        val bar = stage.tagged("bar").boundsInRoot
        val first = stage.tagged("title").boundsInRoot
        val back = stage.tagged("back").boundsInRoot
        assertTrue("the title starts after the arrow", first.left >= back.right)
        assertEquals("both share one line", back.center.y, first.center.y, 1f)
        page = "Host controls"
        stage.settle()
        assertEquals(first.topLeft, stage.tagged("title").boundsInRoot.topLeft)
        subtitle = "3 people"
        stage.settle()
        assertEquals(bar, stage.tagged("bar").boundsInRoot)
        assertEquals(first.left, stage.tagged("title").boundsInRoot.left)
    }

    @Test fun goingBackInsideAPanelDoesNotStartItsRequestsAgain() {
        var page by mutableStateOf("Activities")
        var starts = 0
        stage.show {
            InCallPage(title = page, variant = InCallPageVariant.Overlay, hasComposer = false, miniTile = null, onClose = {}, onMounted = {},
                onDisposed = {}, contentMode = InCallPageContent.lazyList) {
                LaunchedEffect(Unit) { starts += 1 }
                Text(page)
            }
        }
        stage.settle()
        page = "Whiteboard"
        stage.settle()
        page = "Activities"
        stage.settle()
        assertEquals(1, starts)
    }

    @Test fun aSettingsPageOpensAtItsTop() {
        val settings = SettingsPresenter(scope = SettingsScope.call, platform = SettingsPlatform.android,
            defaults = skip.foundation.UserDefaults(suiteName = "settings-page-top"))
        var page by mutableStateOf<String?>(null)
        stage.show {
            Box(Modifier.height(200.dp)) {
                SettingsPageContent(settings, null, null, page, PaddingValues(0.dp), remember { SnackbarHostState() }, onPush = {})
            }
        }
        fun position(route: SettingsRoute) =
            stage.tagged("settings.${route.rawValue}").config[SemanticsProperties.VerticalScrollAxisRange].value()
        stage.tagged("settings.root").config[SemanticsActions.ScrollBy].action!!.invoke(0f, 300f)
        stage.settle()
        assertTrue(position(SettingsRoute.root) > 0f)
        page = SettingsRoute.general.rawValue
        stage.settle()
        assertEquals(0f, position(SettingsRoute.general))
    }
}
