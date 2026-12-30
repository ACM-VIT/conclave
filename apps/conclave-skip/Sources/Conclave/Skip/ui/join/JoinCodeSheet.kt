package conclave.module

import androidx.compose.foundation.layout.size

import androidx.compose.material3.Icon

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.clearAndSetSemantics

import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SuggestionChip
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun JoinCodeSheet(premeeting: PremeetingPresenter) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val focus = remember { FocusRequester() }
    var text by rememberSaveable { mutableStateOf("") }
    var showsInvalid by rememberSaveable { mutableStateOf(false) }
    var isSubmitting by remember { mutableStateOf(false) }
    val clipboardHasText = remember { joinClipboardHasText(context) }
    val suggestion = premeeting.home.rejoin?.title
    val seed = remember(text, premeeting.home.revision) {
        JoinRoomIdentityPolicy.seed(input = text, knownRoomIds = JoinRoomIdentityPolicy.knownRoomIds(home = premeeting.home))
    }
    val rejoinSeed = remember(premeeting.home.revision) { JoinRoomIdentityPolicy.rejoinSeed(home = premeeting.home) }
    val rejoinIdentity = remember(rejoinSeed) { ConclaveAvatarIdentity.fromSeed(rejoinSeed) }
    val isValid = EntryPolicies.isValidJoinInput(text)
    val compactHeight = LocalConfiguration.current.screenHeightDp < 480
    val lightBars = !conclaveUsesDarkAppearance()

    DisposableEffect(premeeting) {
        onDispose { premeeting.joinSheetDidDismiss() }
    }

    fun submit() {
        if (isSubmitting) return
        val raw = text
        if (!EntryPolicies.isValidJoinInput(raw)) {
            showsInvalid = raw.isNotBlank()
            premeeting.submitJoinInput(raw)
            return
        }
        isSubmitting = true
        scope.launch {
            try {
                sheetState.hide()
                if (!sheetState.isVisible) premeeting.submitJoinInput(raw)
            } finally {
                isSubmitting = false
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = { premeeting.dismissJoinSheet() },
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.background,
        contentColor = MaterialTheme.colorScheme.onBackground,
        properties = ModalBottomSheetProperties(isAppearanceLightStatusBars = lightBars, isAppearanceLightNavigationBars = lightBars),
        modifier = Modifier.testTag("join.sheet"),
    ) {
        Column(
            modifier = Modifier.padding(horizontal = ConclaveBrandMetrics.margin).padding(bottom = if (compactHeight) 0.dp else 24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column(
                modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())
                    .padding(bottom = if (compactHeight) 24.dp else 0.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(
                    text = conclaveString("pm_join_with_code"),
                    style = conclaveHeadingStyle(22),
                    modifier = Modifier.semantics { heading() },
                )
                OutlinedTextField(
                    value = text,
                    onValueChange = { value ->
                        text = EntryPolicies.sanitizeRoomInput(value)
                        showsInvalid = false
                    },
                    label = { Text(conclaveString("pm_code_or_link_label")) },
                    leadingIcon = {
                        AnimatedContent(
                            targetState = seed,
                            modifier = Modifier.size(28.dp).clearAndSetSemantics { },
                            transitionSpec = {
                                (scaleIn(ConclaveMotion.spatialDefault(), initialScale = 0.85f) + fadeIn(ConclaveMotion.fast())) togetherWith
                                    fadeOut(ConclaveMotion.fast())
                            },
                            contentAlignment = Alignment.Center,
                        ) { s ->
                            if (s.isEmpty()) {
                                Icon(ConclaveIcons.LinkFill0, null)
                            } else {
                                ConclaveAvatar(remember(s) { ConclaveAvatarIdentity.fromSeed(s) }, 28.dp)
                            }
                        }
                    },
                    supportingText = if (showsInvalid) {
                        { Text(conclaveString("pm_code_invalid")) }
                    } else {
                        null
                    },
                    isError = showsInvalid,
                    shape = conclaveFieldShape,
                    colors = conclaveFieldColors(),
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Go,
                    ),
                    keyboardActions = KeyboardActions(onGo = { submit() }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("join.field"),
                )
                if (clipboardHasText || suggestion != null) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (clipboardHasText) {
                            AssistChip(
                                onClick = {
                                    val pasted = joinClipboardText(context)
                                    if (pasted.isNotEmpty()) {
                                        text = EntryPolicies.sanitizeRoomInput(pasted)
                                        showsInvalid = EntryPolicies.showsInvalidJoinInput(text)
                                    }
                                },
                                label = { Text(conclaveString("pm_paste")) },
                                leadingIcon = { Icon(ConclaveIcons.ContentPasteFill0, contentDescription = null, modifier = Modifier.size(18.dp)) },
                                modifier = Modifier.testTag("join.paste"),
                            )
                        }
                        if (suggestion != null) {
                            SuggestionChip(
                                onClick = { premeeting.rejoin() },
                                label = { Text(conclaveString("pm_rejoin_named", suggestion)) },
                                modifier = Modifier.testTag("join.rejoinSuggestion"),
                                icon = if (rejoinSeed.isEmpty()) {
                                    null
                                } else {
                                    { ConclaveAvatar(rejoinIdentity, 18.dp) }
                                },
                            )
                        }
                    }
                }
                if (compactHeight) JoinConfirmButton(enabled = isValid && !isSubmitting, onClick = { submit() })
            }
            if (!compactHeight) JoinConfirmButton(enabled = isValid && !isSubmitting, onClick = { submit() })

            LaunchedEffect(Unit) {
                snapshotFlow { sheetState.isVisible }.first { it }
                focus.requestFocus()
            }
        }
    }
}

@Composable
private fun JoinConfirmButton(enabled: Boolean, onClick: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ConclaveButton(conclaveString("pm_join"), ConclaveButtonRole.Primary, "join.confirm", onClick, enabled = enabled)
        LegalAgreementLine(LegalAgreement.joining)
    }
}

internal fun joinClipboardHasText(context: Context): Boolean {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
    return clipboard.primaryClipDescription?.hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN) == true
}

internal fun joinClipboardText(context: Context): String {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return ""
    val item = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0) ?: return ""
    return item.coerceToText(context)?.toString()?.trim() ?: ""
}
