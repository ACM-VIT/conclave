package conclave.module

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp

internal fun legalPageTitleName(page: LegalPage): String = when (page) {
    LegalPage.terms -> "pm_terms_of_use"
    LegalPage.privacy -> "pm_privacy_policy"
    LegalPage.support -> "pm_support"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun LegalPageScreen(page: LegalPage, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    Scaffold(
        modifier = modifier.fillMaxSize(),
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        conclaveString(legalPageTitleName(page)),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { heading() },
                    )
                },
                navigationIcon = { ConclaveBackButton(toCall = false, onClick = onBack, identifier = "legal.back") },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = scheme.surface),
            )
        },
        containerColor = scheme.surface,
        contentWindowInsets = WindowInsets.safeDrawing,
    ) { padding ->
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            LegalPageContent(page, padding, Modifier.widthIn(max = 640.dp))
        }
    }
}

@Composable
internal fun LegalPageContent(page: LegalPage, reservation: PaddingValues, modifier: Modifier = Modifier) {
    val blocks = remember(page) { page.blocks.toList() }
    val uriHandler = LocalUriHandler.current
    LazyColumn(modifier.fillMaxSize().testTag("legal.page.${page.rawValue}"), contentPadding = reservation) {
        items(blocks, key = { it.id }, contentType = { it.kind }) { block ->
            LegalBlockItem(block, onLink = { url -> openLegalLink(url, uriHandler) })
        }
        item("web") {
            ListItem(
                headlineContent = { Text(conclaveString("pm_view_on_web"), color = MaterialTheme.colorScheme.primary) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                modifier = Modifier.testTag("legal.web").clickable(role = Role.Button) {
                    openLegalLink(page.webURLString, uriHandler)
                },
            )
        }
    }
}

private fun openLegalLink(url: String, uriHandler: UriHandler) {
    if (url.startsWith("mailto:")) runCatching { uriHandler.openUri(url) } else NativeExternalHandoff.openWebLink(url)
}

internal fun legalAnnotatedText(spans: List<LegalSpan>, linkColor: Color, onLink: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    for (span in spans) {
        val style = SpanStyle(fontWeight = if (span.isBold) FontWeight.Bold else null)
        if (span.link.isEmpty()) {
            withStyle(style) { append(span.text) }
        } else {
            val linkStyle = style.merge(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline))
            withLink(LinkAnnotation.Url(span.link, TextLinkStyles(style = linkStyle)) { onLink(span.link) }) { append(span.text) }
        }
    }
}

@Composable
private fun LegalText(spans: skip.lib.Array<LegalSpan>, onLink: (String) -> Unit, modifier: Modifier = Modifier) {
    val linkColor = MaterialTheme.colorScheme.primary
    val text = remember(spans, linkColor) { legalAnnotatedText(spans.toList(), linkColor, onLink) }
    Text(text, style = MaterialTheme.typography.bodyLarge, modifier = modifier)
}

@Composable
private fun LegalBlockItem(block: LegalBlock, onLink: (String) -> Unit) {
    val typography = MaterialTheme.typography
    val scheme = MaterialTheme.colorScheme
    when (block.kind) {
        LegalBlockKind.heading -> Text(
            block.text,
            style = typography.titleMedium,
            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 24.dp, bottom = 4.dp).semantics { heading() },
        )
        LegalBlockKind.paragraph -> LegalText(block.spans, onLink, Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
        LegalBlockKind.bullet, LegalBlockKind.step -> Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
            val spoken = if (block.kind == LegalBlockKind.bullet) Modifier.clearAndSetSemantics { } else Modifier
            Text(block.marker, style = typography.bodyLarge, modifier = spoken.padding(end = 8.dp))
            LegalText(block.spans, onLink)
        }
        LegalBlockKind.row -> Column(Modifier.semantics(mergeDescendants = true) { }.padding(start = 16.dp, end = 16.dp, top = 12.dp)) {
            Text(block.text, style = typography.titleSmall)
            for (cell in block.cells) {
                Text(cell.label, style = typography.bodySmall, color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
                LegalText(cell.spans, onLink)
            }
            HorizontalDivider(Modifier.padding(top = 12.dp), color = scheme.outlineVariant)
        }
    }
}
