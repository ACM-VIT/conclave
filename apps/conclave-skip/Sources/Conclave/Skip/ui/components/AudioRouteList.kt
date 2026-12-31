package conclave.module

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SheetState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp

internal data class ConclaveAudioRouteRow(
    val id: String, val kind: String, val name: String, val selected: Boolean, val pending: Boolean = false,
    val supporting: String? = null,
)

private fun audioRouteRowIcon(kind: String): ImageVector = when (kind) {
    "receiver" -> ConclaveIcons.PhoneInTalkFill1
    "wired" -> ConclaveIcons.HeadphonesFill1
    "speaker" -> ConclaveIcons.VolumeUpFill1
    else -> conclaveRouteIcon(kind)
}

@Composable
internal fun AudioRouteList(
    rows: List<ConclaveAudioRouteRow>, identifier: String, switchingDescription: String, onSelect: (ConclaveAudioRouteRow) -> Unit,
) {
    GroupedRowStack(Modifier.testTag(identifier).selectableGroup()) {
        for (row in rows) {
            key(row.id) {
                val rowIdentifier = "$identifier.${row.id}"
                GroupedRow(
                    Modifier.testTag(rowIdentifier).selectable(selected = row.selected, role = Role.RadioButton, onClick = { onSelect(row) })
                        .semantics { if (row.pending) stateDescription = switchingDescription },
                    leading = { GroupedRowIcon(audioRouteRowIcon(row.kind)) },
                    trailing = {
                        Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
                            if (row.pending) GroupedRowSpinner(shown = true) else RadioButton(selected = row.selected, onClick = null)
                        }
                    },
                ) { GroupedRowText(row.name, rowIdentifier, row.supporting, valueLine = "$rowIdentifier.supporting") }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AudioRouteSheetFrame(
    title: String, identifier: String, sheetState: SheetState, lightBars: Boolean, onDismiss: () -> Unit, content: @Composable () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.groupedRowSheet,
        contentColor = MaterialTheme.colorScheme.onSurface,
        tonalElevation = 0.dp,
        dragHandle = { BottomSheetDefaults.DragHandle() },

        properties = ModalBottomSheetProperties(isAppearanceLightStatusBars = lightBars, isAppearanceLightNavigationBars = lightBars),
    ) {

        NativeSemanticsPopupRoot(identifier)
        Column(
            Modifier.fillMaxWidth().widthIn(max = 640.dp).align(Alignment.CenterHorizontally)
                .verticalScroll(rememberScrollState()).testTag(identifier).semantics { this.paneTitle = title },
        ) {
            Text(title, style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 16.dp).semantics { heading() })
            content()
            GroupedRowGap()
        }
    }
}
