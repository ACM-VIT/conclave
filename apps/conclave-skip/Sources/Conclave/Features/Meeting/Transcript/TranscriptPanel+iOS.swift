#if os(iOS) && !SKIP
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct TranscriptPanel: View {
    let transcript: TranscriptPresenter
    let panels: PanelCoordinator
    let presentation: NativePanelPresentation
    let resolved: PanelPresentation
    let onPromoteToLarge: () -> Void
    @Environment(\.conclaveSystemColorScheme) private var systemScheme

    var body: some View {
        PanelShell(title: TranscriptCopy.title, presentation: resolved, hostStyle: resolved.style, systemScheme: systemScheme,
                   onClose: { panels.dismiss(cancelPending: true) }, onPromoteToLarge: onPromoteToLarge) {
            TranscriptPanelContent(transcript: transcript)
        }
        .task(id: presentation.id) {
            transcript.panelDidOpen(destination: presentation.request.destination)
        }
        .onDisappear { transcript.panelDidClose() }
        .onChange(of: panels.destinationRequest) { _, _ in

            guard let request = panels.latestDestination(for: presentation.request.presentationID) else { return }
            transcript.panelDidOpen(destination: request.destination)
        }
        .accessibilityIdentifier("transcript.panel")
    }
}

private struct TranscriptPanelContent: View {
    let transcript: TranscriptPresenter
    @State private var copyCount = 0
    @State private var showsCopied = false
    @State private var copyTask: Task<Void, Never>?

    var body: some View {
        let snapshot = transcript.snapshot
        TranscriptPanelBody(transcript: transcript, snapshot: snapshot)
            .toolbar {
                if #available(iOS 26.0, *) {
                    titleNote(snapshot).sharedBackgroundVisibility(.hidden)
                } else {
                    titleNote(snapshot)
                }
                if TranscriptViewPolicy.menuEnabled(hasContent: snapshot.hasContent, canStop: snapshot.canStop,
                                                    offersRecap: snapshot.offersRecapToChat) {
                    ToolbarItem(placement: .topBarTrailing) {
                        TranscriptPanelMenu(transcript: transcript, snapshot: snapshot, showsCopied: showsCopied, onCopy: copy)
                    }
                }
            }
            .conclaveGestureFeedback(.linkCopied, trigger: copyCount)
            .task(id: copyCount) {

                guard copyCount > 0 else { return }
                showsCopied = true
                try? await Task.sleep(nanoseconds: 1_800_000_000)
                if Task.isCancelled { return }
                showsCopied = false
            }
            .confirmationDialog(TranscriptCopy.stopTitle,
                                isPresented: Binding(get: { transcript.snapshot.stop == StopPhase.confirming },
                                                     set: { shown in

                                                         if shown { return }
                                                         Task { @MainActor in transcript.cancelStop() }
                                                     }),
                                titleVisibility: .visible) {
                Button(TranscriptCopy.stopConfirm, role: .destructive) { transcript.confirmStop() }
                    .accessibilityIdentifier("transcript.stopDialog.confirm")
                Button(TranscriptCopy.cancel, role: .cancel) { transcript.cancelStop() }
                    .accessibilityIdentifier("transcript.stopDialog.cancel")
            } message: {
                Text(TranscriptCopy.stopMessage)
            }
            .modifier(TranscriptPanelAnnouncer(transcript: transcript))
            .modifier(AIKeySheetHost(roomAI: transcript.roomAI, host: .transcript))
            .modifier(AIConsentSheetHost(consent: transcript.aiConsent, host: .transcript))
            .onDisappear { copyTask?.cancel() }
    }

    private func titleNote(_ snapshot: TranscriptSnapshot) -> ToolbarItem<(), TranscriptPanelTitleNote> {
        ToolbarItem(placement: .topBarLeading) {
            TranscriptPanelTitleNote(status: snapshot.body == TranscriptBody.content
                ? TranscriptViewPolicy.titleStatus(snapshot.status) : TranscriptStatusKind.none)
        }
    }

    private func copy() {
        copyTask?.cancel()
        let callSession = transcript.inputs.callSession
        let snapshot = transcript.exportSnapshot(labels: TranscriptCopy.exportLabels(roomId: transcript.inputs.roomId))
        copyTask = Task { @MainActor in
            let file = await Task.detached(priority: .userInitiated) {
                snapshot.file(timeLabel: { TranscriptCopy.clock($0) })
            }.value
            guard !Task.isCancelled, transcript.inputs.callSession == callSession else { return }
            UIPasteboard.general.string = file.content
            transcript.noteCopied()
            copyCount += 1
        }
    }

}

private struct TranscriptPanelTitleNote: View {
    let status: TranscriptStatusKind

    var body: some View {
        if status != TranscriptStatusKind.none {
            Text(TranscriptCopy.status(status))
                .font(.subheadline)
                .foregroundStyle(HostingTheme.secondaryText)
                .dynamicTypeSize(...DynamicTypeSize.large)
                .fixedSize()
                .accessibilityShowsLargeContentViewer()
                .padding(.leading, CGFloat(DesignTokens.space8))
                .accessibilityIdentifier("transcript.status")
        }
    }
}

enum TranscriptPanelPlatform {
    static var usesScrollGeometry: Bool {
        if #available(iOS 18.0, *) { return true }
        return false
    }
}

private struct TranscriptPanelBody: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot

    var body: some View {
        switch snapshot.body {
        case .loading:
            ConclaveLoadingStatus(label: TranscriptCopy.loading, identifier: "transcript.loading")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .unavailable:
            ConclaveErrorStatus(title: TranscriptCopy.unavailableTitle, message: TranscriptCopy.unavailableBody,
                                systemImage: ConclaveSymbols.exclamationmarkTriangleFill, retryTitle: TranscriptCopy.tryAgain,
                                identifier: "transcript.unavailable") {
                transcript.retryConnection()
            }
        case .relayUnavailable:
            ConclaveEmptyStatus(title: TranscriptCopy.relayUnavailableTitle, message: TranscriptCopy.relayUnavailableBody,
                                systemImage: ConclaveSymbols.captionsBubble, identifier: "transcript.relayUnavailable")
        case .startCard:
            TranscriptPanelStartCard(transcript: transcript, snapshot: snapshot)
        case .content:
            TranscriptPanelSession(transcript: transcript, snapshot: snapshot)
        }
    }
}

private struct TranscriptPanelMenu: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot
    let showsCopied: Bool
    let onCopy: () -> Void

    var body: some View {
        Menu {
            if snapshot.canPause {
                let paused = snapshot.phase == LiveNotesPhase.paused
                Button {
                    if paused { transcript.resume() } else { transcript.pause() }
                } label: {
                    Label(paused ? TranscriptCopy.resumeNotes : TranscriptCopy.pauseNotes,
                          systemImage: paused ? ConclaveSymbols.playFill : ConclaveSymbols.pauseFill)
                }
                .disabled(snapshot.controlsDisabled)
                .accessibilityIdentifier("transcript.menu.pause")
            }
            if snapshot.hasContent {
                ShareLink(item: TranscriptPanelExportItem(presenter: transcript),
                          preview: SharePreview(TranscriptCopy.shareTitle)) {
                    Label(TranscriptCopy.export, systemImage: ConclaveSymbols.squareAndArrowUp)
                }
                .accessibilityIdentifier("transcript.menu.export")
                Button(action: onCopy) {
                    Label(TranscriptCopy.copy, systemImage: ConclaveSymbols.docOnDoc)
                }
                .accessibilityIdentifier("transcript.menu.copy")
            }
            if snapshot.offersRecapToChat {
                Button { transcript.postRecapToChat() } label: {
                    Label(TranscriptCopy.postRecap, systemImage: ConclaveSymbols.docText)
                }
                    .disabled(snapshot.recap == RecapPhase.posting)
                    .accessibilityIdentifier("transcript.menu.recap")
            }
            if snapshot.canStop {
                Section {
                    Button(role: .destructive) { transcript.requestStop() } label: {
                        Label(TranscriptCopy.stopMenu, systemImage: ConclaveSymbols.stopFill)
                    }
                        .disabled(snapshot.controlsDisabled)
                        .accessibilityIdentifier("transcript.menu.stop")
                }
            }
            #if DEBUG
            if TranscriptDiagnostics.driver != nil {
                TranscriptPanelFixtureMenu()
            }
            #endif
        } label: {
            Image(systemName: showsCopied ? ConclaveSymbols.checkmark : ConclaveSymbols.ellipsis)
                .accessibilityLabel(TranscriptCopy.moreActions)
        }
        .disabled(!TranscriptViewPolicy.menuEnabled(hasContent: snapshot.hasContent, canStop: snapshot.canStop,
                                                    offersRecap: snapshot.offersRecapToChat))
        .accessibilityIdentifier("transcript.menu")
    }
}

struct TranscriptPanelExportItem: Transferable {
    let presenter: TranscriptPresenter
    let expectedCallSession: Int
    let fileName: String

    @MainActor
    init(presenter: TranscriptPresenter) {
        self.presenter = presenter
        expectedCallSession = presenter.inputs.callSession
        fileName = TranscriptExportPolicy.fileName(roomId: presenter.inputs.roomId)
    }

    static let contentType: UTType = UTType(filenameExtension: "md", conformingTo: .plainText) ?? .plainText

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: TranscriptPanelExportItem.contentType) { item in
            let input = try await MainActor.run {
                guard item.presenter.inputs.callSession == item.expectedCallSession else { throw CancellationError() }
                return (item.presenter.exportSnapshot(labels: TranscriptCopy.exportLabels(roomId: item.presenter.inputs.roomId)),
                 item.presenter.inputs.callSession)
            }
            let prepared = try await Task.detached(priority: .userInitiated) {
                try Task.checkCancellation()
                return input.0.data(timeLabel: { TranscriptCopy.clock($0) })
            }.value
            try Task.checkCancellation()
            return try await MainActor.run {
                try Task.checkCancellation()
                guard item.presenter.inputs.callSession == input.1 else { throw CancellationError() }
                item.presenter.recordExport(byteCount: prepared.count, callSession: input.1)
                return prepared
            }
        }
        .suggestedFileName { $0.fileName }
    }
}

private struct TranscriptPanelStartCard: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot

    var body: some View {
        if TranscriptViewPolicy.showsStartBar(body: snapshot.body, offersStart: snapshot.offersStart) {
            card.conclaveFloatingActionBar {
                TranscriptPanelStartBar(transcript: transcript, kind: snapshot.startKind, identifier: "transcript.start")
            }
        } else if TranscriptViewPolicy.waitsForHost(body: snapshot.body, isViewOnly: snapshot.isViewOnly) {
            card.conclaveFloatingActionBar { TranscriptPanelWaitingBar() }
        } else {
            card
        }
    }

    private var card: some View {
        List {
            if snapshot.issue != TranscriptIssue.none {
                Section {
                    TranscriptPanelIssueBanner(transcript: transcript, snapshot: snapshot, insets: 0)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }
            Section {
                ForEach(TranscriptViewPolicy.aboutTabs(isViewOnly: snapshot.isViewOnly, canAsk: snapshot.canAsk), id: \.self) { tab in
                    TranscriptPanelAboutRow(title: TranscriptCopy.tab(tab), detail: TranscriptCopy.about(tab), symbol: symbol(tab))
                        .accessibilityIdentifier("transcript.about." + tab.rawValue)
                }
            }
            .listRowBackground(HostingTheme.token(DesignTokens.iosInCallSurfaceRaised))
        }
        .listStyle(.insetGrouped)
        .accessibilityIdentifier("transcript.startCard")
    }

    private func symbol(_ tab: TranscriptTab) -> String {
        switch tab {
        case .transcript: return ConclaveSymbols.captionsBubble
        case .ask: return ConclaveSymbols.questionmarkBubble
        case .minutes: return ConclaveSymbols.docText
        }
    }
}

private struct TranscriptPanelAboutRow: View {
    let title: String
    let detail: String
    let symbol: String

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(HostingTheme.secondaryText)
            }
            .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: symbol)
                .foregroundStyle(Color.primary)
        }
        .padding(.vertical, CGFloat(DesignTokens.space4))
        .accessibilityElement(children: .combine)
    }
}

private struct TranscriptPanelStartBar: View {
    let transcript: TranscriptPresenter
    let kind: TranscriptStartKind
    let identifier: String

    var body: some View {
        ConclaveButton(TranscriptCopy.startButton(kind), fillsWidth: true, identifier: identifier) { transcript.start() }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, CGFloat(DesignTokens.space16))
            .padding(.vertical, CGFloat(DesignTokens.space8))
    }
}

private struct TranscriptPanelWaitingBar: View {
    var body: some View {
        Text(TranscriptCopy.waitingForHost)
            .foregroundStyle(HostingTheme.secondaryText)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 50)
            .padding(.horizontal, CGFloat(DesignTokens.space16))
            .padding(.vertical, CGFloat(DesignTokens.space8))
            .accessibilityIdentifier("transcript.viewOnly")
    }
}

private struct TranscriptPanelSession: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot

    var body: some View {
        TranscriptPanelTabContent(transcript: transcript, snapshot: snapshot)
            .conclaveTopBar {
                TranscriptPanelTopBar(transcript: transcript, snapshot: snapshot)
            }
            .conclaveFloatingActionBar(isVisible: snapshot.status == TranscriptStatusKind.ended && snapshot.offersStart) {
                TranscriptPanelStartBar(transcript: transcript, kind: TranscriptStartKind.start, identifier: "transcript.status.start")
            }
    }
}

private struct TranscriptPanelTabContent: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot

    var body: some View {
        switch transcript.tab {
        case .transcript:
            TranscriptPanelFeedList(feed: transcript.feed, isListening: snapshot.status == TranscriptStatusKind.live)
        case .ask:
            TranscriptPanelAskView(transcript: transcript, snapshot: snapshot)
        case .minutes:
            TranscriptPanelMinutesList(transcript: transcript, snapshot: snapshot)
        }
    }
}

private struct TranscriptPanelTopBar: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !snapshot.tabs.isEmpty {
                ConclaveViewSwitch(TranscriptCopy.viewSwitchLabel, options: options,
                                   selection: Binding(get: { transcript.tab.rawValue },
                                                      set: { raw in transcript.select(TranscriptTab(rawValue: raw) ?? TranscriptTab.transcript) }),
                                   identifier: "transcript.tabs")
            }
            TranscriptPanelIssueBanner(transcript: transcript, snapshot: snapshot)
            Divider()
        }
        .background(Color(uiColor: .systemBackground))
    }

    private var options: [ConclaveSegmentModel] {
        var result: [ConclaveSegmentModel] = []
        for tab in snapshot.tabs {
            result.append(ConclaveSegmentModel(id: tab.rawValue, title: TranscriptCopy.tab(tab), isEnabled: true))
        }
        return result
    }
}

private struct TranscriptPanelIssueBanner: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot
    var insets = CGFloat(DesignTokens.space16)

    var body: some View {
        VStack(spacing: CGFloat(DesignTokens.space8)) {
            if snapshot.stop == StopPhase.failed {
                ConclaveBanner(kind: .error, text: TranscriptCopy.stopFailed, surface: .app,
                               actions: [ConclaveBannerAction(title: TranscriptCopy.tryAgain, identifier: "transcript.stopFailed.retry",
                                                              action: { transcript.confirmStop() })],
                               identifier: "transcript.stopFailed")
            } else if snapshot.issue != TranscriptIssue.none {
                let text = TranscriptCopy.issue(snapshot.issue, serverText: snapshot.issueServerText)
                if !text.isEmpty {
                    ConclaveBanner(kind: snapshot.issue == TranscriptIssue.controlsReconnecting ? .reconnecting : .warning, text: text,
                                   surface: .app, actions: actions, lineLimit: 4, identifier: "transcript.issue")
                }
            }
        }
        .padding(.horizontal, insets)
        .padding(.bottom, snapshot.issue != TranscriptIssue.none || snapshot.stop == StopPhase.failed ? CGFloat(DesignTokens.space8) : 0)
    }

    private var actions: [ConclaveBannerAction] {
        if snapshot.issue != TranscriptIssue.relayFailed { return [] }
        return [ConclaveBannerAction(title: TranscriptCopy.tryAgain, identifier: "transcript.issue.retry",
                                     action: { transcript.retryConnection() })]
    }
}

private final class TranscriptPanelBottomSentinel {
    var isVisible = true
}

private struct TranscriptPanelFollowKey: Equatable {
    let id: String
    let revision: Int
}

private struct TranscriptPanelFeedList: View {
    let feed: TranscriptFeed
    let isListening: Bool
    @State private var isAtLatest = true
    @State private var sentinel = TranscriptPanelBottomSentinel()

    var body: some View {
        let ids = feed.rowIds
        if ids.isEmpty {
            TranscriptPanelEmpty(title: isListening ? TranscriptCopy.listeningTitle : TranscriptCopy.noWordsTitle,
                                 message: TranscriptCopy.listeningBody, identifier: "transcript.listening")
        } else {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(ids, id: \.self) { id in
                            TranscriptPanelRowView(row: feed.row(id))
                                .id(id)
                        }
                        if !TranscriptPanelPlatform.usesScrollGeometry {
                            Color.clear
                                .frame(height: 1)
                                .accessibilityHidden(true)
                                .onAppear { setBottomVisible(true) }
                                .onDisappear { setBottomVisible(false) }
                        }
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, CGFloat(DesignTokens.space16))
                    .padding(.top, CGFloat(DesignTokens.space4))
                    .padding(.bottom, CGFloat(DesignTokens.space16))
                }
                .modifier(TranscriptPanelLatestAnchor())
                .modifier(TranscriptPanelLatestProximity(isAtLatest: $isAtLatest))
                .background {
                    TranscriptPanelFollowLeaf(feed: feed, proxy: proxy, isPinned: { pinned })
                }
                .overlay(alignment: .bottom) {
                    let showsJump = TranscriptFollowPolicy.showsJumpToLatest(
                        rowCount: ids.count, distanceFromLatest: isAtLatest ? 0 : TranscriptFollowPolicy.farFromLatest)
                    TranscriptPanelJumpPill {
                        jump(proxy, to: feed.newestId)
                    }
                    .padding(.bottom, CGFloat(DesignTokens.space12))
                    .opacity(showsJump ? 1 : 0)
                    .allowsHitTesting(showsJump)
                    .accessibilityHidden(!showsJump)
                    .animation(.easeOut(duration: 0.15), value: showsJump)
                }
            }
            .accessibilityIdentifier("transcript.list")
        }
    }

    private var pinned: Bool {
        TranscriptPanelPlatform.usesScrollGeometry ? isAtLatest : sentinel.isVisible
    }

    private func setBottomVisible(_ visible: Bool) {
        sentinel.isVisible = visible
        if isAtLatest != visible { isAtLatest = visible }
    }

    private func jump(_ proxy: ScrollViewProxy, to id: String) {
        guard !id.isEmpty else { return }
        withAnimation(.easeOut(duration: 0.25)) {
            proxy.scrollTo(id, anchor: .bottom)
        }
        isAtLatest = true
    }
}

private struct TranscriptPanelFollowLeaf: View {
    let feed: TranscriptFeed
    let proxy: ScrollViewProxy
    let isPinned: () -> Bool

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onChange(of: TranscriptPanelFollowKey(id: feed.newestId, revision: feed.newestRevision)) { _, key in
                guard isPinned(), !key.id.isEmpty else { return }
                proxy.scrollTo(key.id, anchor: .bottom)
            }
    }
}

private struct TranscriptPanelLatestAnchor: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content
                .defaultScrollAnchor(.bottom, for: .initialOffset)
                .defaultScrollAnchor(.bottom, for: .sizeChanges)
                .defaultScrollAnchor(.top, for: .alignment)
        } else {
            content.defaultScrollAnchor(.bottom)
        }
    }
}

private struct TranscriptPanelLatestProximity: ViewModifier {
    @Binding var isAtLatest: Bool

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollGeometryChange(for: Bool.self) { geometry in
                let distance = TranscriptFollowPolicy.distanceFromLatest(
                    offset: Double(geometry.contentOffset.y), viewport: Double(geometry.visibleRect.height),
                    content: Double(geometry.contentSize.height), leadingInset: Double(geometry.contentInsets.top),
                    trailingInset: Double(geometry.contentInsets.bottom))
                return TranscriptFollowPolicy.isAtLatest(distanceFromLatest: distance)
            } action: { _, atLatest in
                if isAtLatest != atLatest { isAtLatest = atLatest }
            }
        } else {
            content
        }
    }
}

private struct TranscriptPanelJumpPill: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label {
                Text(TranscriptCopy.jumpToLatest)
            } icon: {
                Image(systemName: ConclaveSymbols.arrowDown).accessibilityHidden(true)
            }
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, CGFloat(DesignTokens.space16))
            .frame(minHeight: 44)
            .background(Color(uiColor: .secondarySystemBackground), in: Capsule())
            .overlay(Capsule().strokeBorder(Color(uiColor: .separator), lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("transcript.jumpPill")
    }
}

private struct TranscriptPanelRowView: View {
    let row: TranscriptRowModel

    var body: some View {
        #if DEBUG
        let _ = TranscriptDiagnostics.counters?.bump("transcript.row." + row.id + ".recompose")
        #endif
        if row.isPauseMarker {
            TranscriptPanelMarker(title: TranscriptCopy.resumedAt(row.startMillis), identifier: "transcript.row." + row.id)
        } else {
            let name = TranscriptCopy.speaker(row.speakerName, isYou: row.isYou)
            let time = TranscriptCopy.clock(row.startMillis)
            HStack(alignment: .top, spacing: CGFloat(DesignTokens.space12)) {
                if row.isContinuation {
                    Color.clear.frame(width: TranscriptPanelRowView.avatarDiameter, height: 1)
                } else {
                    ConclaveAvatar(identity: ConclaveAvatarIdentity.make(name: row.speakerName, id: row.speakerUserId), size: .lobby,
                                   diameter: TranscriptPanelRowView.avatarDiameter)
                        .padding(.top, 2)
                }
                VStack(alignment: .leading, spacing: 2) {
                    if !row.isContinuation {
                        HStack(alignment: .firstTextBaseline, spacing: CGFloat(DesignTokens.space8)) {
                            Text(name)
                                .font(.subheadline.weight(.semibold))
                                .lineLimit(1)
                            Text(time)
                                .font(.caption)
                                .foregroundStyle(HostingTheme.secondaryText)
                                .monospacedDigit()
                                .layoutPriority(1)
                            Spacer(minLength: 0)
                        }
                    }
                    Text(row.text)
                        .font(.body)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.top, row.isContinuation ? CGFloat(DesignTokens.space8) : CGFloat(DesignTokens.space16))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(name + ", " + time + ", " + row.text)
            .accessibilityValue(row.isFinal ? "" : TranscriptCopy.stillSpeaking)
            .accessibilityIdentifier("transcript.row." + row.id)
        }
    }

    private static let avatarDiameter: CGFloat = 32
}

private struct TranscriptPanelMarker: View {
    let title: String
    let identifier: String

    var body: some View {
        HStack(spacing: CGFloat(DesignTokens.space8)) {
            Rectangle().fill(Color(uiColor: .separator)).frame(height: 1)
            Text(title)
                .font(.caption)
                .foregroundStyle(HostingTheme.secondaryText)
                .layoutPriority(1)
            Rectangle().fill(Color(uiColor: .separator)).frame(height: 1)
        }
        .padding(.top, CGFloat(DesignTokens.space16))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

private struct TranscriptPanelAskView: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot
    @State private var draft = ""
    @State private var didSeed = false
    @FocusState private var focused: Bool

    var body: some View {
        let showsComposer = TranscriptViewPolicy.showsAskComposer(tab: TranscriptTab.ask, canAsk: snapshot.canAsk, phase: snapshot.phase)
        Group {
            if showsComposer {
                TranscriptPanelAskList(transcript: transcript)
                    .conclaveComposerBar {
                        TranscriptPanelAskComposer(transcript: transcript, snapshot: snapshot, draft: $draft, focused: $focused)
                    }
            } else {
                TranscriptPanelAskList(transcript: transcript)
            }
        }
        .onAppear {
            if !didSeed {
                didSeed = true
                draft = transcript.drafts.ask
            }
        }
        .onChange(of: draft) { _, value in transcript.drafts.ask = value }
        .onChange(of: transcript.askReturns) { draft = transcript.drafts.ask }
    }
}

private struct TranscriptPanelAskList: View {
    let transcript: TranscriptPresenter
    @State private var isAtLatest = true
    @State private var sentinel = TranscriptPanelBottomSentinel()

    var body: some View {
        let thread = transcript.ask
        let ids = thread.rowIds
        if ids.isEmpty {
            TranscriptPanelEmpty(title: TranscriptCopy.askEmptyTitle, message: TranscriptCopy.askEmptyBody,
                                 identifier: "transcript.ask.empty")
        } else {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: CGFloat(DesignTokens.space20)) {
                        ForEach(ids, id: \.self) { id in
                            TranscriptPanelAskRow(row: thread.row(id), phase: transcript.snapshot.phase, onRetry: { transcript.retryAsk(rowId: id) })
                                .id(id)
                        }
                        if !TranscriptPanelPlatform.usesScrollGeometry {
                            Color.clear
                                .frame(height: 1)
                                .accessibilityHidden(true)
                                .onAppear { setBottomVisible(true) }
                                .onDisappear { setBottomVisible(false) }
                        }
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, CGFloat(DesignTokens.space16))
                    .padding(.top, CGFloat(DesignTokens.space8))
                    .padding(.bottom, CGFloat(DesignTokens.space16))
                }
                .modifier(TranscriptPanelLatestAnchor())
                .modifier(TranscriptPanelLatestProximity(isAtLatest: $isAtLatest))
                .background {
                    TranscriptPanelAskFollowLeaf(thread: thread, proxy: proxy, isPinned: { pinned })
                }
                .scrollDismissesKeyboard(.interactively)
            }
            .accessibilityIdentifier("transcript.ask.list")
        }
    }

    private var pinned: Bool {
        TranscriptPanelPlatform.usesScrollGeometry ? isAtLatest : sentinel.isVisible
    }

    private func setBottomVisible(_ visible: Bool) {
        sentinel.isVisible = visible
        if isAtLatest != visible { isAtLatest = visible }
    }
}

private struct TranscriptPanelEmpty: View {
    let title: String
    let message: String
    let identifier: String
    var isWorking = false

    var body: some View {
        GeometryReader { area in
            ScrollView {
                VStack(spacing: CGFloat(DesignTokens.space4)) {
                    Text(title)
                        .font(.headline)
                        .modifier(TranscriptPanelWorkingPulse(isActive: isWorking))
                        .accessibilityAddTraits(.isHeader)
                    Text(message)
                        .font(.subheadline)
                        .foregroundStyle(HostingTheme.secondaryText)
                }
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, CGFloat(DesignTokens.space32))
                .accessibilityElement(children: .combine)
                .frame(maxWidth: .infinity, minHeight: area.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
        .accessibilityIdentifier(identifier)
    }
}

private struct TranscriptPanelWorkingPulse: ViewModifier {
    let isActive: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @ViewBuilder
    func body(content: Content) -> some View {
        if isActive && !reduceMotion {
            content.phaseAnimator([1.0, 0.45]) { view, opacity in
                view.opacity(opacity)
            } animation: { _ in
                .easeInOut(duration: 1)
            }
        } else {
            content
        }
    }
}

private struct TranscriptPanelAskSuggestions: View {
    let isEnabled: Bool
    let onSuggestion: (String) -> Void

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: CGFloat(DesignTokens.space8)) {
                ForEach(TranscriptCopy.askSuggestions, id: \.self) { suggestion in
                    Button { onSuggestion(suggestion) } label: {
                        Text(suggestion)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(isEnabled ? Color.primary : HostingTheme.secondaryText)
                            .padding(.horizontal, CGFloat(DesignTokens.space16))
                            .frame(minHeight: 44)
                            .background(HostingTheme.token(DesignTokens.iosInCallSurfaceRaised), in: Capsule())
                            .overlay { Capsule().strokeBorder(Color(uiColor: .separator), lineWidth: 1) }
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(!isEnabled)
                    .accessibilityIdentifier("transcript.ask.suggestion")
                }
            }
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
    }
}

private struct TranscriptPanelAskFollowLeaf: View {
    let thread: AskThread
    let proxy: ScrollViewProxy
    let isPinned: () -> Bool

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onChange(of: thread.rowIds) { _, ids in
                if let last = ids.last { proxy.scrollTo(last, anchor: .bottom) }
            }
            .onChange(of: thread.tailGrowth) { _, _ in
                guard isPinned(), let last = thread.rowIds.last else { return }
                proxy.scrollTo(last, anchor: .bottom)
            }
    }
}

private struct TranscriptPanelAskRow: View {
    let row: AskRow
    let phase: LiveNotesPhase
    let onRetry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: CGFloat(DesignTokens.space12)) {
            HStack {
                Spacer(minLength: 48)
                ConclaveChatBubble(tone: .own, identifier: "transcript.ask." + row.id + ".question") {
                    Text(row.question)
                        .font(.body)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(TranscriptCopy.youAsked + ", " + row.question)
            }
            answer
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityIdentifier("transcript.ask." + row.id)
    }

    @ViewBuilder
    private var answer: some View {
        switch row.state {
        case .thinking:
            HStack(spacing: CGFloat(DesignTokens.space8)) {
                ProgressView().controlSize(.small)
                Text(TranscriptCopy.thinking)
                    .font(.subheadline)
                    .foregroundStyle(HostingTheme.secondaryText)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("transcript.ask." + row.id + ".answer")
        case .streaming, .done:
            AssistantMarkdownView(blocks: row.blocks, identifier: "transcript.ask." + row.id + ".markdown")
                .accessibilityElement(children: .contain)
                .accessibilityLabel(TranscriptCopy.conclaveAnswered)
                .accessibilityIdentifier("transcript.ask." + row.id + ".answer")
                .contextMenu {
                    if row.state == AskRowState.done {
                        Button {
                            UIPasteboard.general.string = row.answerText
                        } label: {
                            Label(TranscriptCopy.copyAnswer, systemImage: ConclaveSymbols.docOnDoc)
                        }
                    }
                }
        case .error, .notSent, .timedOut:
            VStack(alignment: .leading, spacing: CGFloat(DesignTokens.space4)) {
                if !row.answerText.isEmpty {
                    AssistantMarkdownView(blocks: row.blocks, identifier: "transcript.ask." + row.id + ".markdown")
                }
                Label {
                    Text(TranscriptCopy.askState(row.state, errorText: row.errorText))
                        .lineLimit(4)
                        .fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: ConclaveSymbols.exclamationmarkCircleFill)
                        .accessibilityHidden(true)
                }
                .font(.subheadline)
                .foregroundStyle(HostingTheme.secondaryText)
                if AskRowPolicy.offersRetry(row.state, phase: phase) {
                    Button(action: onRetry) {
                        Label {
                            Text(TranscriptCopy.tryAgain).fontWeight(.semibold)
                        } icon: {
                            Image(systemName: ConclaveSymbols.exclamationmarkCircleFill).hidden()
                        }
                    }
                    .font(.subheadline)
                    .buttonStyle(.borderless)
                    .tint(HostingTheme.coralText)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("transcript.ask." + row.id + ".retry")
                }
            }
            .accessibilityIdentifier("transcript.ask." + row.id + ".answer")
        }
    }
}

private struct TranscriptPanelAskComposer: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot
    @Binding var draft: String
    var focused: FocusState<Bool>.Binding

    var body: some View {
        let canSend = AskRowPolicy.canSend(draft, canAsk: snapshot.canAsk, phase: snapshot.phase, link: snapshot.link)
        ConclaveComposerStack(identifier: "transcript.ask.composer") {
            if transcript.ask.isEmpty {
                TranscriptPanelAskSuggestions(isEnabled: canSuggest, onSuggestion: { transcript.askSuggestion($0) })
            }
        } field: {
            ConclaveComposerField(identifier: "transcript.ask.composer.cluster") {
                TextField(TranscriptCopy.askPlaceholder, text: $draft, axis: .vertical)
                    .lineLimit(1...ConclaveComposerMetrics.maximumLines)
                    .textInputAutocapitalization(.sentences)
                    .focused(focused)
                    .submitLabel(.send)
                    .onSubmit(send)
                    .accessibilityLabel(TranscriptCopy.askPlaceholder)
                    .accessibilityIdentifier("transcript.ask.field")
            } send: {
                ConclaveComposerSendButton(title: TranscriptCopy.askSend, isEnabled: canSend,
                                           identifier: "transcript.ask.send", action: send)
            }
        }
    }

    private var canSuggest: Bool {
        AskRowPolicy.canSend(TranscriptCopy.askSend, canAsk: snapshot.canAsk, phase: snapshot.phase, link: snapshot.link)
    }

    private func send() {
        if transcript.askQuestion(draft) { draft = "" }
    }
}

private struct TranscriptPanelMinutesList: View {
    let transcript: TranscriptPresenter
    let snapshot: TranscriptSnapshot
    @State private var closed: Set<String> = []

    var body: some View {
        let minutes = transcript.minutes
        let empty = MinutesPolicy.emptyKind(phase: snapshot.phase, hasContent: minutes.hasContent)
        if empty != MinutesEmptyKind.none {
            TranscriptPanelEmpty(title: TranscriptCopy.emptyTitle(empty), message: TranscriptCopy.minutesEmptyBody,
                                 identifier: "transcript.minutes.empty", isWorking: empty == MinutesEmptyKind.writing)
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    TranscriptPanelMinutesStatus(
                        transcript: transcript,
                        kind: MinutesPolicy.statusKind(updating: snapshot.minutesUpdating, updatedAtMillis: snapshot.minutesUpdatedAtMillis),
                        updatedAtMillis: snapshot.minutesUpdatedAtMillis, canRefresh: snapshot.canRefreshMinutes)
                    if !minutes.summary.isEmpty {
                        TranscriptPanelMinutesSummary(text: minutes.summary)
                    }
                    ForEach(minutes.sections) { section in
                        let isOpen = !closed.contains(section.id)
                        TranscriptPanelMinutesHeader(section: section, isOpen: isOpen) {
                            if isOpen { closed.insert(section.id) } else { closed.remove(section.id) }
                        }
                        if isOpen {
                            ForEach(section.entries) { entry in
                                TranscriptPanelMinutesEntryRow(entry: entry)
                            }
                        }
                    }
                    if snapshot.offersRecapToChat || snapshot.recap != RecapPhase.idle {
                        TranscriptPanelRecap(transcript: transcript, recap: snapshot.recap, offersRecap: snapshot.offersRecapToChat)
                    }
                }
                .padding(.horizontal, CGFloat(DesignTokens.space16))
                .padding(.bottom, CGFloat(DesignTokens.space16))
            }
            .accessibilityIdentifier("transcript.minutes")
        }
    }
}

private struct TranscriptPanelMinutesSummary: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: CGFloat(DesignTokens.space8)) {
            Text(TranscriptCopy.section(MinutesSection.summary))
                .font(.subheadline.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            Text(text)
                .font(.body)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("transcript.minutes.summary")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(CGFloat(DesignTokens.space16))
        .modifier(TranscriptPanelMinutesSurface(radius: DesignTokens.radiusCard))
        .padding(.bottom, CGFloat(DesignTokens.space12))
    }
}

private struct TranscriptPanelMinutesSurface: ViewModifier {
    let radius: Double

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: CGFloat(radius), style: .continuous)
        content
            .background(HostingTheme.token(DesignTokens.iosInCallSurfaceRaised), in: shape)
            .overlay { shape.strokeBorder(Color(uiColor: .separator), lineWidth: 1) }
    }
}

private struct TranscriptPanelMinutesHeader: View {
    let section: MinutesSectionModel
    let isOpen: Bool
    let onToggle: () -> Void

    var body: some View {
        Button(action: onToggle) {
            HStack(spacing: CGFloat(DesignTokens.space8)) {
                Text(TranscriptCopy.section(section.section))
                    .font(.headline)
                    .foregroundStyle(Color.primary)
                Spacer(minLength: CGFloat(DesignTokens.space8))
                Text(section.entries.count, format: .number)
                    .font(.subheadline)
                    .foregroundStyle(HostingTheme.secondaryText)
                Image(systemName: ConclaveSymbols.chevronDown)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(HostingTheme.secondaryText)
                    .rotationEffect(.degrees(isOpen ? 180 : 0))
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(TranscriptCopy.sectionState(isOpen: isOpen))
        .accessibilityIdentifier("transcript.minutes.header." + section.id)
    }
}

private struct TranscriptPanelMinutesStatus: View {
    let transcript: TranscriptPresenter
    let kind: MinutesStatusKind
    let updatedAtMillis: Double
    let canRefresh: Bool

    var body: some View {
        HStack(spacing: CGFloat(DesignTokens.space8)) {
            status
            Spacer(minLength: CGFloat(DesignTokens.space8))
            if kind == MinutesStatusKind.updating {
                ProgressView()
                    .controlSize(.small)
                    .frame(width: 44, height: 44)
            } else if canRefresh {
                Button { transcript.refreshMinutes() } label: {
                    Image(systemName: ConclaveSymbols.arrowClockwise)
                        .font(.subheadline)
                        .foregroundStyle(HostingTheme.secondaryText)
                        .frame(width: 44, height: 44, alignment: .trailing)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(TranscriptCopy.refreshMinutes)
                .accessibilityIdentifier("transcript.minutes.refresh")
            }
        }
        .frame(minHeight: 44)
    }

    private var status: some View {
        Group {
            if kind == MinutesStatusKind.updated {
                TimelineView(.periodic(from: Date(), by: MinutesAgePolicy.tickMillis / 1000.0)) { context in
                    Text(TranscriptCopy.minutesStatus(kind, updatedAtMillis: updatedAtMillis,
                                                      nowMillis: context.date.timeIntervalSince1970 * 1000.0))
                }
            } else {
                Text(TranscriptCopy.minutesStatus(kind, updatedAtMillis: updatedAtMillis, nowMillis: 0))
            }
        }
        .font(.footnote)
        .foregroundStyle(HostingTheme.secondaryText)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("transcript.minutes.status")
    }
}

private struct TranscriptPanelRecap: View {
    let transcript: TranscriptPresenter
    let recap: RecapPhase
    let offersRecap: Bool

    var body: some View {
        let isPosting = recap == RecapPhase.posting
        VStack(spacing: CGFloat(DesignTokens.space8)) {
            Button { transcript.postRecapToChat() } label: {
                ConclaveBrandButtonLabel(title: TranscriptCopy.postRecap, systemImage: "", isPending: isPosting, lineLimit: nil)
            }
            .buttonStyle(ConclaveBrandButtonStyle(isMain: false, isPending: isPosting))
            .disabled(!offersRecap || isPosting)
            .accessibilityValue(TranscriptCopy.recapValue(recap))
            .accessibilityIdentifier("transcript.minutes.recap")
            Text(recap == RecapPhase.idle ? TranscriptCopy.recapDetail : TranscriptCopy.recapValue(recap))
                .font(.footnote)
                .foregroundStyle(recap == RecapPhase.failed ? Color(uiColor: .systemRed) : HostingTheme.secondaryText)
                .multilineTextAlignment(.center)
        }
        .padding(.top, CGFloat(DesignTokens.space20))
    }
}

private struct TranscriptPanelMinutesEntryRow: View {
    let entry: MinutesEntryModel

    var body: some View {
        HStack(spacing: CGFloat(DesignTokens.space16)) {
            Rectangle()
                .fill(Color(uiColor: .separator))
                .frame(width: 2)
            VStack(alignment: .leading, spacing: CGFloat(DesignTokens.space8)) {
                Text(entry.text)
                    .font(.body)
                    .fixedSize(horizontal: false, vertical: true)
                if !entry.owner.isEmpty || !entry.due.isEmpty {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: CGFloat(DesignTokens.space8)) { tags }
                        VStack(alignment: .leading, spacing: CGFloat(DesignTokens.space8)) { tags }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(TranscriptCopy.entryDetail(owner: entry.owner, due: entry.due))
                }
            }
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("transcript.minutes.entry." + entry.id)
    }

    @ViewBuilder
    private var tags: some View {
        if !entry.owner.isEmpty { tag(entry.owner) }
        if !entry.due.isEmpty { tag(entry.due) }
    }

    private func tag(_ text: String) -> some View {
        Text(text)
            .font(.subheadline)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .modifier(TranscriptPanelMinutesSurface(radius: DesignTokens.radiusSmall))
    }
}

private struct TranscriptPanelAnnouncer: ViewModifier {
    let transcript: TranscriptPresenter
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled

    func body(content: Content) -> some View {
        content
            .onChange(of: transcript.announcement) { _, announcement in
                guard let announcement else { return }
                AccessibilityNotification.Announcement(TranscriptCopy.announcement(announcement.kind)).post()
            }
            .background {
                if voiceOverEnabled && transcript.tab == TranscriptTab.transcript {
                    TranscriptPanelFinalizedAnnouncer(feed: transcript.feed)
                }
            }
    }
}

private struct TranscriptPanelFinalizedAnnouncer: View {
    let feed: TranscriptFeed
    @State private var lastSpokenAt = Date.distantPast

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .task(id: feed.finalized.serial) {
                let line = feed.finalized
                guard line.serial > 0, !line.text.isEmpty else { return }
                let wait = 2.0 - Date().timeIntervalSince(lastSpokenAt)
                if wait > 0 {

                    try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
                    if Task.isCancelled { return }
                }
                lastSpokenAt = Date()
                var text = AttributedString(TranscriptCopy.speaker(line.speakerName, isYou: false) + ": " + line.text)
                text.accessibilitySpeechAnnouncementPriority = .low
                AccessibilityNotification.Announcement(text).post()
            }
    }
}

#if DEBUG
private struct TranscriptPanelFixtureMenu: View {
    var body: some View {
        Section {
            ForEach(TranscriptFixtureScriptName.allCases, id: \.self) { script in
                Button {
                    TranscriptDiagnostics.driver?.run(script)
                } label: {
                    Text(verbatim: script.rawValue)
                }
                .accessibilityIdentifier("transcript.fixture." + script.rawValue)
            }
        } header: {
            Text(verbatim: TranscriptDiagnostics.readout())
                .accessibilityIdentifier("transcript.calls")
        }
    }
}
#endif
#endif
