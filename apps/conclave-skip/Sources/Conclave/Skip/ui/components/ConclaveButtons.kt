package conclave.module

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal fun interface ConclaveTextReporter {
    fun report(line: String, hasVisualOverflow: Boolean)
}

internal val LocalConclaveTextReporter = staticCompositionLocalOf<ConclaveTextReporter?> { null }

@Composable
internal fun ConclaveText(
    text: String, line: String, modifier: Modifier = Modifier, style: TextStyle = LocalTextStyle.current,
    color: Color = Color.Unspecified, textAlign: TextAlign? = null, maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
) {
    val reporter = LocalConclaveTextReporter.current
    Text(text, modifier = modifier, color = color, textAlign = textAlign, overflow = overflow, maxLines = maxLines, style = style,
        onTextLayout = { reporter?.report(line, it.hasVisualOverflow) })
}

internal enum class ConclaveButtonRole { Primary, Tonal, Text, Destructive }

@Composable
internal fun ConclaveButton(
    title: String, role: ConclaveButtonRole, identifier: String, onClick: () -> Unit,
    modifier: Modifier = Modifier, enabled: Boolean = true, pending: Boolean = false, maxLines: Int = Int.MAX_VALUE,
    icon: ImageVector? = null,
) {
    if (!LocalConclaveInCall.current && (role == ConclaveButtonRole.Primary || role == ConclaveButtonRole.Tonal)) {
        ConclaveBrandButton(title, isMain = role == ConclaveButtonRole.Primary, identifier = identifier, onClick = onClick,
            modifier = modifier, enabled = enabled, pending = pending, maxLines = maxLines, icon = icon)
        return
    }
    val inProgress = conclaveString("ds_in_progress")
    val buttonModifier = modifier.heightIn(min = 48.dp).testTag(identifier)
        .semantics { if (pending) stateDescription = inProgress }
    val active = enabled && !pending
    val scheme = MaterialTheme.colorScheme
    val content: @Composable () -> Unit = { ButtonLabel(title, identifier, pending, maxLines) }
    when (role) {
        ConclaveButtonRole.Primary -> Button(onClick = onClick, modifier = buttonModifier, enabled = active,
            colors = ButtonDefaults.buttonColors(containerColor = scheme.primaryContainer, contentColor = scheme.onPrimaryContainer)) {
            content()
        }
        ConclaveButtonRole.Tonal -> FilledTonalButton(onClick = onClick, modifier = buttonModifier, enabled = active) { content() }
        ConclaveButtonRole.Text -> TextButton(onClick = onClick, modifier = buttonModifier, enabled = active) { content() }
        ConclaveButtonRole.Destructive -> TextButton(onClick = onClick, modifier = buttonModifier, enabled = active,
            colors = ButtonDefaults.textButtonColors(contentColor = scheme.error)) { content() }
    }
}

internal object ConclaveBrandButtonMetrics {
    val height = 54.dp
    val compactHeight = 48.dp
    val edgeLight = 1.5.dp
    val edgeDark = 1.dp
}

@Composable
internal fun ConclaveBrandButton(
    title: String, isMain: Boolean, identifier: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    enabled: Boolean = true, pending: Boolean = false, maxLines: Int = Int.MAX_VALUE, icon: ImageVector? = null,
    compact: Boolean = false, reservedTitles: List<String> = emptyList(),
) {
    val scheme = MaterialTheme.colorScheme
    val ext = LocalConclaveExtendedColors.current
    val inProgress = conclaveString("ds_in_progress")
    val interactions = remember { MutableInteractionSource() }
    val pressed by interactions.collectIsPressedAsState()
    val ready = enabled || pending
    val fill = when {
        !isMain -> if (pressed) scheme.surfaceVariant else ext.secondButtonFill
        !ready -> scheme.surfaceVariant
        pressed -> Color(DesignTokens.iosAppCoralFillPressed)
        else -> scheme.primaryContainer
    }
    val ink = when {
        !ready -> scheme.onSurfaceVariant
        isMain -> scheme.onPrimaryContainer
        else -> scheme.onSurface
    }
    val edge = if (isMain) null else BorderStroke(
        if (conclaveUsesDarkAppearance()) ConclaveBrandButtonMetrics.edgeDark else ConclaveBrandButtonMetrics.edgeLight,
        if (ready) ext.secondButtonEdge else scheme.outlineVariant,
    )
    Button(
        onClick = onClick,
        enabled = enabled && !pending,
        shape = RoundedCornerShape(DesignTokens.radiusButton.dp),
        colors = ButtonDefaults.buttonColors(containerColor = fill, contentColor = ink, disabledContainerColor = fill,
            disabledContentColor = ink),
        border = edge,
        elevation = null,
        interactionSource = interactions,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        modifier = modifier.then(if (compact) Modifier else Modifier.fillMaxWidth())
            .heightIn(min = if (compact) ConclaveBrandButtonMetrics.compactHeight else ConclaveBrandButtonMetrics.height)
            .testTag(identifier).semantics { if (pending) stateDescription = inProgress },
    ) {
        if (pending) {
            CircularProgressIndicator(modifier = Modifier.size(18.dp), color = ink, strokeWidth = 2.dp)
            Spacer(Modifier.width(8.dp))
        } else if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(22.dp))
            Spacer(Modifier.width(8.dp))
        }
        val style = MaterialTheme.typography.bodyLarge.copy(
            fontSize = if (compact) 15.sp else 17.sp,
            letterSpacing = 0.sp,
            fontWeight = if (isMain) FontWeight.Bold else FontWeight.SemiBold,
        )
        ReservedHeight(others = reservedTitles, style = style, contentAlignment = Alignment.Center) {
            ConclaveText(title, line = "$identifier.title", textAlign = TextAlign.Center, maxLines = maxLines, style = style)
        }
    }
}

@Composable
internal fun ReservedHeight(
    others: List<String>, style: TextStyle, modifier: Modifier = Modifier, contentAlignment: Alignment = Alignment.CenterStart,
    grows: Boolean = true, content: @Composable () -> Unit,
) {
    Layout(
        modifier = modifier,
        content = {
            Box(contentAlignment = contentAlignment) { content() }
            for (other in others) {
                Text(other, style = style, modifier = Modifier.clearAndSetSemantics { })
            }
        },
    ) { measurables, constraints ->
        val shown = measurables.first().measure(constraints.copy(minHeight = 0))
        val hidden = measurables.drop(1).map { it.measure(constraints.copy(minWidth = 0, minHeight = 0)) }
        val reserved = hidden.maxOfOrNull { it.height } ?: 0
        val height = if (grows) maxOf(shown.height, reserved) else reserved
        layout(shown.width, height) {
            shown.placeRelative(0, contentAlignment.align(IntSize(0, shown.height), IntSize(0, height), layoutDirection).y)
        }
    }
}

@Composable
private fun ButtonLabel(title: String, identifier: String, pending: Boolean, maxLines: Int) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (pending) {
            CircularProgressIndicator(modifier = Modifier.size(18.dp), color = LocalContentColor.current, strokeWidth = 2.dp)
            Spacer(Modifier.width(8.dp))
        }
        ConclaveText(title, line = "$identifier.title", textAlign = TextAlign.Center, maxLines = maxLines)
    }
}

@Composable
internal fun ConclaveIconButton(
    description: String, icon: ImageVector, identifier: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    enabled: Boolean = true, tint: Color = LocalContentColor.current,
) {
    IconButton(onClick = onClick, enabled = enabled, modifier = modifier.testTag(identifier)) {
        Icon(icon, contentDescription = description, tint = tint)
    }
}

@Composable
internal fun ConclaveCloseButton(title: String?, onClick: () -> Unit, modifier: Modifier = Modifier, identifier: String = "panel.close") {
    val description = if (title != null) conclaveString("ds_close_title", title) else conclaveString("ds_close")
    ConclaveIconButton(description, ConclaveIcons.CloseFill0, identifier, onClick, modifier)
}

@Composable
internal fun ConclaveBackButton(toCall: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, identifier: String = "panel.close") {
    val description = if (toCall) conclaveString("ds_back_to_call") else conclaveString("ds_back")
    ConclaveIconButton(description, ConclaveIcons.ArrowBackFill0, identifier, onClick, modifier)
}

@Composable
internal fun ConclaveIconToggleButton(
    description: String, stateText: String, icon: ImageVector, checkedIcon: ImageVector, checked: Boolean,
    onCheckedChange: (Boolean) -> Unit, identifier: String, modifier: Modifier = Modifier, enabled: Boolean = true,
) {
    IconToggleButton(checked = checked, onCheckedChange = onCheckedChange, enabled = enabled,
        modifier = modifier.testTag(identifier).semantics { stateDescription = stateText }) {
        Icon(if (checked) checkedIcon else icon, contentDescription = description)
    }
}
