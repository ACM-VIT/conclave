package conclave.module

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val FieldShape = RoundedCornerShape(16.dp)
private val FieldMinHeight = 64.dp
private val ButtonShape = RoundedCornerShape(14.dp)
private const val StackedButtonsFontScale = 1.3f

private val ColorScheme.keySheet: Color get() = if (isLight) surfaceContainerLowest else groupedRow
private val ColorScheme.keyField: Color get() = groupedRowTile

@Composable
internal fun AIKeySheetHost(roomAI: RoomAIPresenter, host: AIConsentHost) {
    val request = roomAI.request(host)
    var shown by remember { mutableStateOf<RoomAIKeyRequest?>(null) }
    if (request != null) shown = request
    val current = shown
    if (current != null) {
        key(current.id) {
            val sheet: @Composable () -> Unit = { AIKeySheet(roomAI, current, isOpen = request != null, onClosed = { shown = null }) }
            if (host == AIConsentHost.stage) HostingTheme(inCall = true) { sheet() } else sheet()
        }
    }
    LaunchedEffect(current == null) {
        if (current == null) roomAI.requestDidClose()
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AIKeySheet(roomAI: RoomAIPresenter, request: RoomAIKeyRequest, isOpen: Boolean, onClosed: () -> Unit) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val closed by rememberUpdatedState(onClosed)
    LaunchedEffect(isOpen) {
        if (!isOpen) {
            sheetState.hide()
            closed()
        }
    }
    ModalBottomSheet(
        onDismissRequest = { roomAI.cancelRequest(id = request.id) },
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.keySheet,
        dragHandle = { AIKeySheetHandle() },
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("ai.key.sheet"),
    ) {
        NativeSemanticsPopupRoot("ai.key.sheet")
        AIKeySheetContent(roomAI, request, Modifier.imePadding().navigationBarsPadding())
    }
}

@Composable
internal fun AIKeySheetContent(roomAI: RoomAIPresenter, request: RoomAIKeyRequest, modifier: Modifier = Modifier) {
    val editor = request.editor
    val submit = { roomAITask { roomAI.addRequestedKey() } }
    val company = if (request.use == null) editor.provider else editor.recognized
    val title = company?.label ?: conclaveString(AICopy.useName(request.use ?: RoomAIUse.assistant))
    val missing = request.status == RoomAIKeyStatus.missing
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 10.dp).semantics { paneTitle = title }) {
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
            AIKeySheetHeader(request, company, title)
            if (missing) key(editor) { AIKeyEntry(editor, submit) } else AIStoredKey(roomAI, request)
        }
        if (missing) {
            AIKeyEntryButtons(editor, submit)
        } else if (roomAI.canRemoveKey(editor.provider)) {
            AIRemoveKeyButton(roomAI, editor.provider)
        }
    }
}

@Composable
private fun AIKeySheetHandle() {
    Box(Modifier.padding(top = 8.dp, bottom = 14.dp).size(width = 36.dp, height = 4.dp)
        .background(MaterialTheme.colorScheme.outline, CircleShape))
}

@Composable
private fun AIKeySheetHeader(request: RoomAIKeyRequest, company: RoomAIProvider?, title: String) {
    val context = LocalContext.current
    val use = request.use
    Row(Modifier.fillMaxWidth().padding(bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (company != null) AICompanyLogo(company) else if (use != null) GroupedRowIcon(AICopy.useIcon(use))
        Column(Modifier.weight(1f)) {
            ConclaveText(title, line = "ai.key.sheet.title", modifier = Modifier.semantics { heading() },
                style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold))
            ConclaveText(
                if (company != null || use == null) conclaveString(AICopy.purposeName(company ?: request.editor.provider))
                else AICopy.needOf(context, use, request.editor.choices.toList()),
                line = "ai.key.sheet.purpose", style = groupedRowValueStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun AIKeyEntry(editor: RoomAIKeyEditor, onSubmit: () -> Unit) {
    val context = LocalContext.current
    val problem = AICopy.problemOf(context, editor)
    val isAccountProblem = editor.problem == RoomAIKeyProblem.account
    val prompt = conclaveString("ai_paste_key", AICopy.namesOf(context, editor.choices.toList()))
    val company = editor.recognized
    if (editor.provider == RoomAIProvider.cloudflare) {
        AIKeyField(
            text = editor.accountId, onTextChange = { editor.editAccountId(it) }, onPaste = { editor.editAccountId(RoomAIKeyPolicy.trimmed(it)) },
            identifier = "ai.key.account", pasteIdentifier = "ai.key.account.paste", label = conclaveString("ai_account_id"), prompt = conclaveString("ai_account_id"),
            problem = if (isAccountProblem) problem else null, enabled = !editor.isBusy, modifier = Modifier.padding(bottom = 10.dp),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Next),
        )
    }
    AIKeyField(
        text = editor.key, onTextChange = { editor.editKey(it) }, onPaste = { editor.pasteKey(it) }, identifier = "ai.key.field",
        pasteIdentifier = "ai.key.paste", label = if (company != null) conclaveString("ai_company_key", company.label) else conclaveString("ai_key"), prompt = prompt,
        problem = if (isAccountProblem) null else problem, enabled = !editor.isBusy, isFilled = editor.hasKeyText, shortForm = editor.shortForm,
        onLeave = { editor.leaveKey() }, transformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
            keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { if (editor.canSubmit) onSubmit() else defaultKeyboardAction(ImeAction.Done) }),
    )
    AIKeyTerms()
}

@Composable
private fun AIKeyTerms() {
    ConclaveText(conclaveString("ai_key_terms"), line = "ai.key.terms", color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp, letterSpacing = 0.sp),
        modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 12.dp))
}

@Composable
private fun Modifier.keyFieldFrame(problem: String?, isFocused: Boolean = false): Modifier {
    val scheme = MaterialTheme.colorScheme
    val edge = when {
        problem != null -> scheme.error
        isFocused -> scheme.onSurfaceVariant
        else -> Color.Transparent
    }
    return fillMaxWidth().heightIn(min = FieldMinHeight).background(scheme.keyField, FieldShape).border(1.5.dp, edge, FieldShape)
}

@Composable
private fun AIKeyFieldLabel(text: String, identifier: String, isProblem: Boolean) {
    val scheme = MaterialTheme.colorScheme
    ConclaveText(text, line = "$identifier.label", color = if (isProblem) scheme.error else scheme.onSurfaceVariant,
        style = fieldLabelStyle, modifier = if (isProblem) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier)
}

@Composable
private fun AIKeyFieldRoom() {
    if (LocalDensity.current.fontScale <= 1f) return
    Column(Modifier.alpha(0f).clearAndSetSemantics {}) {
        Text("", minLines = 2, style = fieldLabelStyle)
        Text("", style = fieldTextStyle)
    }
}

private val fieldLabelStyle: TextStyle
    @Composable get() = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, lineHeight = 17.sp, letterSpacing = 0.sp)

private val fieldTextStyle: TextStyle
    @Composable get() = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp, lineHeight = 22.sp, letterSpacing = 0.sp, color = MaterialTheme.colorScheme.onSurface)

@Composable
private fun AIKeyField(
    text: String, onTextChange: (String) -> Unit, onPaste: (String) -> Unit, identifier: String, pasteIdentifier: String, label: String,
    prompt: String, problem: String?, enabled: Boolean, keyboardOptions: KeyboardOptions, modifier: Modifier = Modifier, isFilled: Boolean = text.isNotEmpty(),
    shortForm: String = "", onLeave: () -> Unit = {}, transformation: VisualTransformation = VisualTransformation.None,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
    val scheme = MaterialTheme.colorScheme
    val interactions = remember { MutableInteractionSource() }
    val isFocused by interactions.collectIsFocusedAsState()
    val style = fieldTextStyle
    var hadFocus by remember { mutableStateOf(false) }
    Row(modifier.keyFieldFrame(problem, isFocused), verticalAlignment = Alignment.CenterVertically) {
        BasicTextField(
            value = text, onValueChange = onTextChange, enabled = enabled, singleLine = true, interactionSource = interactions,
            modifier = Modifier.weight(1f).testTag(identifier).semantics(mergeDescendants = true) { if (problem != null) error(problem) }
                .onFocusChanged {
                    if (hadFocus && !it.isFocused) onLeave()
                    hadFocus = it.isFocused
                },
            textStyle = if (shortForm.isEmpty()) style else style.copy(color = Color.Transparent),
            cursorBrush = SolidColor(if (shortForm.isEmpty()) scheme.primary else Color.Transparent),
            visualTransformation = transformation, keyboardOptions = keyboardOptions, keyboardActions = keyboardActions,
            decorationBox = { input ->
                Box(Modifier.heightIn(min = FieldMinHeight).padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
                    contentAlignment = Alignment.CenterStart) {
                    AIKeyFieldRoom()
                    Column {
                        if (isFilled) AIKeyFieldLabel(problem ?: label, identifier, isProblem = problem != null)
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (!isFilled) ConclaveText(prompt, line = "$identifier.prompt", style = style, color = scheme.onSurfaceVariant)
                            input()
                            if (isFilled && shortForm.isNotEmpty()) {
                                BasicText(shortForm, style = style, maxLines = 1, softWrap = false,
                                    autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = style.fontSize),
                                    modifier = Modifier.clearAndSetSemantics {})
                            }
                        }
                    }
                }
            },
        )
        if (isFilled) {
            IconButton(onClick = { onTextChange("") }, enabled = enabled, modifier = Modifier.padding(end = 4.dp).testTag("$identifier.clear")) {
                Icon(ConclaveIcons.CloseFill0, contentDescription = conclaveString("ai_clear"), modifier = Modifier.size(22.dp),
                    tint = scheme.onSurfaceVariant)
            }
        } else {
            AIPasteButton(pasteIdentifier, enabled, onPaste)
        }
    }
}

@Composable
private fun AIPasteButton(identifier: String, enabled: Boolean, onPaste: (String) -> Unit) {
    val context = LocalContext.current
    val scheme = MaterialTheme.colorScheme
    val isWindowFocused = LocalWindowInfo.current.isWindowFocused
    val hasText = remember(isWindowFocused) { ClipboardHelper.hasText(context) }
    if (!hasText) return
    Button(
        onClick = { onPaste(ClipboardHelper.text(context)) }, enabled = enabled, shape = CircleShape,
        colors = ButtonDefaults.buttonColors(containerColor = scheme.onSurface, contentColor = scheme.surface),
        contentPadding = PaddingValues(horizontal = 18.dp, vertical = 4.dp),
        modifier = Modifier.padding(end = 12.dp).heightIn(min = 38.dp).testTag(identifier),
    ) {
        ConclaveText(conclaveString("pm_paste"), line = "$identifier.title",
            style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold))
    }
}

@Composable
private fun AIKeyEntryButtons(editor: RoomAIKeyEditor, onSubmit: () -> Unit) {
    val dismissKeyboard = rememberKeyboardDismissal()
    val add: @Composable (Modifier) -> Unit = { modifier ->
        AIKeySheetButton(
            title = conclaveString(if (editor.isBusy) "ai_checking" else "ai_add_key"), identifier = "ai.key.add", modifier = modifier,
            isMain = true, enabled = editor.canSubmit, pending = editor.isBusy,
            onClick = {
                dismissKeyboard()
                onSubmit()
            },
        )
    }
    if (LocalDensity.current.fontScale > StackedButtonsFontScale) {
        Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            add(Modifier.fillMaxWidth())
            AIGetKeyButton(editor.choices.toList(), Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AIGetKeyButton(editor.choices.toList(), Modifier.weight(1f))
            add(Modifier.weight(1f))
        }
    }
}

@Composable
private fun AIGetKeyButton(choices: List<RoomAIProvider>, modifier: Modifier) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        AIKeySheetButton(conclaveString("ai_get_key"), "ai.key.get", modifier = Modifier.fillMaxWidth(), onClick = {
            if (choices.size == 1) NativeExternalHandoff.openWebLink(choices[0].keysURL) else open = true
        })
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
private fun AIKeySheetButton(
    title: String, identifier: String, modifier: Modifier = Modifier, isMain: Boolean = false, isDestructive: Boolean = false,
    enabled: Boolean = true, pending: Boolean = false, onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val pendingState = conclaveString("ds_in_progress")
    val ready = enabled || pending
    val fill = if (!isMain) Color.Transparent else if (ready) scheme.primaryContainer else scheme.keyField
    val ink = when {
        !ready -> scheme.onSurfaceVariant
        isMain -> Color(DesignTokens.neutralWhite)
        isDestructive -> scheme.error
        else -> scheme.onSurface
    }
    Button(
        onClick = onClick, enabled = enabled && !pending, shape = ButtonShape, elevation = null,
        colors = ButtonDefaults.buttonColors(containerColor = fill, contentColor = ink, disabledContainerColor = fill, disabledContentColor = ink),
        border = if (isMain) null else BorderStroke(1.5.dp, scheme.outline),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
        modifier = modifier.heightIn(min = 52.dp).testTag(identifier).semantics { if (pending) stateDescription = pendingState },
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (pending) CircularProgressIndicator(Modifier.size(18.dp), color = ink, strokeWidth = 2.dp)
            ConclaveText(title, line = "$identifier.title", textAlign = TextAlign.Center,
                style = MaterialTheme.typography.labelLarge.copy(fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.Bold))
        }
    }
}

@Composable
private fun AIStoredKey(roomAI: RoomAIPresenter, request: RoomAIKeyRequest) {
    val provider = request.editor.provider
    val problem = if (roomAI.failure == provider.rawValue) roomAI.failureText.ifEmpty { conclaveString("ai_not_saved") } else null
    Row(
        Modifier.keyFieldFrame(problem).testTag("ai.key").semantics(mergeDescendants = true) {}.padding(horizontal = 16.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            AIKeyFieldRoom()
            Column {
                if (problem != null) AIKeyFieldLabel(problem, "ai.key", isProblem = true)
                ConclaveText(AICopy.keyOf(LocalContext.current, request.status, roomAI.keyOwnerName(provider)), line = "ai.key.value", style = fieldTextStyle)
            }
        }
        Icon(ConclaveIcons.CheckFill0, contentDescription = null, tint = MaterialTheme.colorScheme.onSurface)
    }
    if (request.status == RoomAIKeyStatus.mine) AIKeyTerms()
}

@Composable
private fun AIRemoveKeyButton(roomAI: RoomAIPresenter, provider: RoomAIProvider) {
    var confirms by remember { mutableStateOf(false) }
    AIKeySheetButton(conclaveString("ai_remove_confirm"), "ai.key.remove", Modifier.padding(top = 6.dp).fillMaxWidth(), isDestructive = true,
        pending = roomAI.pending == provider.rawValue, onClick = { confirms = true })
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
