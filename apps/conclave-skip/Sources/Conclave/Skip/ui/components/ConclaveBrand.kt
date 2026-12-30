package conclave.module

import android.content.res.Configuration
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal object ConclaveBrandMetrics {
    val margin = 20.dp
    val wordmarkWidth = 138.dp
    val cameraWidth = 220.dp
    val cameraOffset = 14.dp
    val statusWidth = 440.dp
    val topBarHeight = 52.dp
}

@Composable
private fun conclaveArt(name: String): Painter? {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val dark = conclaveUsesDarkAppearance()
    val vector = remember(context, configuration, dark, name) {
        val id = conclaveDrawableId(context, name)
        if (id == 0) {
            null
        } else {
            val themed = Configuration(configuration)
            val night = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
            themed.uiMode = (themed.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
            ImageVector.vectorResource(theme = null, res = context.createConfigurationContext(themed).resources, resId = id)
        }
    }
    return if (vector == null) null else rememberVectorPainter(vector)
}

@Composable
internal fun ConclaveWordmark(modifier: Modifier = Modifier) {
    val art = conclaveArt("conclave_wordmark")
    val name = conclaveString("pm_app_title")
    Box(modifier.semantics { heading(); contentDescription = name }) {
        if (art != null) Image(art, contentDescription = null, modifier = Modifier.width(ConclaveBrandMetrics.wordmarkWidth))
    }
}

@Composable
internal fun ConclaveCameraMark(modifier: Modifier = Modifier) {
    val art = conclaveArt("conclave_camera") ?: return
    Image(art, contentDescription = null, modifier = modifier.offset(x = ConclaveBrandMetrics.cameraOffset))
}

@Composable
internal fun ConclaveLockup(modifier: Modifier = Modifier) {
    val camera = conclaveArt("conclave_camera") ?: return
    val wordmark = conclaveArt("conclave_wordmark") ?: return
    Canvas(modifier) {
        val width = ConclaveLockupGeometry.width.toFloat()
        val height = ConclaveLockupGeometry.height.toFloat()
        val scale = minOf(ConclaveLockupGeometry.shownWidth.dp.toPx() / width, size.width / width, size.height / height)
        if (scale <= 0f) return@Canvas
        val left = (size.width - width * scale) / 2f
        val top = (size.height - height * scale) / 2f
        translate(left + ConclaveLockupGeometry.cameraX.toFloat() * scale, top + ConclaveLockupGeometry.cameraY.toFloat() * scale) {
            with(camera) {
                draw(Size(ConclaveLockupGeometry.cameraWidth.toFloat() * scale, ConclaveLockupGeometry.cameraHeight.toFloat() * scale))
            }
        }
        translate(left + ConclaveLockupGeometry.wordmarkX.toFloat() * scale, top + ConclaveLockupGeometry.wordmarkY.toFloat() * scale) {
            with(wordmark) {
                draw(Size(ConclaveLockupGeometry.wordmarkWidth.toFloat() * scale, ConclaveLockupGeometry.wordmarkHeight.toFloat() * scale))
            }
        }
    }
}

@Composable
internal fun ConclaveCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(DesignTokens.radiusCard.dp),
        color = scheme.surfaceContainerLow,
        contentColor = scheme.onSurface,
        border = BorderStroke(1.dp, scheme.outlineVariant),
    ) {
        Column(content = content)
    }
}

@Composable
internal fun ConclaveCardDivider() {
    Spacer(Modifier.padding(start = 16.dp).fillMaxWidth().height(1.dp).background(MaterialTheme.colorScheme.outlineVariant))
}

@Composable
internal fun ConclaveTopBar(modifier: Modifier = Modifier, leading: @Composable RowScope.() -> Unit, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(
        modifier = modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
            .heightIn(min = ConclaveBrandMetrics.topBarHeight).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        leading()
        Spacer(Modifier.weight(1f))
        trailing()
    }
}

@Composable
internal fun ConclaveSignInButton(identifier: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    val interactions = remember { MutableInteractionSource() }
    val pressed by interactions.collectIsPressedAsState()
    Box(
        modifier = modifier.testTag(identifier)
            .clickable(interactionSource = interactions, indication = null, role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            conclaveString("pm_sign_in"),
            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, letterSpacing = 0.sp),
            fontWeight = FontWeight.SemiBold,
            color = scheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.clip(CircleShape).background(if (pressed) scheme.surfaceVariant else scheme.background)
                .border(1.dp, scheme.outlineVariant, CircleShape).padding(horizontal = 16.dp, vertical = 8.dp),
        )
    }
}

@Composable
internal fun ConclaveFullScreenStatus(
    title: String, message: String, modifier: Modifier = Modifier, titleIdentifier: String = "", messageIdentifier: String = "",
    announcesMessage: Boolean = false, actions: @Composable ColumnScope.() -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    BoxWithConstraints(
        modifier.fillMaxSize().background(scheme.background).pointerInput(Unit) { detectTapGestures { } }
            .windowInsetsPadding(WindowInsets.safeDrawing).semantics { paneTitle = title },
    ) {
        val visible = maxHeight
        val isWide = maxHeight < 480.dp && maxWidth >= 560.dp
        Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            if (isWide) {
                Row(
                    modifier = Modifier.fillMaxWidth().heightIn(min = visible).padding(horizontal = ConclaveBrandMetrics.margin, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(32.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ConclaveLockup(Modifier.weight(1f).height(200.dp))
                    Column(Modifier.weight(1f).widthIn(max = ConclaveBrandMetrics.statusWidth), horizontalAlignment = Alignment.CenterHorizontally) {
                        ConclaveStatusWords(title, message, titleIdentifier, messageIdentifier, announcesMessage)
                        Spacer(Modifier.height(20.dp))
                        actions()
                    }
                }
            } else {
                Column(
                    modifier = Modifier.fillMaxWidth().heightIn(min = visible).padding(horizontal = ConclaveBrandMetrics.margin)
                        .padding(bottom = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    ConclaveLockup(Modifier.weight(1f).fillMaxWidth().padding(vertical = 24.dp))
                    ConclaveStatusWords(title, message, titleIdentifier, messageIdentifier, announcesMessage)
                    Spacer(Modifier.height(28.dp))
                    Column(
                        modifier = Modifier.widthIn(max = ConclaveBrandMetrics.statusWidth).fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        content = actions,
                    )
                }
            }
        }
    }
}

@Composable
private fun ConclaveStatusWords(title: String, message: String, titleIdentifier: String, messageIdentifier: String, announcesMessage: Boolean) {
    val scheme = MaterialTheme.colorScheme
    Column(
        modifier = Modifier.widthIn(max = ConclaveBrandMetrics.statusWidth),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(title, style = conclaveHeadingStyle(21), textAlign = TextAlign.Center,
            modifier = Modifier.testTag(titleIdentifier).semantics { heading() })
        if (message.isNotEmpty()) {
            Text(message, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, letterSpacing = 0.sp),
                color = scheme.onSurfaceVariant, textAlign = TextAlign.Center,
                modifier = Modifier.testTag(messageIdentifier)
                    .semantics { if (announcesMessage) liveRegion = LiveRegionMode.Polite })
        }
    }
}
