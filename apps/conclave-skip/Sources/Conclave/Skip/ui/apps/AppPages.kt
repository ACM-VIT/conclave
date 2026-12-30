package conclave.module

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.SortByAlpha
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun AppWheelNotices(
    host: AppHostPresenter,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
    color: Color = Color.Unspecified,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (notice in host.wheelNotices) {
            when (notice) {
                WheelPageNotice.unconfirmed ->
                    Text(conclaveString("app_wheel_unconfirmed"), Modifier.testTag("app.wheel.unconfirmed"), color = color, style = style)
                WheelPageNotice.waiting ->
                    Text(conclavePlural("app_wheel_waiting", host.wheel.waitingNames, host.wheel.waitingNames),
                        Modifier.testTag("app.wheel.waiting"), color = color, style = style)
                WheelPageNotice.full -> Text(conclaveString("app_wheel_full"), Modifier.testTag("app.wheel.full"), color = color, style = style)
            }
        }
    }
}

@Composable
internal fun AppWheelPage(host: AppHostPresenter, reservation: PaddingValues) {
    val wheel = host.wheel
    var confirmClear by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { host.refreshRoster() }
    LazyColumn(Modifier.fillMaxSize().testTag("app.wheel.page"), contentPadding = reservation) {
        if (!wheel.isReady) {
            appPageClosed("wheel")
        } else {
            if (wheel.canEdit) {
                item(key = "add") {
                    OutlinedTextField(
                        value = host.wheelDraft.text,
                        onValueChange = { value -> host.editWheelDraft(value) },
                        label = { Text(conclaveString("app_wheel_add_name")) },
                        singleLine = false,
                        maxLines = 4,
                        enabled = !wheel.isFull,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { host.submitWheelDraft() }),
                        supportingText = if (host.wheelNotices.count > 0) ({ AppWheelNotices(host) }) else null,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).testTag("app.wheel.add"),
                    )
                }
                groupedRows {
                    row("everyone", "action") {
                        val missing = wheel.missingNames.count
                        GroupedActionRow(conclaveString("app_wheel_add_everyone"), "app.wheel.addEveryone", { host.addEveryoneToWheel() },
                            value = conclavePlural("app_wheel_missing", missing, missing), icon = ConclaveIcons.GroupsFill1,
                            enabled = missing > 0 && !wheel.isFull,
                            trailing = { GroupedRowSpinner(wheel.isPending(AppPageCommandKind.addEntries, target = "everyone")) })
                    }
                }
                item(key = "gap.names") { GroupedRowGap() }
            }
            if (!wheel.canEdit && host.wheelNotices.count > 0) {
                item(key = "notices") {
                    AppWheelNotices(host, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                        MaterialTheme.typography.bodySmall, MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            groupedRows {
                if (wheel.entries.count == 0) {
                    row("empty", "note") {
                        GroupedNoteRow(conclaveString("app_wheel_empty"), activityGlyphIcon(ActivityGlyph.wheel), "app.wheel.empty")
                    }
                }
                for (entry in wheel.entries) row("e:" + entry.id, "entry") { AppWheelEntryRow(host, wheel, entry) }
            }
            item(key = "gap.actions") { GroupedRowGap() }
            if (wheel.canEdit) {
                groupedRows {
                    row("shuffle", "action") {
                        GroupedActionRow(conclaveString("app_wheel_shuffle"), "app.wheel.shuffle", { host.shuffleWheel() },
                            icon = Icons.Rounded.Shuffle, enabled = wheel.canReorder && wheel.entries.count >= 2,
                            pending = wheel.isPending(AppPageCommandKind.shuffle))
                    }
                    row("sort", "action") {
                        GroupedActionRow(conclaveString("app_wheel_sort"), "app.wheel.sort", { host.sortWheel() },
                            icon = Icons.Rounded.SortByAlpha, enabled = wheel.canReorder && wheel.entries.count >= 2,
                            pending = wheel.isPending(AppPageCommandKind.sort))
                    }
                    row("clear", "action") {
                        GroupedActionRow(conclaveString("app_wheel_clear_names"), "app.wheel.clear", { confirmClear = true },
                            icon = ConclaveIcons.DeleteFill1, enabled = wheel.canReorder && wheel.entries.count > 0,
                            pending = wheel.isPending(AppPageCommandKind.clearEntries), isDestructive = true)
                    }
                }
                item(key = "gap.switches") { GroupedRowGap() }
            }
            groupedRows {
                if (wheel.canEdit) {
                    row("removeWinner", "switch") {
                        GroupedSwitchRow(conclaveString("app_wheel_remove_winner"), wheel.removeWinner, "app.wheel.removeWinner",
                            note = conclaveString("app_wheel_remove_winner_detail"), icon = ConclaveIcons.PersonRemoveFill1,
                            pending = wheel.isPending(AppPageCommandKind.setRemoveWinner)) { value -> host.setWheelRemoveWinner(value) }
                    }
                }
                row("sounds", "switch") {
                    GroupedSwitchRow(conclaveString("app_wheel_sounds"), wheel.sounds, "app.wheel.sounds", icon = ConclaveIcons.VolumeUpFill1,
                        pending = wheel.isPending(AppPageCommandKind.setSounds)) { value -> host.setWheelSounds(value) }
                }
            }
            if (wheel.results.count > 0) {
                item(key = "h:results") { GroupedRowHeader(conclaveString("app_wheel_results"), "app.wheel.header.results") }
                groupedRows {
                    for (result in wheel.results) {
                        row("r:" + result.id, "result") {
                            GroupedValueRow(result.label, result.byName.ifEmpty { null }, "app.wheel.result", ConclaveIcons.EmojiEventsFill1)
                        }
                    }
                    if (wheel.canEdit) {
                        row("results.clear", "action") {
                            GroupedActionRow(conclaveString("app_wheel_clear_results"), "app.wheel.clearResults", { host.clearWheelResults() },
                                icon = ConclaveIcons.DeleteFill1, pending = wheel.isPending(AppPageCommandKind.clearResults))
                        }
                    }
                }
            }
        }
    }
    if (confirmClear) {
        val scheme = MaterialTheme.colorScheme
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text(conclaveString("app_wheel_clear_title")) },
            text = { Text(conclaveString("app_wheel_clear_message")) },
            confirmButton = {
                TextButton(onClick = {
                    confirmClear = false
                    host.clearWheelNames()
                }, colors = ButtonDefaults.textButtonColors(contentColor = scheme.error)) { Text(conclaveString("app_wheel_clear_confirm")) }
            },
            dismissButton = { TextButton(onClick = { confirmClear = false }) { Text(conclaveString("ds_cancel")) } },
        )
    }
}

@Composable
internal fun AppWatchPage(host: AppHostPresenter, reservation: PaddingValues) {
    val watch = host.watch
    var query by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(Unit) { host.loadWatchTrending() }
    Column(Modifier.fillMaxSize().testTag("app.watch.page")) {
        if (watch.isReady) {
            ConclaveSearchField(
                query = query,
                onQueryChange = { value ->
                    query = value
                    if (value.isEmpty()) host.clearWatchSearch()
                },
                identifier = "app.watch.search",
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                placeholder = conclaveString("app_watch_search_prompt"),
                onSearch = {
                    val submitted = query
                    host.submitWatchSearch(submitted)
                    if (WatchLinkPolicy.videoId(submitted).isNotEmpty()) query = ""
                },
            )
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = reservation) {
            if (!watch.isReady) {
                appPageClosed("watch")
            } else {
                val hasStatus = watch.videoId.isNotEmpty() || !watch.canControl || watch.requestDeclined
                val watchIcon = activityGlyphIcon(ActivityGlyph.watch)
                groupedRows {
                    if (watch.videoId.isNotEmpty()) {
                        row("now", "status") {
                            AppWatchStatusRow(watch.title.ifEmpty { appHostName("watch") }, appWatchPlayback(watch.playback), "app.watch.now")
                        }
                    } else if (!watch.canControl) {
                        row("waiting", "note") { GroupedNoteRow(conclaveString("app_watch_waiting"), watchIcon, "app.watch.waiting") }
                    }
                    if (watch.requestDeclined) {
                        row("declined", "note") { GroupedNoteRow(conclaveString("app_watch_declined"), ConclaveIcons.CloseFill0, "app.watch.declined") }
                    }
                }
                if (hasStatus && watch.searchPhase != WatchSearchPhase.idle) item(key = "gap.search") { GroupedRowGap() }
                groupedRows {
                    when (watch.searchPhase) {
                        WatchSearchPhase.idle -> Unit
                        WatchSearchPhase.searching -> row("searching", "note") {
                            GroupedNoteRow(conclaveString("ds_loading"), ConclaveIcons.SearchFill0, "app.watch.searching", loading = true)
                        }
                        WatchSearchPhase.results -> for (video in watch.results) row("s:" + video.id, "video") { AppWatchVideoRow(host, watch, video) }
                        WatchSearchPhase.empty -> row("noResults", "note") {
                            GroupedNoteRow(conclaveString("ds_no_results"), ConclaveIcons.SearchFill0, "app.watch.noResults")
                        }
                        WatchSearchPhase.unavailable -> row("searchOff", "note") {
                            GroupedNoteRow(conclaveString("app_watch_search_off"), ConclaveIcons.SearchFill0, "app.watch.searchOff")
                        }
                        WatchSearchPhase.failed -> row("searchFailed", "note") {
                            GroupedNoteRow(conclaveString("app_watch_search_failed"), ConclaveIcons.SearchFill0, "app.watch.searchFailed")
                        }
                    }
                }
                if (query.isEmpty() && watch.queue.count == 0 && watch.searchPhase == WatchSearchPhase.idle) {
                    if (watch.trending.count > 0) {
                        item(key = "h:trending") {
                            GroupedRowHeader(conclaveString("app_watch_trending"), "app.watch.header.trending", opensPage = !hasStatus)
                        }
                        groupedRows { for (video in watch.trending) row("t:" + video.id, "video") { AppWatchVideoRow(host, watch, video) } }
                    }
                    item(key = "h:classics") {
                        GroupedRowHeader(conclaveString("app_watch_classics"), "app.watch.header.classics", opensPage = !hasStatus && watch.trending.count == 0)
                    }
                    groupedRows { for (video in WatchClassics.items) row("c:" + video.id, "video") { AppWatchVideoRow(host, watch, video) } }
                }
                item(key = "h:queue") { GroupedRowHeader(conclaveString("app_watch_up_next"), "app.watch.header.queue") }
                groupedRows {
                    if (watch.queue.count == 0) {
                        row("queue.empty", "note") { GroupedNoteRow(conclaveString("app_watch_queue_empty"), watchIcon, "app.watch.queueEmpty") }
                    }
                    for (item in watch.queue) row("q:" + item.id, "queued") { AppWatchQueueRow(host, watch, item) }
                }
                if (watch.isHost && watch.requests.count > 0) {
                    item(key = "h:requests") { GroupedRowHeader(conclaveString("app_watch_requests"), "app.watch.header.requests") }
                    groupedRows {
                        for (request in watch.requests) row("rq:" + request.id, "request") { AppWatchRequestRow(host, watch, request) }
                    }
                } else if (watch.canRequest) {
                    val mine = watch.myRequest
                    if (mine != null) {
                        item(key = "h:requests") { GroupedRowHeader(conclaveString("app_watch_requests"), "app.watch.header.requests") }
                        groupedRows {
                            row("mine", "status") {
                                AppWatchStatusRow(mine.title.ifEmpty { mine.videoId }, conclaveString("app_watch_pending"), "app.watch.myRequest")
                            }
                            row("mine.cancel", "action") {
                                GroupedActionRow(conclaveString("app_watch_cancel_request"), "app.watch.cancelRequest", { host.cancelWatchRequest() },
                                    icon = ConclaveIcons.CloseFill0, pending = watch.isPending(AppPageCommandKind.cancelRequest), isDestructive = true)
                            }
                        }
                    }
                    item(key = "f:requests") { GroupedRowFooter(conclaveString("app_watch_request_footer"), "app.watch.requestFooter") }
                }
                if (watch.isHost) {
                    item(key = "gap.control") { GroupedRowGap() }
                    groupedRows {
                        row("control", "switch") {
                            GroupedSwitchRow(conclaveString("app_watch_everyone_control"), watch.everyoneCanControl, "app.watch.everyoneCanControl",
                                icon = ConclaveIcons.GroupsFill1, pending = watch.lockPending) { value -> host.setWatchEveryoneCanControl(value) }
                        }
                    }
                    item(key = "f:control") {
                        GroupedRowFooter(conclaveString("app_watch_everyone_control_detail"), "app.watch.footer.control")
                    }
                }
            }
        }
    }
}

private fun LazyListScope.appPageClosed(appId: String) {
    groupedRows {
        row("closed", "note") {
            GroupedNoteRow(conclaveString("app_page_closed", appHostName(appId)), activityStageIcon(ActivityKind.app.rawValue, appId), "app.page.closed")
        }
    }
}

@Composable
internal fun AppWheelEntryRow(host: AppHostPresenter, wheel: WheelPageModel, entry: WheelEntryModel) {
    val removing = wheel.isPending(AppPageCommandKind.removeEntry, target = entry.id)
    AppSwipeToRemove(enabled = wheel.canReorder && !removing, onRemove = { host.removeWheelEntry(entry.id) }) { actions ->
        GroupedRow(actions.testTag("app.wheel.entry"), leading = { GroupedRowNumber(entry.number) }, trailing = { GroupedRowSpinner(removing) }) {
            GroupedRowText(entry.label, "app.wheel.entry")
        }
    }
}

@Composable
private fun AppWatchStatusRow(title: String, status: String, identifier: String) {
    GroupedRow(Modifier.testTag(identifier), leading = { GroupedRowIcon(activityGlyphIcon(ActivityGlyph.watch)) }) {
        GroupedRowText(title, identifier, status.ifEmpty { null }, titleLines = 2)
    }
}

@Composable
private fun AppWatchMediaRow(
    title: String, detail: String, identifier: String, modifier: Modifier = Modifier, stacked: Boolean = LocalDensity.current.fontScale >= 1.5f,
    buttons: (@Composable () -> Unit)?,
) {
    GroupedRow(modifier.testTag(identifier), trailing = if (stacked) null else buttons) {
        GroupedRowText(title, identifier, detail.ifEmpty { null }, titleLines = 2, valueLines = 1)
        if (stacked && buttons != null) Box(Modifier.padding(top = 8.dp)) { buttons() }
    }
}

@Composable
private fun AppWatchButtons(shown: Boolean, pending: Boolean, alignment: Alignment = Alignment.CenterEnd, content: @Composable () -> Unit) {
    Box(contentAlignment = alignment) {
        Box(if (shown) Modifier else Modifier.alpha(0f).clearAndSetSemantics {}) { content() }
        if (pending) GroupedRowSpinner(shown = true)
    }
}

@Composable
private fun AppWatchMoreButton(enabled: Boolean, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled) {
        Icon(ConclaveIcons.MoreVertFill0, contentDescription = conclaveString("ds_more_options"), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun AppWatchVideoRow(host: AppHostPresenter, watch: WatchPageModel, video: WatchVideoModel) {
    val action = watch.pickAction
    val pending = watch.isPending(AppPageCommandKind.playNow, target = video.id) || watch.isPending(AppPageCommandKind.enqueue, target = video.id) ||
        watch.isPending(AppPageCommandKind.request, target = video.id)
    AppWatchMediaRow(video.title.ifEmpty { video.id }, video.channel, "app.watch.video", buttons = if (action == WatchPickAction.none) null else ({
        Box(contentAlignment = Alignment.CenterEnd) {
            val widest = if (action == WatchPickAction.playNow) WatchPickAction.enqueue else action
            val shown = action == widest && !pending
            AppWatchButtons(shown, pending) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    AppWatchPickButton(widest, shown) { host.pickWatchVideo(video, action = widest) }
                    if (widest == WatchPickAction.enqueue) {
                        var menu by remember { mutableStateOf(false) }
                        Box {
                            AppWatchMoreButton(shown) { menu = true }
                            ConclaveDropdownMenu(expanded = menu && shown, onDismissRequest = { menu = false }, identifier = "app.watch.video.menu") {
                                ConclaveMenuItem(title = conclaveString("app_watch_play_now"), identifier = "app.watch.video.playNow", onClick = {
                                    menu = false
                                    host.pickWatchVideo(video, action = WatchPickAction.playNow)
                                })
                            }
                        }
                    }
                }
            }
            if (action != widest && !pending) AppWatchPickButton(action, enabled = true) { host.pickWatchVideo(video, action = action) }
        }
    }))
}

@Composable
private fun AppWatchPickButton(action: WatchPickAction, enabled: Boolean, onClick: () -> Unit) {
    TextButton(onClick = onClick, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp)) { Text(appWatchPick(action), maxLines = 1) }
}

@Composable
internal fun AppWatchQueueRow(host: AppHostPresenter, watch: WatchPageModel, item: WatchItemModel) {
    val pending = watch.isPending(AppPageCommandKind.playNow, target = item.id) || watch.isPending(AppPageCommandKind.move, target = item.id) ||
        watch.isPending(AppPageCommandKind.remove, target = item.id)
    val queue = watch.queue.toList()
    val index = queue.indexOfFirst { it.id == item.id }
    val canUp = watch.canControl && index > 0
    val canDown = watch.canControl && index >= 0 && index < queue.size - 1
    val upLabel = conclaveString("app_move_up")
    val downLabel = conclaveString("app_move_down")
    var menu by remember { mutableStateOf(false) }
    val moves = mutableListOf<CustomAccessibilityAction>()
    if (canUp) moves.add(CustomAccessibilityAction(upLabel) { host.moveQueuedVideo(item.id, direction = -1); true })
    if (canDown) moves.add(CustomAccessibilityAction(downLabel) { host.moveQueuedVideo(item.id, direction = 1); true })
    AppSwipeToRemove(enabled = watch.canControl && !pending, onRemove = { host.removeQueuedVideo(item.id) }, extraActions = moves) { actions ->
        AppWatchMediaRow(item.title.ifEmpty { item.videoId }, item.byName, "app.watch.queue.item", actions, buttons = if (!watch.canControl) null else ({
            AppWatchButtons(shown = !pending, pending = pending) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { host.playQueuedVideo(item.id) }, enabled = !pending,
                        modifier = Modifier.heightIn(min = 48.dp).testTag("app.watch.queue.playNow")) {
                        Text(conclaveString("app_watch_play_now"), maxLines = 1)
                    }
                    Box {
                        AppWatchMoreButton(enabled = !pending) { menu = true }
                        ConclaveDropdownMenu(expanded = menu && !pending, onDismissRequest = { menu = false }, identifier = "app.watch.queue.menu") {
                            ConclaveMenuItem(title = upLabel, identifier = "app.watch.queue.up", enabled = canUp, onClick = {
                                menu = false
                                host.moveQueuedVideo(item.id, direction = -1)
                            })
                            ConclaveMenuItem(title = downLabel, identifier = "app.watch.queue.down", enabled = canDown, onClick = {
                                menu = false
                                host.moveQueuedVideo(item.id, direction = 1)
                            })
                            ConclaveMenuDivider()
                            ConclaveMenuItem(title = conclaveString("app_remove"), identifier = "app.watch.queue.remove",
                                role = ConclaveMenuRole.Destructive, onClick = {
                                    menu = false
                                    host.removeQueuedVideo(item.id)
                                })
                        }
                    }
                }
            }
        }))
    }
}

@Composable
internal fun AppWatchRequestRow(host: AppHostPresenter, watch: WatchPageModel, request: WatchRequestModel) {
    val pending = watch.isPending(AppPageCommandKind.approve, target = request.id) || watch.isPending(AppPageCommandKind.decline, target = request.id)
    AppWatchMediaRow(request.title.ifEmpty { request.videoId }, request.byName, "app.watch.request", stacked = true, buttons = {
        AppWatchButtons(shown = !pending, pending = pending, alignment = Alignment.CenterStart) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { host.answerWatchRequest(request.id, approve = true) }, enabled = !pending,
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                    modifier = Modifier.heightIn(min = 48.dp).testTag("app.watch.request.approve")) {
                    Text(conclaveString("app_watch_add_to_queue"))
                }
                TextButton(onClick = { host.answerWatchRequest(request.id, approve = false) }, enabled = !pending,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                    modifier = Modifier.heightIn(min = 48.dp).testTag("app.watch.request.decline")) {
                    Text(conclaveString("app_watch_decline"))
                }
            }
        }
    })
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AppSwipeToRemove(
    enabled: Boolean, onRemove: () -> Unit, extraActions: List<CustomAccessibilityAction> = emptyList(), content: @Composable (Modifier) -> Unit,
) {
    if (!enabled) {
        content(Modifier)
        return
    }
    val scope = rememberCoroutineScope()
    val removeLabel = conclaveString("app_remove")
    val state = rememberSwipeToDismissBoxState(initialValue = SwipeToDismissBoxValue.Settled, positionalThreshold = { distance -> distance * 0.4f })
    SwipeToDismissBox(
        state = state,
        modifier = Modifier.clip(GroupedRowShape),
        backgroundContent = {
            if (state.dismissDirection == SwipeToDismissBoxValue.EndToStart) {
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.errorContainer).padding(end = 16.dp), contentAlignment = Alignment.CenterEnd) {
                    Icon(ConclaveIcons.DeleteFill0, contentDescription = null, tint = MaterialTheme.colorScheme.onErrorContainer)
                }
            }
        },
        enableDismissFromStartToEnd = false,
        enableDismissFromEndToStart = true,
        onDismiss = { value ->
            if (value == SwipeToDismissBoxValue.EndToStart) onRemove()
            scope.launch { state.reset() }
        },
    ) {
        content(Modifier.semantics { customActions = extraActions + CustomAccessibilityAction(removeLabel) { onRemove(); true } })
    }
}
