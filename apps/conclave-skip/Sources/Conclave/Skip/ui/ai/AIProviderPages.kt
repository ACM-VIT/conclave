package conclave.module

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import skip.lib.Task

internal fun roomAITask(work: suspend () -> Unit) {
    Task(isMainActor = true) { work() }
}

@Composable
internal fun AIProvidersPage(roomAI: RoomAIPresenter, reservation: PaddingValues, snackbar: SnackbarHostState, onPush: (String) -> Unit) {
    LazyColumn(Modifier.fillMaxSize().testTag("ai.providers"), contentPadding = reservation) {
        groupedRows {
            for (use in RoomAIUse.allCases) {
                row("use:${use.rawValue}", "use") {
                    AIUseRow(roomAI, use, onOpen = { onPush(SettingsRoutePolicy.aiUseRoute(use).rawValue) })
                }
            }
        }
        item("h:keys", "header") { GroupedRowHeader(title = conclaveString("ai_keys"), identifier = "ai.keys") }
        groupedRows {
            for (provider in RoomAIProvider.allCases) {
                row("provider:${provider.rawValue}", "provider") {
                    AIKeyRow(provider, roomAI.keyStatus(provider), roomAI.keyOwnerName(provider), onOpen = { roomAI.openKey(provider, on = AIConsentHost.panel) })
                }
            }
        }
    }
    AIFailureSnackbar(roomAI, snackbar)
}

@Composable
private fun AIUseRow(roomAI: RoomAIPresenter, use: RoomAIUse, onOpen: () -> Unit) {
    val status = roomAI.status(use)
    val title = conclaveString(AICopy.useName(use))
    val identifier = "ai.use.${use.rawValue}"
    if (status == RoomAIUseStatus.needsKey || !roomAI.canChange(use)) {
        val open = if (roomAI.showsSettings(use)) onOpen else ({ roomAI.openKey(use, on = AIConsentHost.panel) })
        GroupedActionRow(title, identifier, open, value = conclaveString(AICopy.statusName(status)), icon = AICopy.useIcon(use))
        return
    }
    val on = status == RoomAIUseStatus.on
    val pending = roomAI.pending == use.rawValue
    var asked by remember { mutableStateOf(on) }
    GroupedSplitSwitchRow(title, RoomAIPolicy.workers(use, roomAI.state(use)), checked = if (pending) asked else on, identifier = identifier,
        icon = AICopy.useIcon(use), onClick = onOpen, enabled = pending || roomAI.pending.isEmpty(), pending = pending) { next ->
        asked = next
        roomAITask { roomAI.setEnabled(use, on = next) }
    }
}

@Composable
private fun AIFailureSnackbar(roomAI: RoomAIPresenter, snackbar: SnackbarHostState) {
    val pending = roomAI.pending.takeIf { RoomAIUse.init(rawValue = it) != null } ?: ""
    val unsaved = conclaveString("ai_not_saved")
    var asked by remember { mutableStateOf("") }
    LaunchedEffect(pending) {
        if (pending.isNotEmpty()) {
            asked = pending
        } else if (asked.isNotEmpty() && roomAI.failure == asked) {
            asked = ""
            snackbar.showSnackbar(roomAI.failureText.ifEmpty { unsaved })
        }
    }
}

@Composable
internal fun AICompanyLogo(provider: RoomAIProvider) {
    val context = LocalContext.current
    val id = remember(context, provider) { conclaveDrawableId(context, "company_${provider.rawValue}") }
    if (id != 0) Image(painterResource(id), contentDescription = null, modifier = Modifier.size(40.dp).clip(RoundedCornerShape(11.dp)))
}

@Composable
private fun AIKeyRow(provider: RoomAIProvider, status: RoomAIKeyStatus, owner: String?, onOpen: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val identifier = "ai.provider.${provider.rawValue}"
    val missing = status == RoomAIKeyStatus.missing
    GroupedRow(
        Modifier.testTag(identifier).clickable(role = Role.Button, onClick = onOpen),
        leading = { AICompanyLogo(provider) },
        trailing = {
            if (missing) {
                ConclaveText(conclaveString(AICopy.keyName(status)), line = "$identifier.value", color = scheme.surface,
                    style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                    modifier = Modifier.background(scheme.onSurface, CircleShape).padding(horizontal = 18.dp, vertical = 8.dp))
            } else {
                Icon(ConclaveIcons.CheckFill0, contentDescription = null, tint = scheme.onSurface)
            }
        },
    ) { GroupedRowText(provider.label, identifier, if (missing) null else AICopy.keyOf(LocalContext.current, status, owner)) }
}

@Composable
internal fun AIUsePage(roomAI: RoomAIPresenter, use: RoomAIUse, reservation: PaddingValues) {
    val status = roomAI.status(use)
    val showsSettings = roomAI.showsSettings(use)
    val on = showsSettings && status != RoomAIUseStatus.off
    val canChange = roomAI.canChange(use)
    val pending = roomAI.pending == use.rawValue
    val writing = use.writingFeatures.toList()
    LaunchedEffect(roomAI.writingKeys) { roomAI.refreshModels() }
    LazyColumn(Modifier.fillMaxSize().testTag("ai.page.${use.rawValue}"), contentPadding = reservation) {
        groupedRows {
            if (status == RoomAIUseStatus.needsKey) {
                row("key", "action") {
                    GroupedActionRow(conclaveString(AICopy.useName(use)), "ai.key", { roomAI.openKey(use, on = AIConsentHost.panel) },
                        value = conclaveString(AICopy.statusName(status)))
                }
            }
            if (showsSettings) {
                row("enabled", "switch") {
                    if (canChange) {
                        AIEnabledItem(on, pending) { next -> roomAITask { roomAI.setEnabled(use, on = next) } }
                    } else {
                        GroupedValueRow(conclaveString(AICopy.useName(use)), conclaveString(AICopy.statusName(status)), "ai.enabled")
                    }
                }
            }
            if (on && use == RoomAIUse.notes) {
                row("listens", "nav") {
                    AIModelItem(roomAI, use, conclaveString("ai_listens_with"), listOf(RoomAIFeatureID.transcription), pending)
                }
            }
            if (on && writing.isNotEmpty()) {
                row("writes", "nav") {
                    AIModelItem(roomAI, use, conclaveString(if (use == RoomAIUse.notes) "ai_writes_with" else "ai_model"), writing, pending)
                }
            }
        }
        if (roomAI.failure == use.rawValue) item("failure", "footer") { AIFailureText(roomAI) }
    }
}

@Composable
private fun AIEnabledItem(on: Boolean, pending: Boolean, onChange: (Boolean) -> Unit) {
    var asked by remember { mutableStateOf(on) }
    GroupedSwitchRow(conclaveString("ai_on_for_everyone"), if (pending) asked else on, "ai.enabled", pending = pending) { next ->
        asked = next
        onChange(next)
    }
}

@Composable
private fun AIFailureText(roomAI: RoomAIPresenter) {
    ConclaveText(roomAI.failureText.ifEmpty { conclaveString("ai_not_saved") }, line = "ai.failure",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error,
        modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).testTag("ai.failure")
            .semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
private fun AIModelItem(
    roomAI: RoomAIPresenter, use: RoomAIUse, title: String, features: List<RoomAIFeatureID>, pending: Boolean,
) {
    val first = features.first()
    var choosing by remember { mutableStateOf(false) }
    val current = RoomAIPolicy.model(first, roomAI.state)
    val options = roomAI.models(first).toList().map { SettingsChoice(it.id, it.label) }
    val identifier = "ai.model.${first.rawValue}"
    val value = options.firstOrNull { it.value == current }?.title ?: current
    if (!roomAI.canChooseModel(skip.lib.Array(features))) {
        GroupedValueRow(title, value, identifier)
        return
    }
    GroupedActionRow(title, identifier, onClick = { if (!pending) choosing = true }, value = value)
    if (choosing) {
        SettingsChoiceDialog(title, options, current, "$identifier.dialog", onSelect = { model ->
            choosing = false
            roomAITask { roomAI.setModel(use, features = skip.lib.Array(features), model = model) }
        }, onDismiss = { choosing = false })
    }
}

