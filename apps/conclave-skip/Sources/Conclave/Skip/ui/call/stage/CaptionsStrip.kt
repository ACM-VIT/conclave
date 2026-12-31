package conclave.module

import android.content.Context
import android.view.accessibility.CaptioningManager
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import skip.foundation.ProcessInfo

@Composable
internal fun CaptionsStripSlot(stage: StagePresenter) {
    if (stage.captionsActive) {
        CaptionsStrip(stage.captions) { stage.openTranscript(destination = PanelDestination.transcriptLive) }
    }
}

@Composable
private fun CaptionsStrip(feed: CaptionLineFeed, onOpen: () -> Unit) {
    val lines = buildList { for (line in feed.lines) add(line) }
    val line = lines.firstOrNull() ?: return
    val style = rememberCaptionUserStyle()
    val access = rememberSystemAccessibility()
    val scheme = MaterialTheme.colorScheme
    val ext = LocalConclaveExtendedColors.current
    val isShort = LocalConfiguration.current.screenHeightDp < SHORT_SCREEN_DP
    val maxLines = if (lines.size == 1 && access.fontScale >= 1.5f) 3 else 2
    val openLabel = conclaveString("stg_open_transcript")
    val emptyText = conclaveString("stg_captions_empty")
    val value = when {
        line.isPlaceholder -> emptyText
        else -> lines.joinToString("\n") { if (it.speakerName.isEmpty()) it.text else it.speakerName + ", " + it.text }
    }
    val base = MaterialTheme.typography.bodyLarge
    val textStyle = if (style.fontScale != 1.0f) base.copy(fontSize = base.fontSize * style.fontScale,
        lineHeight = base.lineHeight * style.fontScale) else base
    val ink = style.foreground ?: scheme.onSurface
    val secondary = style.foreground ?: scheme.onSurfaceVariant
    val maxHeight = with(LocalDensity.current) { (textStyle.lineHeight * maxLines).toDp() }
    Surface(
        color = style.background ?: scheme.surfaceContainer,
        contentColor = ink,
        border = BorderStroke(1.dp, ext.border),
        shape = MaterialTheme.shapes.medium,
        modifier = Modifier.fillMaxWidth().testTag("stage.captions")
            .clickable(onClickLabel = openLabel, role = Role.Button) { onOpen() }
            .clearAndSetSemantics {
                contentDescription = openLabel
                stateDescription = value
                role = Role.Button
                onClick(label = openLabel) { onOpen(); true }
            },
    ) {
        if (lines.size > 1) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(DesignTokens.space8.dp)) {
                for (speaker in lines) {
                    val wordsColor = if (speaker.isFinal) ink else secondary
                    if (isShort) CaptionSpeakerRow(speaker, textStyle, ink, wordsColor)
                    else CaptionSpeaker(speaker, textStyle, ink, wordsColor, maxHeight)
                }
            }
        } else Box(Modifier.padding(horizontal = 16.dp, vertical = 12.dp).heightIn(max = maxHeight).clipToBounds(),
            contentAlignment = Alignment.BottomStart) {
            if (line.isPlaceholder) {
                Text(emptyText, style = textStyle, color = secondary, maxLines = maxLines)
            } else {
                val annotated = buildAnnotatedString {
                    if (line.speakerName.isNotEmpty()) {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = ink)) { append(line.speakerName + "  ") }
                    }
                    withStyle(SpanStyle(color = if (line.isFinal) ink else secondary)) { append(line.text) }
                }

                Text(annotated, style = textStyle, modifier = Modifier.fillMaxWidth().testTag("stage.captions.text"))
            }
        }
    }
}

@Composable
private fun CaptionSpeaker(line: CaptionLine, style: TextStyle, nameColor: Color, wordsColor: Color, height: Dp) {
    Column(Modifier.fillMaxWidth()) {
        Text(line.speakerName, style = style, fontWeight = FontWeight.SemiBold, color = nameColor, maxLines = 1,
            overflow = TextOverflow.Ellipsis)
        Box(Modifier.fillMaxWidth().height(height).clipToBounds()) {
            Text(line.text, style = style, color = wordsColor,
                modifier = Modifier.testTag("stage.captions.text").wrapContentHeight(NewestWords, unbounded = true))
        }
    }
}

@Composable
private fun CaptionSpeakerRow(line: CaptionLine, style: TextStyle, nameColor: Color, wordsColor: Color) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(DesignTokens.space8.dp)) {
        Text(line.speakerName, style = style, fontWeight = FontWeight.SemiBold, color = nameColor, maxLines = 1,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = ROW_NAME_WIDTH_DP.dp))
        Text(line.text, style = style, color = wordsColor, maxLines = 1, overflow = TextOverflow.StartEllipsis,
            modifier = Modifier.weight(1f).testTag("stage.captions.text"))
    }
}

private val NewestWords = Alignment.Vertical { size, space -> minOf(0, space - size) }

private const val SHORT_SCREEN_DP = 480
private const val ROW_NAME_WIDTH_DP = 240

internal data class CaptionUserStyle(val foreground: Color?, val background: Color?, val fontScale: Float) {
    companion object {
        val standard = CaptionUserStyle(foreground = null, background = null, fontScale = 1.0f)

        fun read(context: Context): CaptionUserStyle {
            val manager = context.getSystemService(Context.CAPTIONING_SERVICE) as? CaptioningManager ?: return standard
            if (!manager.isEnabled) return standard
            val user = manager.userStyle
            val foreground = if (user.hasForegroundColor()) Color(user.foregroundColor) else null
            val background = if (user.hasBackgroundColor()) Color(user.backgroundColor) else null
            val scale = manager.fontScale
            return CaptionUserStyle(foreground = foreground, background = background, fontScale = if (scale > 0f) scale else 1.0f)
        }
    }
}

@Composable
private fun rememberCaptionUserStyle(): CaptionUserStyle {
    val context = LocalContext.current.applicationContext
    var style by remember(context) { mutableStateOf(CaptionUserStyle.read(context)) }
    DisposableEffect(context) {
        val manager = context.getSystemService(Context.CAPTIONING_SERVICE) as? CaptioningManager
        val listener = object : CaptioningManager.CaptioningChangeListener() {
            override fun onEnabledChanged(enabled: Boolean) { style = CaptionUserStyle.read(context) }
            override fun onUserStyleChanged(userStyle: CaptioningManager.CaptionStyle) { style = CaptionUserStyle.read(context) }
            override fun onFontScaleChanged(fontScale: Float) { style = CaptionUserStyle.read(context) }
        }
        manager?.addCaptioningChangeListener(listener)
        onDispose { manager?.removeCaptioningChangeListener(listener) }
    }
    return style
}

internal object NativeCaptioning {
    fun isSystemCaptioningEnabled(): Boolean {
        return try {
            val context = ProcessInfo.processInfo.androidContext
            val manager = context.getSystemService(Context.CAPTIONING_SERVICE) as? CaptioningManager
            manager?.isEnabled == true
        } catch (error: Throwable) {
            false
        }
    }
}
