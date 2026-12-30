package conclave.module

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.sp

internal fun legalAgreementText(text: String, terms: String, privacy: String, linkStyle: SpanStyle, onLink: (String) -> Unit): AnnotatedString =
    buildAnnotatedString {
        append(text)
        for ((label, url) in listOf(terms to LegalLinks.termsURL, privacy to LegalLinks.privacyURL)) {
            val start = text.indexOf(label)
            if (start >= 0) addLink(LinkAnnotation.Url(url, TextLinkStyles(linkStyle)) { onLink(url) }, start, start + label.length)
        }
    }

@Composable
internal fun LegalAgreementLine(agreement: LegalAgreement, modifier: Modifier = Modifier, textAlign: TextAlign = TextAlign.Center) {
    val scheme = MaterialTheme.colorScheme
    val text = conclaveString(if (agreement == LegalAgreement.starting) "saf_agree_starting" else "saf_agree_joining")
    val terms = conclaveString("saf_terms")
    val privacy = conclaveString("saf_privacy_policy")
    val linked = remember(text, terms, privacy, scheme.onSurfaceVariant) {
        legalAgreementText(text, terms, privacy, SpanStyle(color = scheme.onSurfaceVariant, textDecoration = TextDecoration.Underline)) { url ->
            NativeExternalHandoff.openWebLink(url)
        }
    }
    Text(linked, style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, letterSpacing = 0.sp), color = scheme.onSurfaceVariant, textAlign = textAlign,
        modifier = modifier.fillMaxWidth().testTag("legal.agreement"))
}
