package conclave.module

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch

internal object LobbyRouteRows {

    fun rows(audio: LobbyAudioSnapshot, resolve: (String) -> String): List<ConclaveAudioRouteRow> {
        val rows = mutableListOf<ConclaveAudioRouteRow>()
        for (option in audio.outputs) {
            val name = if (option.name.isNotEmpty()) option.name else resolve(option.kind.rawValue)
            rows.add(ConclaveAudioRouteRow(id = option.id, kind = option.kind.rawValue, name = name,
                selected = option.id == audio.currentOutputId))
        }
        return rows
    }

    fun resourceName(kind: String): String = when (kind) {
        "speaker" -> "ctl_route_speaker"
        "receiver" -> "ctl_route_phone"
        "bluetooth" -> "ctl_route_bluetooth"
        "wired" -> "ctl_route_wired"
        "usb" -> "ctl_route_usb"
        "hearingAid" -> "ctl_route_hearing_aid"
        else -> "ctl_route_speaker"
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun LobbyRouteSheet(rows: List<ConclaveAudioRouteRow>, onSelect: (String) -> Unit, onDismiss: () -> Unit) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    AudioRouteSheetFrame(conclaveString("ds_audio_output"), "lobby.route.dialog", sheetState,
        lightBars = !conclaveUsesDarkAppearance(), onDismiss = onDismiss) {
        GroupedRowGroup {
            AudioRouteList(rows, "lobby.route", switchingDescription = conclaveString("ctl_route_switching")) { chosen ->
                onSelect(chosen.kind)
                scope.launch { sheetState.hide() }.invokeOnCompletion { onDismiss() }
            }
        }
    }
}
