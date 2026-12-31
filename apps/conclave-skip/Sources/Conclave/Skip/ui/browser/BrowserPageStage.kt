package conclave.module

import android.content.MutableContextWrapper
import android.widget.FrameLayout
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlin.math.roundToInt

private const val WIDE_BAR_DP = 480

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BrowserPageStage(page: BrowserPagePresenter, onShowVideo: () -> Unit, onTapped: () -> Unit) {
    val model = page.model
    val density = LocalDensity.current.density
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    SideEffect { page.onTapped = onTapped }
    val isInPip = PipController.inPipMode
    val isSeen = if (isInPip) !PipController.isStashed else !LocalIsStageCovered.current
    DisposableEffect(page, lifecycle, isSeen) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START) page.setOnScreen(isSeen)
            if (event == Lifecycle.Event.ON_STOP) page.setOnScreen(false)
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            page.setOnScreen(false)
        }
    }
    val isKeyboardUp = WindowInsets.isImeVisible
    var hadKeyboard by remember { mutableStateOf(false) }
    LaunchedEffect(isKeyboardUp) {
        if (hadKeyboard && !isKeyboardUp) page.setTyping(false)
        hadKeyboard = isKeyboardUp
    }
    var roomBelow by remember { mutableIntStateOf(0) }
    var area by remember { mutableStateOf(IntSize.Zero) }
    LaunchedEffect(area, isInPip) {
        if (!isInPip) page.setStage(width = area.width.toDouble() / density, height = area.height.toDouble() / density)
    }
    Column(Modifier.fillMaxSize()) {
        if (!isInPip) {
            BrowserPageBar(page, model, onShowVideo)
            HorizontalDivider(color = LocalConclaveExtendedColors.current.border)
        }
        Box(
            Modifier.weight(1f).fillMaxWidth().onSizeChanged { size -> area = size }.onGloballyPositioned { area ->
                val bottom = area.positionInRoot().y.roundToInt() + area.size.height
                roomBelow = (area.findRootCoordinates().size.height - bottom).coerceAtLeast(0)
            }.consumeWindowInsets(WindowInsets(bottom = roomBelow))
                .windowInsetsPadding(WindowInsets.ime.only(WindowInsetsSides.Bottom)).clipToBounds(),
        ) {
            BrowserPageArea(page, model, onShowVideo)
        }
    }
}

@Composable
private fun BrowserPageBar(page: BrowserPagePresenter, model: BrowserPageModel, onShowVideo: () -> Unit) {
    var isEditing by remember { mutableStateOf(false) }
    val stacked = LocalDensity.current.fontScale >= 1.5f
    LaunchedEffect(model.canUse) { if (!model.canUse) isEditing = false }
    BoxWithConstraints(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer)) {
        val isWide = maxWidth.value >= WIDE_BAR_DP
        val address: @Composable (Modifier) -> Unit = { modifier ->
            BrowserPageAddressText(model, modifier) {
                page.setTyping(false)
                isEditing = true
            }
        }
        if (isEditing) {
            BrowserPageAddressEditor(page, model) {
                page.clearProblem()
                isEditing = false
            }
        } else if (stacked) {
            Column(Modifier.fillMaxWidth().padding(4.dp)) {
                address(Modifier.fillMaxWidth())
                Row(verticalAlignment = Alignment.CenterVertically) {
                    BrowserPageLeadingTools(page, model, isWide)
                    Spacer(Modifier.weight(1f))
                    BrowserPageTrailingTools(page, model, isWide, onShowVideo)
                }
            }
        } else {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                BrowserPageLeadingTools(page, model, isWide)
                address(Modifier.weight(1f))
                BrowserPageTrailingTools(page, model, isWide, onShowVideo)
            }
        }
    }
}

@Composable
private fun RowScope.BrowserPageLeadingTools(page: BrowserPagePresenter, model: BrowserPageModel, isWide: Boolean) {
    if (!model.canUse) return
    ActivityToolButton(conclaveString("ds_back"), ConclaveIcons.ArrowBackFill0, selected = false, pending = false,
        enabled = model.canGoBack, identifier = "browser.back") { page.control(BrowserPageAction.back) }
    if (isWide) {
        ActivityToolButton(conclaveString("br_forward"), Icons.AutoMirrored.Rounded.ArrowForward, selected = false, pending = false,
            enabled = model.canGoForward, identifier = "browser.forward") { page.control(BrowserPageAction.forward) }
    }
    ActivityToolButton(conclaveString("br_reload"), ConclaveIcons.RefreshFill0, selected = false, pending = model.isLoading,
        enabled = true, identifier = "browser.reload") { page.control(BrowserPageAction.reload) }
}

@Composable
private fun RowScope.BrowserPageTrailingTools(page: BrowserPagePresenter, model: BrowserPageModel, isWide: Boolean, onShowVideo: () -> Unit) {
    if (model.canUse) {
        ActivityToolButton(conclaveString(if (page.isTyping) "br_hide_keyboard" else "br_keyboard"), ConclaveIcons.KeyboardFill0,
            selected = page.isTyping, pending = false, enabled = model.notice != BrowserPageNotice.unreachable,
            identifier = "browser.keyboard") { page.setTyping(!page.isTyping) }
    }
    if (model.canUse || model.isHost) {
        BrowserPageMenu(page, model, isWide, onShowVideo)
    } else {
        ActivityToolButton(conclaveString("stg_show_video"), ConclaveIcons.VideocamFill1, selected = false, pending = false,
            enabled = true, identifier = "stage.activity.showVideo", onClick = onShowVideo)
    }
}

@Composable
private fun BrowserPageAddressText(model: BrowserPageModel, modifier: Modifier, onEdit: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val sharer = browserPageSharer(model)
    val label = if (model.canUse) conclaveString("br_address", model.address) else model.site
    val shape = RoundedCornerShape(12.dp)
    val surface = if (model.canUse) {
        Modifier.clip(shape).background(scheme.surfaceContainerHigh).clickable(role = Role.Button, onClick = onEdit)
    } else {
        Modifier
    }
    Column(
        modifier.padding(horizontal = 4.dp).then(surface).heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 4.dp)
            .testTag(if (model.canUse) "browser.address" else "browser.site").semantics(mergeDescendants = true) {
                contentDescription = label
                if (sharer.isNotEmpty()) stateDescription = sharer
                if (!model.canUse) heading()
            },
        verticalArrangement = Arrangement.Center,
    ) {
        Text(model.site, style = MaterialTheme.typography.titleSmall, color = scheme.onSurface, maxLines = 1,
            overflow = TextOverflow.StartEllipsis, modifier = Modifier.clearAndSetSemantics {})
        if (sharer.isNotEmpty()) {
            Text(sharer, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, maxLines = 1,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.clearAndSetSemantics {})
        }
    }
}

@Composable
private fun BrowserPageAddressEditor(page: BrowserPagePresenter, model: BrowserPageModel, onDone: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val focus = remember { FocusRequester() }
    var draft by remember { mutableStateOf(TextFieldValue(model.address, TextRange(0, model.address.length))) }
    var hadFocus by remember { mutableStateOf(false) }
    val label = conclaveString("br_website")
    LaunchedEffect(Unit) { focus.requestFocus() }
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        BasicTextField(
            value = draft,
            onValueChange = {
                if (it.text != draft.text) page.clearProblem()
                draft = it
            },
            singleLine = true,
            textStyle = MaterialTheme.typography.bodyLarge.copy(color = scheme.onSurface),
            cursorBrush = SolidColor(scheme.primary),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false, imeAction = ImeAction.Go),
            keyboardActions = KeyboardActions(onGo = { if (page.open(draft.text)) onDone() }),
            decorationBox = { field ->
                Box(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).background(scheme.surfaceContainerHigh, RoundedCornerShape(12.dp))
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.CenterStart,
                ) { field() }
            },
            modifier = Modifier.weight(1f).padding(start = 4.dp).focusRequester(focus).testTag("browser.addressField")
                .semantics { contentDescription = label }.onFocusChanged {
                    if (hadFocus && !it.isFocused) onDone()
                    hadFocus = it.isFocused
                },
        )
        TextButton(onClick = onDone, colors = ButtonDefaults.textButtonColors(contentColor = scheme.onSurface),
            modifier = Modifier.heightIn(min = 48.dp).testTag("browser.cancelEditing")) {
            Text(conclaveString("ds_cancel"), maxLines = 1)
        }
    }
}

@Composable
private fun BrowserPageMenu(page: BrowserPagePresenter, model: BrowserPageModel, isWide: Boolean, onShowVideo: () -> Unit) {
    var isOpen by remember { mutableStateOf(false) }
    var confirmsClose by remember { mutableStateOf(false) }
    val choose: (() -> Unit) -> (() -> Unit) = { action ->
        {
            isOpen = false
            action()
        }
    }
    Box {
        ActivityToolButton(conclaveString("br_more_actions"), ConclaveIcons.MoreVertFill0, selected = false, pending = model.isClosing,
            enabled = true, identifier = "browser.menu") { isOpen = true }
        ConclaveDropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }, identifier = "browser.actions") {
            if (model.canUse) {
                if (!isWide) {
                    ConclaveMenuItem(conclaveString("br_forward"), "browser.menu.forward", choose { page.control(BrowserPageAction.forward) },
                        leadingIcon = Icons.AutoMirrored.Rounded.ArrowForward, enabled = model.canGoForward)
                }
                ConclaveMenuItem(conclaveString("br_copy"), "browser.menu.copy", choose { page.copy() },
                    leadingIcon = ConclaveIcons.ContentCopyFill0)
                ConclaveMenuItem(conclaveString("pm_paste"), "browser.menu.paste", choose { (page.surface as? BrowserPageHost)?.pasteClipboard() },
                    leadingIcon = ConclaveIcons.ContentPasteFill0)
            }
            ConclaveMenuItem(conclaveString("stg_show_video"), "browser.menu.showVideo", choose(onShowVideo),
                leadingIcon = ConclaveIcons.VideocamFill1)
            if (model.isHost) {
                ConclaveMenuDivider()
                ConclaveMenuHeader(conclaveString("br_who_can_use"), "browser.menu.access")
                ConclaveMenuItem(conclaveString("br_everyone"), "browser.menu.everyone",
                    choose { page.setAccess(SharedBrowserAccess.everyone) },
                    role = ConclaveMenuRole.Single(model.access == SharedBrowserAccess.everyone))
                ConclaveMenuItem(browserPageOnlySharer(model), "browser.menu.onlySharer",
                    choose { page.setAccess(SharedBrowserAccess.sharer) },
                    role = ConclaveMenuRole.Single(model.access == SharedBrowserAccess.sharer))
                ConclaveMenuDivider()
                ConclaveMenuItem(conclaveString("ds_close"), "browser.menu.close", choose { confirmsClose = true },
                    role = ConclaveMenuRole.Destructive, leadingIcon = ConclaveIcons.CloseFill0, enabled = !model.isClosing)
            }
        }
    }
    if (confirmsClose) {
        AlertDialog(
            onDismissRequest = { confirmsClose = false },
            title = { Text(conclaveString("act_close_browser_title")) },
            confirmButton = {
                TextButton(onClick = {
                    confirmsClose = false
                    page.close()
                }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
                    Text(conclaveString("act_close_confirm"))
                }
            },
            dismissButton = { TextButton(onClick = { confirmsClose = false }) { Text(conclaveString("ds_cancel")) } },
        )
    }
}

@Composable
private fun BrowserPageArea(page: BrowserPagePresenter, model: BrowserPageModel, onShowVideo: () -> Unit) {
    val stageArgb = LocalConclaveExtendedColors.current.stage.toArgb()
    val isFailed = model.notice == BrowserPageNotice.unreachable || model.notice == BrowserPageNotice.undrawable
    val isCovered = isFailed || (!model.hasPicture && model.notice != BrowserPageNotice.none)
    val notice = browserPageNotice(model.notice)
    val picture = conclaveString("br_region", model.title.ifEmpty { model.site })
    val actions = listOf(
        "br_scroll_down" to { page.scroll(true) }, "br_scroll_up" to { page.scroll(false) },
        "br_zoom_in" to { page.zoom(true) }, "br_zoom_out" to { page.zoom(false) },
    ).map { (name, action) ->
        CustomAccessibilityAction(conclaveString(name)) {
            action()
            true
        }
    }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().testTag("browser.page").clearAndSetSemantics {
            if (!isCovered) {
                contentDescription = picture
                customActions = actions
            }
        }) {
            AndroidView(
                factory = { context -> FrameLayout(context) },
                modifier = Modifier.fillMaxSize(),
                onRelease = { container -> container.removeAllViews() },
                update = { container ->
                    val host = page.surface as? BrowserPageHost
                        ?: BrowserPageHost(MutableContextWrapper(container.context), page, stageArgb).also { page.surface = it }
                    if (host.parent !== container) {
                        (host.parent as? FrameLayout)?.removeView(host)
                        container.removeAllViews()
                        container.addView(host, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
                    }
                    host.show(container.context, model, page.isTyping)
                },
            )
        }
        if (isFailed) {
            ActivityFailureBlock(title = notice ?: "", detail = null, showsRetry = model.canTryAgain, identifier = "browser.failed",
                retryIdentifier = "browser.tryAgain", showVideoIdentifier = "browser.failedShowVideo", onRetry = { page.tryAgain() },
                onShowVideo = onShowVideo)
        } else if (isCovered) {
            ActivityLoadingBlock(notice ?: "", "browser.loading")
        }
        val chip = if (PipController.inPipMode) null else browserPageChip(page, model)
        if (chip != null) {
            Box(Modifier.align(Alignment.TopStart).padding(10.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
                ConclaveStageChip(title = chip, identifier = "browser.chip",
                    modifier = Modifier.background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(50)))
            }
        }
    }
}
