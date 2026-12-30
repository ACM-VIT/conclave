package conclave.module

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val LOBBY_STACKED_FONT_SCALE = 1.5f

@Composable
internal fun lobbyRowStyle(): TextStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp, letterSpacing = 0.sp)

@Composable
internal fun LobbyDetailRow(
    title: String, value: String, modifier: Modifier = Modifier, endPadding: Dp = 16.dp, maxLines: Int = 3,
    accessory: @Composable RowScope.() -> Unit,
) {
    LobbyDetailRow(title, modifier, endPadding, content = { align, slot ->
        Text(value, style = lobbyRowStyle(), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = align,
            maxLines = maxLines, overflow = TextOverflow.Ellipsis, modifier = slot)
    }, accessory = accessory)
}

@Composable
internal fun LobbyDetailRow(
    title: String, modifier: Modifier = Modifier, endPadding: Dp = 16.dp,
    content: @Composable (TextAlign, Modifier) -> Unit, accessory: @Composable RowScope.() -> Unit,
) {
    val stacked = LocalDensity.current.fontScale > LOBBY_STACKED_FONT_SCALE
    Row(
        modifier = modifier.fillMaxWidth().heightIn(min = 52.dp).padding(start = 16.dp, end = endPadding),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (stacked) {
            Column(Modifier.weight(1f).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = lobbyRowStyle())
                content(TextAlign.Start, Modifier.fillMaxWidth())
            }
        } else {
            Text(title, style = lobbyRowStyle())
            content(TextAlign.End, Modifier.weight(1f))
        }
        accessory()
    }
}

@Composable
internal fun LobbyRowIcon(icon: ImageVector, tint: Color) {
    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(24.dp))
}
