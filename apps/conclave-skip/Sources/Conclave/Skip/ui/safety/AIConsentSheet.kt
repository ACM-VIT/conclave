package conclave.module

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun AIConsentSheetHost(consent: AIConsentPresenter, host: AIConsentHost) {
    val prompt = consent.prompt(on = host) ?: return
    key(prompt.id) {
        if (host == AIConsentHost.stage || host == AIConsentHost.panel) {
            HostingTheme(inCall = true) { AIConsentSheet(consent, prompt) }
        } else {
            AIConsentSheet(consent, prompt)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AIConsentSheet(consent: AIConsentPresenter, prompt: AIConsentPrompt) {
    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val title = aiConsentTitleOf(context, prompt.kind)
    val hideThen: (() -> Unit) -> Unit = { after ->
        scope.launch { sheetState.hide() }.invokeOnCompletion { after() }
    }
    ModalBottomSheet(
        onDismissRequest = { consent.cancel(id = prompt.id) },
        sheetState = sheetState,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("aiConsent.sheet"),
    ) {
        NativeSemanticsPopupRoot("aiConsent.sheet")
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding()
                .padding(horizontal = 24.dp).padding(top = 8.dp, bottom = 16.dp).semantics { paneTitle = title },
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ConclaveText(title, line = "aiConsent.title", style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.semantics { heading() })
            ConclaveText(aiConsentMessageOf(context, prompt), line = "aiConsent.message", style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("aiConsent.message"))
            ConclaveButton(title = aiConsentConfirmOf(context, prompt.kind), role = ConclaveButtonRole.Primary, identifier = "aiConsent.accept",
                onClick = { hideThen { consent.accept(id = prompt.id) } }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
            ConclaveButton(title = aiConsentDeclineOf(context, prompt.kind), role = ConclaveButtonRole.Text, identifier = "aiConsent.cancel",
                onClick = { hideThen { consent.cancel(id = prompt.id) } }, modifier = Modifier.fillMaxWidth())
        }
    }
}
