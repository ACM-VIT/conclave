package conclave.module

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun ReportSheetHost(report: ReportPresenter, host: ReportHost) {
    val target = report.target ?: return
    if (!report.isPresented(on = host)) return
    if (host == ReportHost.stage) HostingTheme(inCall = true) { ReportSheet(report, target) } else ReportSheet(report, target)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ReportSheet(report: ReportPresenter, target: ReportTarget) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val canDismiss = report.canDismiss
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true,
        confirmValueChange = { value -> value != SheetValue.Hidden || report.canDismiss })
    val title = reportTitleOf(context, target)
    val hideThen: (() -> Unit) -> Unit = { after ->
        scope.launch { sheetState.hide() }.invokeOnCompletion { after() }
    }
    ModalBottomSheet(
        onDismissRequest = { report.dismiss() },
        sheetState = sheetState,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("report.sheet"),
        properties = ModalBottomSheetProperties(shouldDismissOnBackPress = canDismiss, shouldDismissOnClickOutside = canDismiss),
    ) {
        NativeSemanticsPopupRoot("report.sheet")
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)
                .semantics { paneTitle = title },
        ) {
            if (report.phase == ReportPhase.sent) {
                ReportSentContent(report, target, hideThen)
            } else {
                ReportFormContent(report, target, title)
            }
        }
    }
}

@Composable
private fun ReportFormContent(report: ReportPresenter, target: ReportTarget, title: String) {
    val context = LocalContext.current
    val scheme = MaterialTheme.colorScheme
    val focus = LocalFocusManager.current
    val sending = report.phase == ReportPhase.sending
    ConclaveText(title, line = "report.title", style = MaterialTheme.typography.titleLarge,
        modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp).semantics { heading() })
    Column(Modifier.selectableGroup()) {
        for (reason in ReportReason.values()) {
            val selected = report.reason == reason
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .selectable(selected = selected, enabled = !sending, role = Role.RadioButton) { report.choose(reason) }
                    .padding(horizontal = 24.dp, vertical = 4.dp).testTag("report.reason.${reason.rawValue}"),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(selected = selected, onClick = null, enabled = !sending)
                ConclaveText(reportReasonNameOf(context, reason), line = "report.reason.${reason.rawValue}",
                    style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
    Column(Modifier.padding(horizontal = 24.dp).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        OutlinedTextField(
            value = report.details,
            onValueChange = { report.setDetails(it) },
            modifier = Modifier.fillMaxWidth().testTag("report.details"),
            enabled = !sending,
            label = { Text(conclaveString("saf_report_details")) },
            minLines = 2,
            maxLines = 6,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        )
        ConclaveText(reportFootnoteOf(context, target), line = "report.footnote", style = MaterialTheme.typography.bodySmall,
            color = scheme.onSurfaceVariant, modifier = Modifier.testTag("report.footnote"))
        if (report.phase == ReportPhase.failed) ReportFailureLine(report.waitMinutes)
        ConclaveButton(
            title = conclaveString("saf_send_report"),
            role = ConclaveButtonRole.Primary,
            identifier = "report.send",
            onClick = {
                focus.clearFocus()
                report.send()
            },
            modifier = Modifier.fillMaxWidth(),
            enabled = report.canSend || sending,
            pending = sending,
        )
    }
}

@Composable
private fun ReportFailureLine(waitMinutes: Int) {
    val scheme = MaterialTheme.colorScheme
    val text = reportFailureOf(LocalContext.current, waitMinutes)
    val start = text.indexOf(ReportContact.email)
    val linked = remember(text, scheme.primary) {
        buildAnnotatedString {
            append(text)
            if (start >= 0) {
                addLink(LinkAnnotation.Clickable("email", TextLinkStyles(SpanStyle(color = scheme.primary, textDecoration = TextDecoration.Underline))) {
                    NativeExternalHandoff.openExternalApp(ReportContact.mailURL)
                }, start, start + ReportContact.email.length)
            }
        }
    }
    Text(linked, style = MaterialTheme.typography.bodyMedium, color = scheme.error,
        modifier = Modifier.testTag("report.failure").semantics { liveRegion = LiveRegionMode.Assertive })
}

@Composable
private fun ReportSentContent(report: ReportPresenter, target: ReportTarget, hideThen: (() -> Unit) -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Icon(ConclaveIcons.CheckCircleFill1, contentDescription = null, modifier = Modifier.size(40.dp),
            tint = MaterialTheme.colorScheme.primary)
        ConclaveText(conclaveString("saf_report_sent"), line = "report.sent", style = MaterialTheme.typography.titleLarge,
            textAlign = TextAlign.Center, modifier = Modifier.testTag("report.sent").semantics { liveRegion = LiveRegionMode.Assertive })
        if (report.offersHide) {
            ConclaveButton(title = conclaveString("ppl_hide_messages", target.name), role = ConclaveButtonRole.Tonal, identifier = "report.hide",
                onClick = { hideThen { report.hideTargetMessages() } }, modifier = Modifier.fillMaxWidth())
        }
        ConclaveButton(title = conclaveString("set_done"), role = ConclaveButtonRole.Text, identifier = "report.done",
            onClick = { hideThen { report.dismiss() } }, modifier = Modifier.fillMaxWidth())
    }
}
