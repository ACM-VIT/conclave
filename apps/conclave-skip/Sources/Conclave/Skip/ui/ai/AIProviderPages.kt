package conclave.module

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import skip.lib.Task

private val AIFieldMaxWidth = 440.dp

private fun roomAITask(work: suspend () -> Unit) {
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
                    AIKeyRow(provider, roomAI.keyStatus(provider), onOpen = { onPush(SettingsRoutePolicy.aiProviderRoute(provider).rawValue) })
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
        GroupedActionRow(title, identifier, onOpen, value = conclaveString(AICopy.statusName(status)), icon = AICopy.useIcon(use))
        return
    }
    val on = status == RoomAIUseStatus.on
    val pending = roomAI.pending == use.rawValue
    var asked by remember { mutableStateOf(on) }
    GroupedSplitSwitchRow(title, RoomAIPolicy.workers(use, roomAI.state(use)), checked = if (pending) asked else on, identifier = identifier,
        icon = AICopy.useIcon(use), onClick = onOpen, enabled = roomAI.pending.isEmpty(), pending = pending) { next ->
        asked = next
        roomAITask { roomAI.setEnabled(use, on = next) }
    }
}

@Composable
private fun AIFailureSnackbar(roomAI: RoomAIPresenter, snackbar: SnackbarHostState) {
    val pending = roomAI.pending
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
private fun AIKeyRow(provider: RoomAIProvider, status: RoomAIKeyStatus, onOpen: () -> Unit) {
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
    ) { GroupedRowText(provider.label, identifier, if (missing) null else conclaveString(AICopy.keyName(status))) }
}

@Composable
internal fun AIUsePage(roomAI: RoomAIPresenter, use: RoomAIUse, reservation: PaddingValues) {
    val status = roomAI.status(use)
    if (status == RoomAIUseStatus.needsKey) {
        val editor = roomAI.editor(use)
        AIKeyPage(roomAI, editor, AICopy.notesStepName(use, editor.choices.toList()), "ai.page.${use.rawValue}", reservation) {
            roomAITask { roomAI.addKey(editor, use) }
        }
        return
    }
    val on = status == RoomAIUseStatus.on
    val canChange = roomAI.canChange(use)
    val pending = roomAI.pending == use.rawValue
    val writing = use.writingFeatures.toList()
    LazyColumn(Modifier.fillMaxSize().testTag("ai.page.${use.rawValue}"), contentPadding = reservation) {
        groupedRows {
            row("enabled", "switch") {
                if (canChange) {
                    AIEnabledItem(on, pending) { next -> roomAITask { roomAI.setEnabled(use, on = next) } }
                } else {
                    GroupedValueRow(conclaveString(AICopy.useName(use)), conclaveString(AICopy.statusName(status)), "ai.enabled")
                }
            }
            if (on && use == RoomAIUse.notes) {
                row("listens", "nav") {
                    AIModelItem(roomAI, use, conclaveString("ai_listens_with"), listOf(RoomAIFeatureID.transcription), canChange, pending)
                }
            }
            if (on && writing.isNotEmpty()) {
                row("writes", "nav") {
                    AIModelItem(roomAI, use, conclaveString(if (use == RoomAIUse.notes) "ai_writes_with" else "ai_model"), writing, canChange,
                        pending)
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
    roomAI: RoomAIPresenter, use: RoomAIUse, title: String, features: List<RoomAIFeatureID>, canChange: Boolean, pending: Boolean,
) {
    val first = features.first()
    var choosing by remember { mutableStateOf(false) }
    val current = RoomAIPolicy.model(first, roomAI.state)
    val options = RoomAIPolicy.models(first, roomAI.state).toList().map { SettingsChoice(it.id, it.label) }
    val identifier = "ai.model.${first.rawValue}"
    val value = options.firstOrNull { it.value == current }?.title ?: current
    if (!canChange) {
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

@Composable
internal fun AIProviderPage(roomAI: RoomAIPresenter, provider: RoomAIProvider, reservation: PaddingValues) {
    val status = roomAI.keyStatus(provider)
    if (status == RoomAIKeyStatus.missing) {
        val editor = roomAI.editor(provider)
        AIKeyPage(roomAI, editor, AICopy.purposeName(provider), "ai.page.${provider.rawValue}", reservation) {
            roomAITask { roomAI.addKey(editor) }
        }
        return
    }
    val pending = roomAI.pending == provider.rawValue
    var confirms by remember { mutableStateOf(false) }
    LazyColumn(Modifier.fillMaxSize().testTag("ai.page.${provider.rawValue}"), contentPadding = reservation) {
        item("purpose", "header") {
            GroupedRowHeader(title = conclaveString(AICopy.purposeName(provider)), identifier = "ai.purpose", opensPage = true)
        }
        groupedRows {
            row("key", "value") { GroupedValueRow(conclaveString("ai_key"), conclaveString(AICopy.keyName(status)), "ai.key") }
            if (roomAI.canRemoveKey(provider)) {
                row("remove", "action") {
                    GroupedActionRow(conclaveString("ai_remove_key"), "ai.key.remove", { confirms = true }, pending = pending, isDestructive = true)
                }
            }
        }
        if (roomAI.failure == provider.rawValue) item("failure", "footer") { AIFailureText(roomAI) }
    }
    if (confirms) {
        ConclaveDialog(
            model = ConclaveDialogModel(kind = ConclaveDialogKind.confirmation, title = conclaveString("ai_remove_title", provider.label),
                message = conclaveString("ai_remove_message"), confirmTitle = conclaveString("ai_remove_confirm"),
                confirmRole = ConclaveDialogRole.destructive),
            identifier = "ai.key.remove.dialog",
            onConfirm = {
                confirms = false
                roomAITask { roomAI.removeKey(provider) }
            },
            onDismiss = { confirms = false },
        )
    }
}

@Composable
private fun AIKeyPage(
    roomAI: RoomAIPresenter, editor: RoomAIKeyEditor, titleName: String?, identifier: String, reservation: PaddingValues, onSubmit: () -> Unit,
) {
    DisposableEffect(editor) {
        onDispose { roomAI.pageDidClose(editor) }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(reservation).padding(16.dp).testTag(identifier)) {
        AIKeyForm(editor, titleName, onSubmit)
    }
}

@Composable
private fun AIKeyForm(editor: RoomAIKeyEditor, titleName: String?, onSubmit: () -> Unit) {
    val context = LocalContext.current
    val dismissKeyboard = rememberKeyboardDismissal()
    val scheme = MaterialTheme.colorScheme
    val choices = editor.choices.toList()
    val problem = AICopy.problemOf(context, editor)
    val recognized = choices.size == 1 || RoomAIKeyPolicy.recognize(editor.key) == editor.provider
    val label = if (editor.key.isNotEmpty() && recognized) conclaveString("ai_company_key", editor.provider.label)
        else conclaveString("ai_paste_key", AICopy.namesOf(context, choices))
    val submit = {
        if (editor.canSubmit) {
            dismissKeyboard()
            onSubmit()
        }
    }
    Column(Modifier.widthIn(max = AIFieldMaxWidth), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (titleName != null) {
            ConclaveText(conclaveString(titleName), line = "ai.key.title", style = MaterialTheme.typography.titleSmall,
                color = scheme.onSurfaceVariant, modifier = Modifier.semantics { heading() })
        }
        if (editor.provider == RoomAIProvider.cloudflare) {
            OutlinedTextField(
                value = editor.accountId,
                onValueChange = { editor.editAccountId(it) },
                modifier = Modifier.fillMaxWidth().testTag("ai.key.account"),
                enabled = !editor.isChecking,
                label = { ConclaveText(conclaveString("ai_account_id"), line = "ai.key.account.label") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Next),
            )
        }
        OutlinedTextField(
            value = editor.key,
            onValueChange = { editor.editKey(it) },
            modifier = Modifier.fillMaxWidth().testTag("ai.key.field"),
            enabled = !editor.isChecking,
            label = { ConclaveText(label, line = "ai.key.field.label") },
            trailingIcon = {
                IconButton(onClick = {
                    val text = ClipboardHelper.text(context)
                    if (text.isNotEmpty()) editor.editKey(RoomAIKeyPolicy.trimmed(text))
                }, enabled = !editor.isChecking, modifier = Modifier.testTag("ai.key.paste")) {
                    Icon(ConclaveIcons.ContentPasteFill0, contentDescription = conclaveString("pm_paste"))
                }
            },
            supportingText = if (problem == null) null else {
                { ConclaveText(problem, line = "ai.key.problem", modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
            },
            isError = problem != null,
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
        )
        ConclaveText(conclaveString("ai_key_terms"), line = "ai.key.terms", style = MaterialTheme.typography.bodySmall,
            color = scheme.onSurfaceVariant)
        ConclaveButton(title = conclaveString(if (editor.isChecking) "ai_checking" else "ai_add_key"), role = ConclaveButtonRole.Primary,
            identifier = "ai.key.add", onClick = submit, modifier = Modifier.fillMaxWidth(), enabled = editor.canSubmit,
            pending = editor.isChecking)
        AIGetKeyButton(choices)
    }
}

@Composable
private fun AIGetKeyButton(choices: List<RoomAIProvider>) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth()) {
        ConclaveButton(title = conclaveString("ai_get_key"), role = ConclaveButtonRole.Text, identifier = "ai.key.get", onClick = {
            if (choices.size == 1) NativeExternalHandoff.openWebLink(choices[0].keysURL) else open = true
        }, modifier = Modifier.fillMaxWidth())
        ConclaveDropdownMenu(expanded = open, onDismissRequest = { open = false }, identifier = "ai.key.get.menu") {
            for (choice in choices) {
                ConclaveMenuItem(title = choice.label, identifier = "ai.key.get.${choice.rawValue}", onClick = {
                    open = false
                    NativeExternalHandoff.openWebLink(choice.keysURL)
                })
            }
        }
    }
}

@Composable
internal fun AIKeySheetHost(roomAI: RoomAIPresenter, host: AIConsentHost) {
    val request = roomAI.request(host)
    if (request != null) {
        key(request.id) {
            if (host == AIConsentHost.stage) HostingTheme(inCall = true) { AIKeySheet(roomAI, request) } else AIKeySheet(roomAI, request)
        }
    }
    LaunchedEffect(request == null) {
        if (request == null) roomAI.requestDidClose()
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AIKeySheet(roomAI: RoomAIPresenter, request: RoomAIKeyRequest) {
    val title = conclaveString(AICopy.useName(request.use))
    val editor = request.editor
    ModalBottomSheet(
        onDismissRequest = { roomAI.cancelRequest(id = request.id) },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("ai.key.sheet"),
    ) {
        NativeSemanticsPopupRoot("ai.key.sheet")
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().navigationBarsPadding()
                .padding(horizontal = 24.dp).padding(top = 8.dp, bottom = 16.dp).semantics { paneTitle = title },
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            ConclaveText(title, line = "ai.key.sheet.title", style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.semantics { heading() })
            key(editor) {
                AIKeyForm(editor, AICopy.notesStepName(request.use, editor.choices.toList())) { roomAITask { roomAI.addRequestedKey() } }
            }
        }
    }
}
