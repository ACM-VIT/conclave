package conclave.module

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.TopAppBarScrollBehavior
import androidx.compose.material3.TwoRowsTopAppBar
import androidx.compose.material3.rememberTopAppBarState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

private val TitleMargin = 16.dp
private val TitleSpaceBelow = 18.dp
private const val TitleMaxLines = 2

internal val LocalPageTitleScroll: ProvidableCompositionLocal<NestedScrollConnection?> = compositionLocalOf { null }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun rememberPageTitleScroll(page: String): TopAppBarScrollBehavior =
    key(page) { TopAppBarDefaults.exitUntilCollapsedScrollBehavior(rememberTopAppBarState()) }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PageTitleContent(scroll: TopAppBarScrollBehavior?, page: String, content: @Composable () -> Unit) {
    if (scroll == null) {
        content()
        return
    }
    CompositionLocalProvider(LocalPageTitleScroll provides scroll.nestedScrollConnection) { key(page) { content() } }
}

internal class PaddingAboveBottom(private val padding: PaddingValues) : PaddingValues {
    override fun calculateLeftPadding(layoutDirection: LayoutDirection): Dp = padding.calculateLeftPadding(layoutDirection)
    override fun calculateTopPadding(): Dp = padding.calculateTopPadding()
    override fun calculateRightPadding(layoutDirection: LayoutDirection): Dp = padding.calculateRightPadding(layoutDirection)
    override fun calculateBottomPadding(): Dp = 0.dp
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
internal fun ConclavePageTitleBar(
    title: String, scroll: TopAppBarScrollBehavior, navigationIcon: @Composable () -> Unit, modifier: Modifier = Modifier,
    expandedModifier: Modifier = Modifier, collapsedModifier: Modifier = Modifier,
    windowInsets: WindowInsets = TopAppBarDefaults.windowInsets, actions: @Composable RowScope.() -> Unit = {},
) {
    val surface = MaterialTheme.colorScheme.surface
    val large = MaterialTheme.typography.headlineMedium
    val small = MaterialTheme.typography.titleLarge
    val measurer = rememberTextMeasurer(cacheSize = 1)
    val density = LocalDensity.current
    val layoutDirection = LocalLayoutDirection.current
    BoxWithConstraints(modifier) {
        val sides = with(density) { (TitleMargin * 2).roundToPx() } + windowInsets.getLeft(density, layoutDirection) +
            windowInsets.getRight(density, layoutDirection)
        val width = (constraints.maxWidth - sides).coerceAtLeast(0)
        val titleHeight = remember(title, large, width, density) {
            val measured = measurer.measure(title, large, maxLines = TitleMaxLines, constraints = Constraints(maxWidth = width))
            with(density) { measured.size.height.toDp() }
        }
        TwoRowsTopAppBar(
            title = { expanded ->
                Text(title, style = if (expanded) large else small, maxLines = if (expanded) TitleMaxLines else 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = if (expanded) expandedModifier.semantics { heading() }.padding(bottom = TitleSpaceBelow)
                    else collapsedModifier.semantics { heading() })
            },
            navigationIcon = navigationIcon,
            actions = actions,
            collapsedHeight = TopAppBarDefaults.TopAppBarExpandedHeight,
            expandedHeight = TopAppBarDefaults.TopAppBarExpandedHeight + titleHeight + TitleSpaceBelow,
            windowInsets = windowInsets,
            colors = TopAppBarDefaults.topAppBarColors(containerColor = surface, scrolledContainerColor = surface),
            scrollBehavior = scroll,
        )
    }
}
