package conclave.module

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AudioRouteSheet(controls: CallControlsPresenter, stage: StagePresenter, onDismiss: () -> Unit) {
    HostingTheme(inCall = true) {
        val cache = remember(controls) { AudioRouteCache(controls) }
        val route = cache.current()
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        val scope = rememberCoroutineScope()
        val haptics = rememberConclaveHaptics()

        var requestedId by remember { mutableStateOf("") }
        val title = conclaveString("ctl_audio_output")
        val switching = conclaveString("ctl_route_switching")
        val connecting = conclaveString("ctl_route_connecting")
        val allowAccess = conclaveString("ctl_route_bt_allow")
        val allowInSettings = conclaveString("ctl_route_bt_allow_settings")
        val rows = mutableListOf<ConclaveAudioRouteRow>()
        for (row in route.rows) {
            val name = if (row.name.isNotEmpty()) row.name else conclaveString(callRouteKindResourceName(row.kind))
            val supporting = when (row.line) {
                AudioRouteRowLine.connecting -> connecting
                AudioRouteRowLine.allowAccess -> allowAccess
                AudioRouteRowLine.allowAccessInSettings -> allowInSettings
                else -> null
            }
            rows.add(ConclaveAudioRouteRow(id = row.id, kind = row.kind.rawValue, name = name, selected = row.isSelected,
                pending = row.isPending, supporting = supporting))
        }
        DisposableEffect(Unit) {

            stage.setTransientChrome(id = ChromeAutoHidePolicy.routeSheet, open = true)
            onDispose { stage.setTransientChrome(id = ChromeAutoHidePolicy.routeSheet, open = false) }
        }
        LaunchedEffect(route.revision, requestedId) {
            if (RoutePickerPolicy.dismissesAfter(requestedId = requestedId, route = route.snapshot)) {
                requestedId = ""
                scope.launch { sheetState.hide() }.invokeOnCompletion {
                    if (!sheetState.isVisible) onDismiss()
                }
            } else if (RoutePickerPolicy.requestFailed(requestedId = requestedId, route = route.snapshot)) {

                requestedId = ""
            }
        }
        AudioRouteSheetFrame(title, AudioRouteSheetIds.SHEET, sheetState, lightBars = false, onDismiss = onDismiss) {
            GroupedRowGroup {
                AudioRouteList(rows, AudioRouteSheetIds.ROUTES, switching) { chosen ->
                    if (controls.requestRoute(id = chosen.id) == ControlTapResult.dispatched) {

                        if (!RoutePickerPolicy.isAccessRow(chosen.id)) haptics.gesture(FeedbackKind.selectionChanged)
                        requestedId = chosen.id
                    }
                }
            }
            GroupedRowGap()
            GroupedRowGroup {
                GroupedActionRow(conclaveString("ctl_audio_settings"), AudioRouteSheetIds.SETTINGS, icon = ConclaveIcons.SettingsFill1, onClick = {
                    scope.launch { sheetState.hide() }.invokeOnCompletion {
                        if (!sheetState.isVisible) {
                            onDismiss()
                            controls.openAudioSettings()
                        }
                    }
                })
            }
        }
    }
}

internal object AudioRouteSheetIds {
    const val SHEET = "sheet.route"
    const val ROUTES = "sheet.route.list"
    const val SETTINGS = "sheet.route.settings"
}

internal fun callRouteKindResourceName(kind: AudioRouteKind): String = when (kind) {
    AudioRouteKind.receiver -> "ctl_route_phone"
    AudioRouteKind.bluetooth -> "ctl_route_bluetooth"
    AudioRouteKind.wired -> "ctl_route_wired"
    AudioRouteKind.usb -> "ctl_route_usb"
    AudioRouteKind.hearingAid -> "ctl_route_hearing_aid"
    else -> "ctl_route_speaker"
}
