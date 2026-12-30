package conclave.module

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

@Composable
private fun rememberJumpState(listState: LazyListState, rowCount: Int): Pair<Boolean, Boolean> {
    val density = LocalDensity.current.density.toDouble()
    val atLatest by remember(listState, density) {
        derivedStateOf {
            val distance = TranscriptFollowPolicy.reversedListDistance(firstVisibleIndex = listState.firstVisibleItemIndex,
                firstVisibleOffset = listState.firstVisibleItemScrollOffset.toDouble() / density)
            TranscriptFollowPolicy.isAtLatest(distanceFromLatest = distance)
        }
    }
    val showsJump = TranscriptFollowPolicy.showsJumpToLatest(rowCount = rowCount,
        distanceFromLatest = if (atLatest) 0.0 else TranscriptFollowPolicy.farFromLatest)
    return Pair(atLatest, showsJump)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TranscriptFeedList(feed: TranscriptFeed, isListening: Boolean, reservation: PaddingValues) {
    val raw = feed.rowIds
    val reversed = remember(raw) { raw.toList().asReversed().toList() }
    if (reversed.isEmpty()) {
        TranscriptEmpty(conclaveString(if (isListening) "trn_listening_title" else "trn_no_words_title"), conclaveString("trn_listening_body"),
            "transcript.listening", reservation)
        return
    }
    val listState = rememberLazyListState()
    val (atLatest, showsJump) = rememberJumpState(listState, reversed.size)
    var wasAtLatest by remember { mutableStateOf(true) }
    var jumpRequests by remember { mutableStateOf(0) }
    LaunchedEffect(atLatest) { wasAtLatest = atLatest }
    TranscriptFollowEffect(feed, listState) { wasAtLatest }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            reverseLayout = true,
            verticalArrangement = Arrangement.Top,
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp + reservation.calculateTopPadding(),
                bottom = 16.dp + reservation.calculateBottomPadding()),
            modifier = Modifier.fillMaxSize().imeNestedScroll().testTag("transcript.list")
                .semantics { collectionInfo = CollectionInfo(reversed.size, 1) },
        ) {
            items(
                count = reversed.size,
                key = { reversed[it] },
                contentType = { if (reversed[it].startsWith(TranscriptFeed.markerPrefix)) "marker" else "group" },
            ) { index ->
                TranscriptRow(feed.row(reversed[index]))
            }
        }

        AnimatedVisibility(
            visible = showsJump,
            enter = fadeIn(tween(150)),
            exit = fadeOut(tween(150)),
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp + reservation.calculateBottomPadding()),
        ) {
            FilledTonalButton(
                onClick = { jumpRequests += 1 },
                contentPadding = PaddingValues(start = 12.dp, end = 16.dp),
                modifier = Modifier.heightIn(min = 48.dp).testTag("transcript.jumpPill"),
            ) {
                Icon(ConclaveIcons.ArrowDownwardFill0, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                ConclaveText(conclaveString("chat_jump_latest"), line = "transcript.jumpPill.label")
            }
        }
    }
    LaunchedEffect(jumpRequests) {
        if (jumpRequests > 0) listState.animateScrollToItem(0)
    }
}

@Composable
private fun TranscriptFollowEffect(feed: TranscriptFeed, listState: LazyListState, wasAtLatest: () -> Boolean) {
    val newestId = feed.newestId
    val newestRevision = feed.newestRevision
    LaunchedEffect(newestId, newestRevision) {
        if (newestId.isNotEmpty() && wasAtLatest()) listState.scrollToItem(0)
    }
}

@Composable
private fun TranscriptMarker(label: String, identifier: String) {
    val scheme = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(vertical = 12.dp).testTag(identifier),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider(Modifier.weight(1f), color = scheme.outlineVariant)
        ConclaveText(label, line = "$identifier.label", style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant)
        HorizontalDivider(Modifier.weight(1f), color = scheme.outlineVariant)
    }
}

private val TranscriptAvatarSize = 32.dp
private val TranscriptAvatarGap = 12.dp

@Composable
private fun TranscriptRow(row: TranscriptRowModel) {
    SideEffect { TranscriptDiagnostics.counters?.bump("transcript.row." + row.id + ".recompose") }
    val context = LocalContext.current
    val scheme = MaterialTheme.colorScheme
    val typography = MaterialTheme.typography
    if (row.isPauseMarker) {
        TranscriptMarker(conclaveString("trn_resumed_at", TranscriptExport.clock(context, row.startMillis)), "transcript.row.${row.id}")
        return
    }
    val name = when {
        row.isYou -> conclaveString("trn_you")
        row.speakerName.isBlank() -> conclaveString("trn_speaker")
        else -> row.speakerName
    }
    val time = TranscriptExport.clock(context, row.startMillis)
    val stillSpeaking = conclaveString("trn_still_speaking")
    val description = "$name, $time, ${row.text}"
    Row(
        Modifier.fillMaxWidth().padding(top = if (row.isContinuation) 8.dp else 18.dp).testTag("transcript.row.${row.id}").clearAndSetSemantics {
            contentDescription = description
            if (!row.isFinal) stateDescription = stillSpeaking
        },
        horizontalArrangement = Arrangement.spacedBy(TranscriptAvatarGap),
    ) {
        if (row.isContinuation) {
            Spacer(Modifier.width(TranscriptAvatarSize))
        } else {
            val identity = remember(row.speakerName, row.speakerUserId) {
                ConclaveAvatarIdentity.make(name = row.speakerName, id = row.speakerUserId)
            }
            ConclaveAvatar(identity, TranscriptAvatarSize, Modifier.padding(top = 2.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (!row.isContinuation) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ConclaveText(name, line = "transcript.row.${row.id}.name", style = typography.titleSmall, maxLines = 1,
                        overflow = TextOverflow.Ellipsis, modifier = Modifier.alignByBaseline().weight(1f, fill = false))
                    ConclaveText(time, line = "transcript.row.${row.id}.time", style = typography.labelSmall, color = scheme.onSurfaceVariant,
                        maxLines = 1, modifier = Modifier.alignByBaseline())
                }
            }
            ConclaveText(row.text, line = "transcript.row.${row.id}.text", style = groupedRowTitleStyle, color = scheme.onSurface)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TranscriptAskList(presenter: TranscriptPresenter, reservation: PaddingValues) {
    val thread = presenter.ask
    val raw = thread.rowIds
    val reversed = remember(raw) { raw.toList().asReversed().toList() }
    val context = LocalContext.current
    if (reversed.isEmpty()) {
        TranscriptEmpty(conclaveString("trn_ask_empty_title"), conclaveString("trn_ask_empty_body"), "transcript.ask.empty", reservation)
        return
    }
    val listState = rememberLazyListState()
    val (atLatest, _) = rememberJumpState(listState, reversed.size)
    var wasAtLatest by remember { mutableStateOf(true) }
    LaunchedEffect(atLatest) { wasAtLatest = atLatest }

    LaunchedEffect(reversed.firstOrNull()) { listState.scrollToItem(0) }
    TranscriptAskFollowEffect(thread, listState) { wasAtLatest }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val maxBubble = maxWidth * ConclaveBubbleGeometry.maxWidthFraction.toFloat()
        LazyColumn(
            state = listState,
            reverseLayout = true,
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp + reservation.calculateTopPadding(),
                bottom = 16.dp + reservation.calculateBottomPadding()),
            verticalArrangement = Arrangement.spacedBy(20.dp, Alignment.Top),
            modifier = Modifier.fillMaxSize().imeNestedScroll().testTag("transcript.ask.list"),
        ) {
            items(count = reversed.size, key = { reversed[it] }) { index ->
                val id = reversed[index]
                TranscriptAskRow(thread.row(id), presenter.snapshot.phase, maxBubble.value, onRetry = { presenter.retryAsk(rowId = id) },
                    onLink = { url -> ChatLinkLauncher.openInCustomTab(context, url) })
            }
        }
    }
}

@Composable
private fun TranscriptEmpty(title: String, body: String, identifier: String, reservation: PaddingValues, isWorking: Boolean = false) {
    val scheme = MaterialTheme.colorScheme
    val typography = MaterialTheme.typography
    Box(Modifier.fillMaxSize().padding(reservation).testTag(identifier), contentAlignment = Alignment.Center) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 32.dp, vertical = 16.dp).semantics(mergeDescendants = true) {},
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            ConclaveText(title, line = "$identifier.title", style = typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() }.then(if (isWorking) workingPulse() else Modifier))
            ConclaveText(body, line = "$identifier.body", style = typography.bodyMedium, color = scheme.onSurfaceVariant,
                textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun workingPulse(): Modifier {
    if (rememberReduceMotion()) return Modifier
    val pulse = rememberInfiniteTransition(label = "working")
    val alpha = pulse.animateFloat(1f, 0.45f, infiniteRepeatable(tween(1000), RepeatMode.Reverse), label = "working")
    return Modifier.graphicsLayer { this.alpha = alpha.value }
}

private fun Modifier.toScreenEdges(margin: Dp): Modifier = layout { measurable, constraints ->
    val side = margin.roundToPx()
    val wide = constraints.maxWidth + side * 2
    val row = measurable.measure(constraints.copy(minWidth = wide, maxWidth = wide))
    layout(constraints.maxWidth, row.height) { row.place(-side, 0) }
}

@Composable
private fun TranscriptAskSuggestions(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, page: TranscriptPageState) {
    val scheme = MaterialTheme.colorScheme
    Row(Modifier.toScreenEdges(16.dp).horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp).testTag("transcript.ask.suggestions"),
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (name in listOf("trn_ask_suggest_summary", "trn_ask_suggest_decisions", "trn_ask_suggest_actions")) {
            val suggestion = conclaveString(name)
            Surface(
                onClick = {
                    val draft = page.askDraft
                    if (presenter.askQuestion(suggestion)) page.updateAsk(draft)
                },
                enabled = AskRowPolicy.canSend(suggestion, canAsk = snapshot.canAsk, phase = snapshot.phase, link = snapshot.link),
                shape = CircleShape,
                color = scheme.surfaceContainer,
                contentColor = scheme.onSurface,
                border = BorderStroke(1.dp, scheme.outlineVariant),
                modifier = Modifier.testTag("transcript.ask.$name"),
            ) {
                ConclaveText(suggestion, line = "transcript.ask.$name", style = MaterialTheme.typography.labelLarge, maxLines = 1,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 11.dp))
            }
        }
    }
}

@Composable
private fun TranscriptAskFollowEffect(thread: AskThread, listState: LazyListState, wasAtLatest: () -> Boolean) {
    val growth = thread.tailGrowth
    LaunchedEffect(growth) {
        if (growth > 0 && wasAtLatest()) listState.scrollToItem(0)
    }
}

@Composable
private fun TranscriptAskRow(row: AskRow, phase: LiveNotesPhase, maxBubbleDp: Float, onRetry: () -> Unit, onLink: (String) -> Unit) {
    val context = LocalContext.current
    val scheme = MaterialTheme.colorScheme
    val typography = MaterialTheme.typography
    val youAsked = conclaveString("trn_you_asked")
    val answered = conclaveString("trn_conclave_answered")
    val copyAnswer = conclaveString("trn_copy_answer")
    var menuOpen by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().testTag("transcript.ask.${row.id}"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            val questionDescription = "$youAsked, ${row.question}"
            ConclaveChatBubble(tone = ConclaveBubbleTone.own, isOwn = true, identifier = "transcript.ask.${row.id}.question",
                modifier = Modifier.widthIn(max = maxBubbleDp.dp).clearAndSetSemantics { contentDescription = questionDescription }) {
                ConclaveText(row.question, line = "transcript.ask.${row.id}.question.text", style = typography.bodyLarge)
            }
        }
        Box(Modifier.fillMaxWidth().testTag("transcript.ask.${row.id}.answer")) {
            when (row.state) {
                AskRowState.thinking -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    ConclaveText(conclaveString("trn_thinking"), line = "transcript.ask.${row.id}.thinking", style = typography.bodyMedium,
                        color = scheme.onSurfaceVariant)
                }
                AskRowState.streaming, AskRowState.done -> {
                    val longPress = if (row.state == AskRowState.done) {
                        Modifier.combinedClickable(onClick = {}, onLongClick = { menuOpen = true }, onLongClickLabel = copyAnswer)
                    } else Modifier
                    Column(Modifier.fillMaxWidth().then(longPress).semantics { contentDescription = answered }) {
                        AssistantMarkdown(blocks = row.blocks.toList(), onLink = onLink, identifier = "transcript.ask.${row.id}.markdown")
                    }
                }
                AskRowState.error, AskRowState.notSent, AskRowState.timedOut -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (row.answerText.isNotEmpty()) {
                        AssistantMarkdown(blocks = row.blocks.toList(), onLink = onLink, identifier = "transcript.ask.${row.id}.markdown")
                    }
                    val name = TranscriptCopy.askState(row.state)
                    val text = if (row.state == AskRowState.error && row.errorText.isNotEmpty()) row.errorText
                        else if (name != null) conclaveString(name) else ""
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(ConclaveIcons.ErrorFill1, contentDescription = null, tint = scheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
                        ConclaveText(text, line = "transcript.ask.${row.id}.failure", style = typography.bodyMedium,
                            color = scheme.onSurfaceVariant, maxLines = 4)
                    }
                    if (AskRowPolicy.offersRetry(row.state, phase = phase)) {
                        TextButton(onClick = onRetry, modifier = Modifier.padding(start = 14.dp).heightIn(min = 48.dp).testTag("transcript.ask.${row.id}.retry")) {
                            ConclaveText(conclaveString("ds_try_again"), line = "transcript.ask.${row.id}.retry")
                        }
                    }
                }
            }
            ConclaveDropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }, identifier = "transcript.ask.menu") {
                ConclaveMenuItem(
                    title = copyAnswer,
                    identifier = "transcript.ask.copyAnswer",
                    onClick = {
                        menuOpen = false
                        TranscriptExport.copy(context, copyAnswer, row.answerText)
                    },
                )
            }
        }
    }
}

@Composable
internal fun TranscriptAskComposer(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, page: TranscriptPageState) {
    val canSend = AskRowPolicy.canSend(page.askDraft, canAsk = snapshot.canAsk, phase = snapshot.phase, link = snapshot.link)
    fun ask() {
        if (presenter.askQuestion(page.askDraft)) page.updateAsk("")
    }
    LaunchedEffect(presenter.askReturns) { page.updateAsk(presenter.drafts.ask) }
    ConclaveComposerStack(
        identifier = "transcript.ask.composer",
        contentPadding = PaddingValues(0.dp),
        accessories = {
            if (presenter.ask.isEmpty) TranscriptAskSuggestions(presenter, snapshot, page)
        },
    ) {
        ConclaveComposerField(
            placeholder = conclaveString("trn_ask_placeholder"),
            value = page.askDraft,
            onValueChange = { page.updateAsk(it) },
            sendEnabled = canSend,
            onSend = { ask() },
            identifier = "transcript.ask.field",
            sendLabel = conclaveString("trn_ask_send"),
        )
    }
}

@Composable
private fun minutesStatusText(kind: MinutesStatusKind, updatedAtMillis: Double): String {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(kind) {
        while (kind == MinutesStatusKind.updated) {
            now = System.currentTimeMillis()
            delay(MinutesAgePolicy.tickMillis.toLong())
        }
    }
    val name = TranscriptCopy.minutesStatus(kind)
    if (name != null) return conclaveString(name)
    val age = MinutesAgePolicy.age(updatedAtMillis = updatedAtMillis, nowMillis = now.toDouble())
    val ageName = TranscriptCopy.minutesAge(age.kind)
    return if (age.kind == MinutesAgeKind.justNow) conclaveString(ageName) else conclaveString(ageName, age.count)
}

@Composable
internal fun TranscriptMinutesList(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, reservation: PaddingValues) {
    val minutes = presenter.minutes
    val empty = MinutesPolicy.emptyKind(phase = snapshot.phase, hasContent = minutes.hasContent)
    val emptyTitle = TranscriptCopy.emptyTitle(empty)
    if (emptyTitle != null) {
        TranscriptEmpty(conclaveString(emptyTitle), conclaveString("trn_minutes_empty_body"), "transcript.minutes.empty", reservation,
            isWorking = empty == MinutesEmptyKind.writing)
        return
    }
    val sections = minutes.sections.toList()
    val statusKind = MinutesPolicy.statusKind(updating = snapshot.minutesUpdating, updatedAtMillis = snapshot.minutesUpdatedAtMillis)
    var closed by rememberSaveable { mutableStateOf(listOf<String>()) }
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("transcript.minutes"),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp + reservation.calculateTopPadding(),
            bottom = 16.dp + reservation.calculateBottomPadding()),
    ) {
        item(key = "status", contentType = "status") { TranscriptMinutesStatus(presenter, snapshot, statusKind) }
        if (minutes.summary.isNotEmpty()) {
            item(key = "summary", contentType = "summary") { TranscriptMinutesSummary(minutes.summary) }
        }
        for (section in sections) {
            val entries = section.entries.toList()
            val open = !closed.contains(section.id)
            item(key = "header.${section.id}", contentType = "header") {
                TranscriptMinutesHeader(section.section, entries.size, open) {
                    closed = if (open) closed + section.id else closed - section.id
                }
            }
            if (open) {
                items(count = entries.size, key = { entries[it].id }, contentType = { "entry" }) { TranscriptMinutesEntry(entries[it]) }
            }
        }
        if (snapshot.offersRecapToChat || snapshot.recap != RecapPhase.idle) {
            item(key = "recap", contentType = "recap") { TranscriptRecap(presenter, snapshot) }
        }
    }
}

@Composable
private fun TranscriptMinutesStatus(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot, kind: MinutesStatusKind) {
    val scheme = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        ConclaveText(minutesStatusText(kind, snapshot.minutesUpdatedAtMillis), line = "transcript.minutes.status",
            style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant,
            modifier = Modifier.weight(1f).testTag("transcript.minutes.status"))
        if (kind == MinutesStatusKind.updating) {
            Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { GroupedRowSpinner(shown = true) }
        } else if (snapshot.canRefreshMinutes) {
            IconButton(onClick = { presenter.refreshMinutes() }, modifier = Modifier.offset(x = 12.dp).testTag("transcript.minutes.refresh")) {
                Icon(ConclaveIcons.RefreshFill0, contentDescription = conclaveString("trn_refresh_minutes"), tint = scheme.onSurfaceVariant,
                    modifier = Modifier.size(20.dp))
            }
        }
    }
}

@Composable
private fun TranscriptMinutesSummary(text: String) {
    val scheme = MaterialTheme.colorScheme
    val typography = MaterialTheme.typography
    Surface(
        shape = RoundedCornerShape(DesignTokens.radiusCard.dp),
        color = scheme.surfaceContainer,
        contentColor = scheme.onSurface,
        border = BorderStroke(1.dp, scheme.outlineVariant),
        modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("transcript.minutes.summary"),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ConclaveText(conclaveString(TranscriptCopy.section(MinutesSection.summary)), line = "transcript.minutes.header.summary",
                style = typography.titleSmall.copy(fontWeight = FontWeight.SemiBold), modifier = Modifier.semantics { heading() })
            ConclaveText(text, line = "transcript.minutes.summary", style = typography.bodyLarge)
        }
    }
}

@Composable
private fun TranscriptMinutesHeader(section: MinutesSection, count: Int, open: Boolean, onToggle: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val identifier = "transcript.minutes.header.${section.rawValue}"
    val state = conclaveString(if (open) "trn_section_open" else "trn_section_closed")
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(DesignTokens.radiusSmall.dp)).clickable(role = Role.Button, onClick = onToggle)
            .heightIn(min = 48.dp).testTag(identifier).semantics { heading(); stateDescription = state },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ConclaveText(conclaveString(TranscriptCopy.section(section)), line = identifier,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold), modifier = Modifier.weight(1f))
        ConclaveText(count.toString(), line = "$identifier.count", style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
        Icon(ConclaveIcons.ExpandMoreFill0, contentDescription = null, tint = scheme.onSurfaceVariant,
            modifier = Modifier.size(20.dp).rotate(if (open) 180f else 0f))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TranscriptMinutesEntry(entry: MinutesEntryModel) {
    val line = MaterialTheme.colorScheme.outlineVariant
    val identifier = "transcript.minutes.entry.${entry.id}"
    Column(
        Modifier.fillMaxWidth().drawBehind {
            val width = 2.dp.toPx()
            val x = if (layoutDirection == LayoutDirection.Rtl) size.width - width else 0f
            drawRect(line, topLeft = Offset(x, 0f), size = Size(width, size.height))
        }.padding(start = 16.dp, top = 6.dp, bottom = 6.dp).semantics(mergeDescendants = true) {}.testTag(identifier),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ConclaveText(entry.text, line = "$identifier.text", style = MaterialTheme.typography.bodyLarge)
        if (entry.owner.isNotEmpty() || entry.due.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (entry.owner.isNotEmpty()) TranscriptMinutesTag(entry.owner, conclaveString("trn_owner", entry.owner), "$identifier.owner")
                if (entry.due.isNotEmpty()) TranscriptMinutesTag(entry.due, conclaveString("trn_due", entry.due), "$identifier.due")
            }
        }
    }
}

@Composable
private fun TranscriptMinutesTag(text: String, spoken: String, identifier: String) {
    val scheme = MaterialTheme.colorScheme
    Surface(shape = RoundedCornerShape(DesignTokens.radiusSmall.dp), color = scheme.surfaceContainer, contentColor = scheme.onSurface,
        border = BorderStroke(1.dp, scheme.outlineVariant), modifier = Modifier.clearAndSetSemantics { contentDescription = spoken }) {
        ConclaveText(text, line = identifier, style = MaterialTheme.typography.labelLarge,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp))
    }
}

@Composable
private fun TranscriptRecap(presenter: TranscriptPresenter, snapshot: TranscriptSnapshot) {
    val scheme = MaterialTheme.colorScheme
    val recap = snapshot.recap
    val note = TranscriptCopy.recapValue(recap) ?: "trn_post_recap_detail"
    Column(Modifier.fillMaxWidth().padding(top = 20.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ConclaveBrandButton(conclaveString("trn_post_recap"), isMain = false, identifier = "transcript.minutes.recap",
            onClick = { presenter.postRecapToChat() }, enabled = snapshot.offersRecapToChat && recap != RecapPhase.posting,
            pending = recap == RecapPhase.posting)
        ConclaveText(conclaveString(note), line = "transcript.minutes.recap.note", style = MaterialTheme.typography.bodySmall,
            color = if (recap == RecapPhase.failed) scheme.error else scheme.onSurfaceVariant, textAlign = TextAlign.Center)
    }
}
