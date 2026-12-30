package conclave.module

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key

internal fun settingsRouteForKey(key: String?): SettingsRoute {
    if (key == null) return SettingsRoute.root
    return SettingsRoute.init(rawValue = key) ?: SettingsRoute.root
}

@Composable
internal fun settingsPageTitle(route: SettingsRoute): String = conclaveString(SettingsCopy.pageTitleName(route))

@Composable
internal fun SettingsPageContent(
    settings: SettingsPresenter,
    roomAI: RoomAIPresenter?,
    people: PeoplePresenter?,
    page: String?,
    reservation: PaddingValues,
    snackbar: SnackbarHostState,
    onPush: (String) -> Unit,
    onPop: () -> Unit = {},
) {
    val route = settingsRouteForKey(page)
    val peopleRoute = SettingsRoutePolicy.peopleRoute(route)
    val use = SettingsRoutePolicy.aiUse(route)
    val legalPage = SettingsRoutePolicy.legalPage(route)
    when {
        route == SettingsRoute.output -> SettingsOutputPage(settings, reservation)
        route == SettingsRoute.microphone -> SettingsMicrophonePage(settings, reservation)
        route == SettingsRoute.voice -> SettingsVoicePage(settings, reservation, snackbar, onPush)
        route == SettingsRoute.voiceRecord -> SettingsVoiceRecordPage(settings, reservation)
        legalPage != null -> LegalPageContent(legalPage, reservation)
        route == SettingsRoute.cameraQuality -> SettingsCameraQualityPage(settings, reservation, onPush)
        route == SettingsRoute.cameraAdvanced -> SettingsAdvancedPage(settings, reservation, isScreenShare = false)
        route == SettingsRoute.screenShareQuality -> SettingsShareQualityPage(settings, reservation, onPush)
        route == SettingsRoute.screenShareAdvanced -> SettingsAdvancedPage(settings, reservation, isScreenShare = true)
        route == SettingsRoute.connection -> SettingsConnectionPage(settings, reservation)
        peopleRoute != null && people != null -> HostPageContent(people, peopleRoute.rawValue, reservation, snackbar,
            onPush = { raw ->
                val next = SettingsRoutePolicy.hostRouteForPeopleRoute(rawValue = raw)
                if (next != null) onPush(next.rawValue)
            }, onPop = onPop)
        route == SettingsRoute.aiProviders && roomAI != null -> AIProvidersPage(roomAI, reservation, snackbar, onPush)
        use != null && roomAI != null -> AIUsePage(roomAI, use, reservation)
        else -> key(route) { SettingsRowList(route, settings, roomAI, reservation, snackbar, onPush) }
    }
}
