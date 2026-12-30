package conclave.module

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

private val RowGap = 2.dp
private val GroupMargin = 16.dp
private val GroupCorner = 22.dp
private val RowCorner = 4.dp
private val RowMinHeight = 62.dp
private val RowSpacing = 14.dp
private val RowPadding = 9.dp
internal val GroupedRowShape = RoundedCornerShape(RowCorner)
internal val GroupedRowGroupShape = RoundedCornerShape(GroupCorner)

internal val ColorScheme.isLight: Boolean get() = surface.luminance() > 0.5f

internal val ColorScheme.groupedRow: Color get() = if (isLight) surfaceContainer else surfaceContainerHigh

internal val ColorScheme.groupedRowTile: Color get() = if (isLight) surfaceContainerHighest else surfaceBright

internal val ColorScheme.groupedRowSheet: Color get() = if (isLight) background else surfaceContainerLow

internal val ColorScheme.switchOffTrack: Color get() = if (isLight) surfaceDim else outlineVariant

internal fun ColorScheme.dimmed(color: Color, enabled: Boolean): Color =
    if (enabled) color else onSurface.copy(alpha = ConclaveDisabledOpacity.android.toFloat())

internal data class GroupedRowEdges(val first: Boolean, val last: Boolean)

internal fun <T> groupedRowEdges(items: List<T>, index: Int, isRow: (T) -> Boolean): GroupedRowEdges? {
    if (!isRow(items[index])) return null
    return GroupedRowEdges(first = index == 0 || !isRow(items[index - 1]), last = index == items.lastIndex || !isRow(items[index + 1]))
}

internal fun <T> LazyListScope.groupedItems(
    items: List<T>, key: (T) -> Any, contentType: (T) -> Any?, isRow: (T) -> Boolean, content: @Composable (T) -> Unit,
) {
    items(items.size, key = { key(items[it]) }, contentType = { contentType(items[it]) }) { index ->
        GroupedRowPlace(groupedRowEdges(items, index, isRow)) { content(items[index]) }
    }
}

@Composable
internal fun GroupedRowPlace(edges: GroupedRowEdges?, content: @Composable () -> Unit) {
    if (edges == null) content() else GroupedRowSegment(edges, content = content)
}

internal class GroupedRowEntry(val key: String, val contentType: String, val content: @Composable () -> Unit)

internal class GroupedRowsScope {
    val rows = mutableListOf<GroupedRowEntry>()

    fun row(key: String, contentType: String, content: @Composable () -> Unit) {
        rows.add(GroupedRowEntry(key, contentType, content))
    }
}

internal fun LazyListScope.groupedRows(build: GroupedRowsScope.() -> Unit) {
    groupedItems(GroupedRowsScope().apply(build).rows, key = { it.key }, contentType = { it.contentType }, isRow = { true }) { it.content() }
}

@Composable
private fun GroupedRowSegment(edges: GroupedRowEdges, margin: Dp = GroupMargin, content: @Composable () -> Unit) {
    val top = if (edges.first) GroupCorner else RowCorner
    val bottom = if (edges.last) GroupCorner else RowCorner
    Column(
        Modifier.fillMaxWidth().padding(start = margin, end = margin, top = if (edges.first) 0.dp else RowGap)
            .then(if (edges.first || edges.last) Modifier.clip(RoundedCornerShape(top, top, bottom, bottom)) else Modifier),
        verticalArrangement = Arrangement.spacedBy(RowGap),
    ) { content() }
}

@Composable
internal fun GroupedRowGroup(margin: Dp = GroupMargin, content: @Composable () -> Unit) {
    GroupedRowSegment(GroupedRowEdges(first = true, last = true), margin, content)
}

@Composable
internal fun GroupedRowStack(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(RowGap), content = content)
}

@Composable
internal fun GroupedRowGap() {
    Spacer(Modifier.height(16.dp))
}

@Composable
internal fun GroupedRowHeader(title: String, identifier: String, opensPage: Boolean = false, count: Int? = null) {
    ConclaveSectionHeader(title = title, identifier = identifier, count = count,
        modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = if (opensPage) 0.dp else 14.dp, bottom = 2.dp))
}

@Composable
internal fun GroupedRowFooter(text: String, identifier: String) {
    ConclaveSectionFooter(text = text, identifier = identifier, modifier = Modifier.padding(horizontal = 4.dp))
}

@Composable
internal fun GroupedRow(
    modifier: Modifier = Modifier,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    verticalAlignment: Alignment.Vertical = Alignment.CenterVertically,
    content: @Composable ColumnScope.() -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().clip(GroupedRowShape).background(MaterialTheme.colorScheme.groupedRow).semantics(mergeDescendants = true) {}
            .then(modifier).heightIn(min = RowMinHeight)
            .padding(start = if (leading == null) 16.dp else RowSpacing, end = 16.dp, top = RowPadding, bottom = RowPadding),
        horizontalArrangement = Arrangement.spacedBy(RowSpacing),
        verticalAlignment = verticalAlignment,
    ) {
        leading?.invoke()
        Column(Modifier.weight(1f), content = content)
        trailing?.invoke()
    }
}

@Composable
private fun GroupedRowHolder(content: @Composable () -> Unit) {
    Box(Modifier.size(40.dp).background(MaterialTheme.colorScheme.groupedRowTile, CircleShape), contentAlignment = Alignment.Center) { content() }
}

@Composable
internal fun GroupedRowIcon(icon: ImageVector, tint: Color = MaterialTheme.colorScheme.onSurface) {
    GroupedRowHolder { Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(21.dp)) }
}

@Composable
internal fun GroupedRowNumber(number: Int) {
    val style = rememberTabular(MaterialTheme.typography.labelLarge).copy(lineHeight = 1.2.em)
    GroupedRowHolder {
        Text(number.toString(), Modifier.padding(horizontal = 6.dp), style = style, color = MaterialTheme.colorScheme.onSurface, maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 6.sp, maxFontSize = style.fontSize))
    }
}

internal val groupedRowTitleStyle: TextStyle
    @Composable get() = MaterialTheme.typography.bodyLarge.copy(letterSpacing = 0.sp)

internal val groupedRowValueStyle: TextStyle
    @Composable get() = MaterialTheme.typography.bodyMedium.copy(letterSpacing = 0.sp)

@Composable
internal fun GroupedRowText(
    title: String, identifier: String, value: String? = null, enabled: Boolean = true,
    titleColor: Color = MaterialTheme.colorScheme.onSurface, valueColor: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    valueStyle: TextStyle = groupedRowValueStyle, valueLine: String = "$identifier.value",
    titleLines: Int = Int.MAX_VALUE, valueLines: Int = Int.MAX_VALUE,
) {
    ConclaveText(title, line = "$identifier.title", style = groupedRowTitleStyle,
        color = MaterialTheme.colorScheme.dimmed(titleColor, enabled), maxLines = titleLines, overflow = TextOverflow.Ellipsis)
    if (value != null) ConclaveText(value, line = valueLine, style = valueStyle, color = valueColor, maxLines = valueLines,
        overflow = TextOverflow.Ellipsis)
}

@Composable
internal fun GroupedRowSpinner(shown: Boolean) {
    Box(Modifier.size(20.dp)) {
        if (shown) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
    }
}

@Composable
internal fun GroupedActionRow(
    title: String, identifier: String, onClick: () -> Unit, modifier: Modifier = Modifier, value: String? = null, icon: ImageVector? = null,
    enabled: Boolean = true, pending: Boolean? = null, pendingState: String = conclaveString("ds_in_progress"), isDestructive: Boolean = false,
    titleColor: Color = MaterialTheme.colorScheme.onSurface, valueColor: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    trailing: (@Composable () -> Unit)? = if (pending == null) null else { { GroupedRowSpinner(pending) } },
) {
    val scheme = MaterialTheme.colorScheme
    val color = if (isDestructive) scheme.error else titleColor
    val waits = pending == true
    GroupedRow(
        modifier.testTag(identifier).clickable(enabled = enabled && !waits, role = Role.Button, onClick = onClick)
            .semantics { if (waits) stateDescription = pendingState },
        leading = if (icon == null) null else { { GroupedRowIcon(icon, scheme.dimmed(color, enabled)) } },
        trailing = trailing,
    ) {
        GroupedRowText(title, identifier, value, enabled, titleColor = color, valueColor = valueColor)
    }
}

@Composable
internal fun GroupedValueRow(
    title: String, value: String?, identifier: String, icon: ImageVector? = null, iconTint: Color = MaterialTheme.colorScheme.onSurface,
) {
    GroupedRow(Modifier.testTag(identifier), leading = if (icon == null) null else { { GroupedRowIcon(icon, iconTint) } }) {
        GroupedRowText(title, identifier, value)
    }
}

@Composable
internal fun GroupedNoteRow(text: String, icon: ImageVector, identifier: String, loading: Boolean = false) {
    GroupedRow(
        Modifier.testTag(identifier), leading = { GroupedRowIcon(icon) }, trailing = if (loading) { { GroupedRowSpinner(shown = true) } } else null,
    ) {
        ConclaveText(text, line = "$identifier.text", style = groupedRowTitleStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun GroupedSwitchRow(
    title: String, checked: Boolean, identifier: String, note: String? = null, icon: ImageVector? = null, enabled: Boolean = true,
    pending: Boolean = false, pendingState: String = conclaveString("ds_in_progress"), spokenTitle: String = title,
    onCheckedChange: (Boolean) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    GroupedRow(
        Modifier.testTag(identifier).conclaveSwitch(value = checked, enabled = enabled && !pending, onValueChange = onCheckedChange)
            .semantics {
                if (spokenTitle != title) contentDescription = spokenTitle
                if (pending) stateDescription = pendingState
            },
        leading = if (icon == null) null else { { GroupedRowIcon(icon, scheme.dimmed(scheme.onSurface, enabled)) } },
        trailing = { ConclaveSwitch(checked, enabled, pending) },
    ) {
        GroupedRowText(title, identifier, note, enabled, valueLine = "$identifier.note")
    }
}

@Composable
internal fun GroupedSplitSwitchRow(
    title: String, value: String, checked: Boolean, identifier: String, icon: ImageVector, onClick: () -> Unit, enabled: Boolean = true,
    pending: Boolean = false, onCheckedChange: (Boolean) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val pendingState = conclaveString("ds_in_progress")
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(GroupedRowShape).background(scheme.groupedRow), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).fillMaxHeight().testTag(identifier).clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = RowMinHeight).padding(horizontal = RowSpacing, vertical = RowPadding),
            horizontalArrangement = Arrangement.spacedBy(RowSpacing), verticalAlignment = Alignment.CenterVertically,
        ) {
            GroupedRowIcon(icon)
            Column(Modifier.weight(1f)) { GroupedRowText(title, identifier, value) }
        }
        Box(Modifier.width(1.dp).height(28.dp).background(scheme.outlineVariant))
        Box(
            Modifier.fillMaxHeight().testTag("$identifier.switch")
                .conclaveSwitch(value = checked, enabled = enabled && !pending, onValueChange = onCheckedChange)
                .semantics {
                    contentDescription = title
                    if (pending) stateDescription = pendingState
                }
                .padding(start = RowSpacing, end = 16.dp),
            contentAlignment = Alignment.Center,
        ) { ConclaveSwitch(checked, enabled, pending) }
    }
}

@Composable
internal fun GroupedRadioRow(
    title: String, selected: Boolean, identifier: String, detail: String? = null, enabled: Boolean = true, onSelect: () -> Unit,
) {
    GroupedRow(
        Modifier.testTag(identifier).selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onSelect),
        leading = { RadioButton(selected = selected, onClick = null, enabled = enabled) },
    ) {
        GroupedRowText(title, identifier, detail, enabled, valueLine = "$identifier.detail")
    }
}

@Composable
internal fun ConclaveSwitch(checked: Boolean, enabled: Boolean = true, pending: Boolean = false) {
    val scheme = MaterialTheme.colorScheme
    val thumb = Color(DesignTokens.neutralWhite)
    val faded = ConclaveDisabledOpacity.android.toFloat()
    val spinner = Color(DesignTokens.neutralZinc600)
    Switch(
        checked = checked, onCheckedChange = null, enabled = enabled,
        thumbContent = { if (pending) CircularProgressIndicator(Modifier.size(SwitchDefaults.IconSize), color = spinner, strokeWidth = 2.dp) },
        colors = SwitchDefaults.colors(
            checkedThumbColor = thumb, checkedTrackColor = scheme.primaryContainer, checkedBorderColor = Color.Transparent,
            uncheckedThumbColor = thumb, uncheckedTrackColor = scheme.switchOffTrack, uncheckedBorderColor = Color.Transparent,
            disabledCheckedThumbColor = thumb.copy(alpha = 0.6f), disabledCheckedTrackColor = scheme.primaryContainer.copy(alpha = faded),
            disabledCheckedBorderColor = Color.Transparent, disabledUncheckedThumbColor = thumb.copy(alpha = 0.6f),
            disabledUncheckedTrackColor = scheme.switchOffTrack.copy(alpha = faded), disabledUncheckedBorderColor = Color.Transparent,
        ),
    )
}
