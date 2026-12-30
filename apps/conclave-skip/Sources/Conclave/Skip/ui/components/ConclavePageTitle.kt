package conclave.module

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val TitleSize = 20

internal class PaddingAboveBottom(private val padding: PaddingValues) : PaddingValues {
    override fun calculateLeftPadding(layoutDirection: LayoutDirection): Dp = padding.calculateLeftPadding(layoutDirection)
    override fun calculateTopPadding(): Dp = padding.calculateTopPadding()
    override fun calculateRightPadding(layoutDirection: LayoutDirection): Dp = padding.calculateRightPadding(layoutDirection)
    override fun calculateBottomPadding(): Dp = 0.dp
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ConclavePageTitleBar(
    title: String, navigationIcon: @Composable () -> Unit, modifier: Modifier = Modifier, titleModifier: Modifier = Modifier,
    windowInsets: WindowInsets = TopAppBarDefaults.windowInsets, actions: @Composable RowScope.() -> Unit = {},
    subtitle: @Composable () -> Unit = {},
) {
    TopAppBar(
        title = {
            Column {
                Text(title, style = conclaveHeadingStyle(TitleSize), maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis,
                    autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = TitleSize.sp),
                    modifier = titleModifier.semantics { heading() })
                subtitle()
            }
        },
        modifier = modifier,
        navigationIcon = navigationIcon,
        actions = actions,
        windowInsets = windowInsets,
    )
}
