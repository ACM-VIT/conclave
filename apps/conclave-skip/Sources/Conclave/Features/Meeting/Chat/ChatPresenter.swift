import Foundation
import Observation

private struct ChatTimelineItem {

    let source: Int
    let index: Int
    let timestampMillis: Double
    let sequence: Int
}

@MainActor
@Observable
final class ChatPresenter {
    private(set) var panel: ChatPanelSnapshot = ChatPanelSnapshot.initial
    private(set) var currentTimeline: ChatTimelineSnapshot = ChatTimelineSnapshot.empty
    private(set) var composer: ChatComposerSnapshot = ChatComposerSnapshot.initial

    private(set) var playback = ChatPlaybackSnapshot(activeVoiceRowId: "")

    private(set) var tailGrowth = 0

    private(set) var announcement: ChatAnnouncement? = nil

    private(set) var returnedMessage: ChatReturnedMessage? = nil

    @ObservationIgnored private let rowStore = ChatRowStore()

    var timeline: ChatTimelineSnapshot {
        flushDeferredRows()
        return currentTimeline
    }

    var rows: ChatRowStore {
        flushDeferredRows()
        return rowStore
    }
    @ObservationIgnored let drafts = ChatDraftStore()

    @ObservationIgnored let embeds = ChatEmbedStore()

    @ObservationIgnored let report = ReportPresenter()

    @ObservationIgnored let aiConsent: AIConsentPresenter
    @ObservationIgnored let roomAI: RoomAIPresenter

    @ObservationIgnored var onCommand: ((ChatCommandRequest) -> Void)? = nil

    @ObservationIgnored var gifSearch: ((ChatGifKind, String, Int) async -> ChatGifPage)? = nil

    @ObservationIgnored var now: () -> Double = { Date().timeIntervalSince1970 * 1000.0 }
    @ObservationIgnored var sleep: (Double) async -> Void = { millis in
        try? await Task.sleep(nanoseconds: UInt64(max(0.0, millis) * 1_000_000.0))
    }

    @ObservationIgnored private(set) var inputs = ChatInputs.make()
    @ObservationIgnored private(set) var applyCount = 0
    @ObservationIgnored private(set) var rebuildCount = 0
    @ObservationIgnored private(set) var timelinePublishCount = 0
    @ObservationIgnored private(set) var composerPublishCount = 0
    @ObservationIgnored private(set) var isOpen = false
    @ObservationIgnored private(set) var isShown = false

    @ObservationIgnored private(set) var hiddenSenderIds: [String] = []
    @ObservationIgnored private var hiddenSenderNames: [String: String] = [:]
    @ObservationIgnored private var hiddenSenderTimes: [String: Double] = [:]
    @ObservationIgnored private var replyRowId = ""
    @ObservationIgnored private var privateToUserId = ""
    @ObservationIgnored private var voiceModeOn = false

    @ObservationIgnored private(set) var showsCameraLine = false
    @ObservationIgnored private var inlineNotice: ChatFailure = ChatFailure.none
    @ObservationIgnored private var firstUnreadId = ""
    @ObservationIgnored private var pendingFirstUnreadId = ""
    @ObservationIgnored private(set) var pendingUnreadCount = 0
    @ObservationIgnored private var focusId = ""
    @ObservationIgnored private var focusRequest = 0
    @ObservationIgnored private var timelineRevision = 0
    @ObservationIgnored private var composerRevision = 0
    @ObservationIgnored private var panelRevision = 0
    @ObservationIgnored private var announcementId = 0
    @ObservationIgnored private var lastAnnouncementMillis = 0.0
    @ObservationIgnored private var hasBuilt = false

    @ObservationIgnored private var hasTimeline = false
    @ObservationIgnored private var suppressesNewRowTracking = false
    @ObservationIgnored private(set) var hasDeferredRows = false
    @ObservationIgnored private var closedSeenRowIds: Set<String> = []

    @ObservationIgnored private var serverToClientRowId: [String: String] = [:]

    @ObservationIgnored private var spansCache: [String: [ChatSpan]] = [:]
    @ObservationIgnored private var emojiBodySource: [String: String] = [:]
    @ObservationIgnored private var emojiBodyCache: [String: String] = [:]
    @ObservationIgnored private(set) var emojiParseCount = 0
    @ObservationIgnored private var spansSignature: [String: String] = [:]

    @ObservationIgnored private var slowTasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var slowRowIds: [String: Bool] = [:]
    @ObservationIgnored private(set) var slowTasksStarted = 0

    @ObservationIgnored private var embedURLCache: [String: [String]] = [:]
    @ObservationIgnored private var embedSourceCache: [String: String] = [:]

    @ObservationIgnored private var localAttachment: ChatAttachmentState? = nil

    private(set) var sentAgreedPhoto = ChatSentPhoto(number: 0, draftKey: "", caption: "")
    @ObservationIgnored private var agreedPhoto: ChatAgreedPhoto? = nil

    @ObservationIgnored private var sentGifs: [String: ChatGifAttachment] = [:]

    @ObservationIgnored private var markdownStates: [String: StreamingMarkdownRenderState] = [:]
    @ObservationIgnored private var lastTailGrowthMillis = -1_000_000.0

    @ObservationIgnored private var gateLineStatus = ChatPresenter.initialGateLineStatus

    @ObservationIgnored private var gateLineIsFirstApply = true
    @ObservationIgnored private var gateLineTask: Task<Void, Never>? = nil
    @ObservationIgnored private var gateLineTaskDeadline = -1.0

    @ObservationIgnored private(set) var gateLineTasksStarted = 0
    @ObservationIgnored private(set) var gateLineShowCount = 0

    static let slowSendMillis = 1000.0

    static let announcementCoalesceMillis = 2000.0

    static let replyPreviewLimit = 280

    static let tailGrowthIntervalMillis = 250.0

    static let initialGateLineStatus = DelayedStatus(phase: DelayedStatusPhase.shown, value: ChatSendGate.notJoined.rawValue,
                                                     deadline: 0.0)

    init(aiConsent: AIConsentPresenter, roomAI: RoomAIPresenter? = nil) {
        self.aiConsent = aiConsent
        self.roomAI = roomAI ?? RoomAIPresenter()
        embeds.onResolved = { [weak self] _ in
            self?.embedDidResolve()
        }
        report.isSenderHidden = { [weak self] userId in
            self?.isSenderHidden(userId) ?? false
        }
        report.hideSender = { [weak self] userId in
            self?.hideSender(userId: userId)
        }
    }

    func apply(_ next: ChatInputs, change: ChatInputChange) {
        applyCount += 1
        if next.callSession != inputs.callSession {
            resetSessionState()
        }
        guard next != inputs || !hasBuilt else { return }
        let previous = inputs
        inputs = next
        let rowsChanged = !hasBuilt || previous.messages != next.messages || previous.localRows != next.localRows
            || previous.roster != next.roster || previous.gate != next.gate || previous.isLocked != next.isLocked
            || previous.privateEnabled != next.privateEnabled || previous.reactionsEnabled != next.reactionsEnabled
            || previous.isHost != next.isHost || previous.localUserId != next.localUserId || previous.localName != next.localName
            || previous.voiceEnabled != next.voiceEnabled
        hasBuilt = true
        if !next.privateEnabled && !privateToUserId.isEmpty {
            privateToUserId = ""
        }
        if voiceModeOn && !VoiceMessagePolicy.voiceModeAllowed(voiceEnabled: next.voiceEnabled, isPrivateMode: !privateToUserId.isEmpty) {
            voiceModeOn = false
        }
        if previous.attachment != next.attachment {

            localAttachment = nil
        }
        if rowsChanged || change == ChatInputChange.messages {
            if isOpen || !hasTimeline {
                rebuildRows(previousRowIds: currentTimeline.rowIds)
            } else {
                hasDeferredRows = true
                trackUnreadWhileClosed()
                scheduleSlowTasks(messages: next.messages)
            }
        }
        stepGateLine(isFirstApply: gateLineIsFirstApply, at: now())
        gateLineIsFirstApply = false
        publishPanel()
        publishComposer()
        publishPlayback()
        if previous.attachment != next.attachment { sendAgreedPhoto() }
    }

    static func destination(for panelDestination: PanelDestination) -> ChatDestination {
        switch panelDestination {
        case .chatPrivate: return ChatDestination.privateTo
        case .chatMessage: return ChatDestination.message
        case .chatReply: return ChatDestination.reply
        case .chatAskAssistant: return ChatDestination.askAssistant
        default: return ChatDestination.none
        }
    }

    func openPanel() {
        guard !isOpen else { return }
        isOpen = true
        firstUnreadId = pendingFirstUnreadId
        rebuildRows(previousRowIds: currentTimeline.rowIds)
    }

    func panelDidAppear() {
        guard isOpen, !isShown else { return }
        isShown = true
        let anchor = pendingFirstUnreadId
        pendingFirstUnreadId = ""
        pendingUnreadCount = 0
        guard !anchor.isEmpty, anchor != firstUnreadId else { return }
        firstUnreadId = anchor
        rebuildRows(previousRowIds: currentTimeline.rowIds)
    }

    func panelDidDisappear() {
        guard isShown else { return }
        isShown = false
    }

    func route(to destination: ChatDestination, targetId: String) {
        switch destination {
        case .message:
            jumpTo(messageId: targetId)
        case .privateTo:
            setPrivateTo(userId: targetId)
        case .reply:
            let rowId = rows.rowId(forMessageId: targetId)
            if !rowId.isEmpty { beginReply(rowId: rowId) }
        default:
            break
        }
    }

    func closePanel() {
        guard isOpen else { return }
        isOpen = false
        isShown = false
        firstUnreadId = ""
        rebuildRows(previousRowIds: currentTimeline.rowIds)
    }

    func reset() {
        resetSessionState()
        inputs = ChatInputs.make()
        hasBuilt = false
        hasTimeline = false
        isOpen = false
        isShown = false
        hasDeferredRows = false
        closedSeenRowIds = []
        if currentTimeline != ChatTimelineSnapshot.empty { currentTimeline = ChatTimelineSnapshot.empty }
        if composer != ChatComposerSnapshot.initial { composer = ChatComposerSnapshot.initial }
        if panel != ChatPanelSnapshot.initial { panel = ChatPanelSnapshot.initial }
        if announcement != nil { announcement = nil }
        if playback.activeVoiceRowId != "" { playback = ChatPlaybackSnapshot(activeVoiceRowId: "") }
        if tailGrowth != 0 { tailGrowth = 0 }
    }

    private func resetSessionState() {
        for task in slowTasks.values {
            task.cancel()
        }
        slowTasks = [:]
        slowRowIds = [:]
        rowStore.reset()
        report.reset()
        drafts.reset()
        embeds.reset()
        embedURLCache = [:]
        embedSourceCache = [:]
        localAttachment = nil
        agreedPhoto = nil
        sentGifs = [:]
        hiddenSenderIds = []
        hiddenSenderNames = [:]
        hiddenSenderTimes = [:]
        replyRowId = ""
        returnedMessage = nil
        privateToUserId = ""
        voiceModeOn = false
        inlineNotice = ChatFailure.none
        firstUnreadId = ""
        pendingFirstUnreadId = ""
        pendingUnreadCount = 0
        focusId = ""
        serverToClientRowId = [:]
        spansCache = [:]
        spansSignature = [:]
        emojiBodySource = [:]
        emojiBodyCache = [:]
        markdownStates = [:]
        lastTailGrowthMillis = -1_000_000.0
        hasTimeline = false

        gateLineTask?.cancel()
        gateLineTask = nil
        gateLineTaskDeadline = -1.0
        gateLineStatus = ChatPresenter.initialGateLineStatus
        gateLineIsFirstApply = true
        gateLineTasksStarted = 0
        gateLineShowCount = 0
    }

    @discardableResult
    func send(text: String, suppressEmbedsFor url: String = "") -> ChatSendResult {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let attachment = composer.attachment
        if trimmed.isEmpty && !attachment.isReady { return ChatSendResult.empty }
        if inputs.gate != ChatSendGate.allowed { return ChatSendResult.blocked }
        if attachment.blocksSend { return ChatSendResult.blocked }
        if attachment.isReady && !privateToUserId.isEmpty {
            setInlineNotice(ChatFailure.privateTextOnly)
            return ChatSendResult.blocked
        }
        if !trimmed.isEmpty && ChatComposerPolicy.isOverLimit(text: trimmed, isVoiceMode: voiceModeOn) {
            setInlineNotice(ChatComposerPolicy.limit(text: trimmed, isVoiceMode: voiceModeOn) == ChatComposerPolicy.voiceLimit
                            ? ChatFailure.voiceTooLong : ChatFailure.tooLong)
            return ChatSendResult.blocked
        }
        if !privateToUserId.isEmpty && !isPresent(privateToUserId) && ChatCommandParser.parse(trimmed) == nil {
            setInlineNotice(ChatFailure.privateTargetLeft)
            return ChatSendResult.blocked
        }
        let mode = ChatComposerMode(privateToUserId: privateToUserId, isVoiceMode: voiceModeOn,
                                    privateEnabled: inputs.privateEnabled, voiceEnabled: inputs.voiceEnabled)
        let route = trimmed.isEmpty ? ChatRoute(kind: ChatRouteKind.publicText, wireText: "", failure: ChatFailure.none)
            : ChatComposerPolicy.route(draft: trimmed, mode: mode)
        if route.kind == ChatRouteKind.blocked {
            setInlineNotice(route.failure)
            return ChatSendResult.blocked
        }
        var photoFileURL = ""
        if attachment.isReady {
            let photoFailure = ChatComposerPolicy.photoRouteFailure(route.kind)
            if photoFailure != ChatFailure.none {
                setInlineNotice(photoFailure)
                return ChatSendResult.blocked
            }
            if route.kind == ChatRouteKind.publicText {
                photoFileURL = attachment.thumbnailKey
            }
        }
        var implicitTarget = ""
        if route.kind == ChatRouteKind.privateText {
            implicitTarget = privateToUserId
        } else if route.kind == ChatRouteKind.publicText && !trimmed.isEmpty {
            let implicit = ChatComposerPolicy.implicitPrivateTarget(draft: trimmed, options: composer.recipients,
                                                                    localUserId: inputs.localUserId,
                                                                    privateEnabled: inputs.privateEnabled)
            implicitTarget = implicit.recipient?.userId ?? ""
            if implicit.isPrivateSyntax && implicitTarget.isEmpty && !attachment.asksAbout.isEmpty {
                setInlineNotice(implicit.failure == ChatFailure.none ? ChatFailure.privateTargetMissing : implicit.failure)
                return ChatSendResult.blocked
            }
        }
        if !photoFileURL.isEmpty && !attachment.asksAbout.isEmpty {
            askAboutPhoto(attachment, caption: text, wireText: route.wireText, targetUserId: implicitTarget)
            return ChatSendResult.asked
        }
        let suppress = photoFileURL.isEmpty && ChatComposerPolicy.suppressesEmbeds(draft: trimmed, dismissedURL: url)
        flushDeferredRows()
        let reply = replyTarget
        let request = ChatCommandRequest.make(ChatCommandKind.send, rowId: reply?.id ?? "", messageId: reply?.serverId ?? "",
                                              text: route.wireText, emoji: route.kind.rawValue, userId: implicitTarget,
                                              fileURL: photoFileURL, flag: suppress)
        let goesOut = route.kind != ChatRouteKind.assistant || allowsQuestion(
            ChatHeldQuestion(callSession: inputs.callSession, draftKey: composer.draftKey, text: text, request: request))
        if goesOut { onCommand?(request) }
        if route.kind != ChatRouteKind.command {
            replyRowId = ""

            if route.kind == ChatRouteKind.voice { voiceModeOn = false }
        }
        if !photoFileURL.isEmpty {

            localAttachment = ChatAttachmentState.none
        }
        inlineNotice = ChatFailure.none
        publishComposer()
        return goesOut ? ChatSendResult.dispatched : ChatSendResult.held
    }

    private func askAboutPhoto(_ attachment: ChatAttachmentState, caption: String, wireText: String, targetUserId: String) {
        let session = inputs.callSession
        let reply = replyTarget
        let message = ChatCommandParser.parseDirectMessage(wireText)?.body ?? wireText
        let photo = ChatAgreedPhoto(
            caption: caption, draftKey: composer.draftKey, targetUserId: targetUserId,
            request: ChatCommandRequest.make(ChatCommandKind.send, rowId: reply?.id ?? "", messageId: reply?.serverId ?? "",
                                             text: targetUserId.isEmpty ? wireText : "/dm " + targetUserId + " " + message,
                                             emoji: ChatRouteKind.publicText.rawValue, userId: targetUserId,
                                             fileURL: attachment.thumbnailKey))
        aiConsent.ask(AIConsentKind.chatImages, companies: attachment.asksAbout, host: AIConsentHost.chat, answered: { [weak self] answer in
            guard answer == AIConsentAnswer.yes, let self, self.inputs.callSession == session,
                  self.composer.attachment == attachment else { return }
            self.agreedPhoto = photo
            self.uploadAgain(attachment)
        })
    }

    private func sendAgreedPhoto() {
        guard let photo = agreedPhoto, !composer.attachment.isUploading else { return }
        agreedPhoto = nil
        guard composer.attachment.isReady, inputs.gate == ChatSendGate.allowed else { return }
        if !photo.targetUserId.isEmpty && !isPresent(photo.targetUserId) {
            setInlineNotice(ChatFailure.privateTargetLeft)
            return
        }
        flushDeferredRows()
        onCommand?(photo.request)
        if replyRowId == photo.request.rowId { replyRowId = "" }
        localAttachment = ChatAttachmentState.none
        publishComposer()
        if drafts.text(for: photo.draftKey) == photo.caption { drafts.setText("", for: photo.draftKey) }
        sentAgreedPhoto = ChatSentPhoto(number: sentAgreedPhoto.number + 1, draftKey: photo.draftKey, caption: photo.caption)
    }

    func switchDraft(text: String, from oldKey: String, to key: String) -> String {
        let stored = drafts.text(for: key)
        let movesAlong = stored.isEmpty && agreedPhoto?.draftKey != oldKey
        drafts.setText(movesAlong ? "" : text, for: oldKey)
        return movesAlong ? text : stored
    }

    private func allowsQuestion(_ question: ChatHeldQuestion) -> Bool {
        let again: () -> Void = { [weak self] in self?.sendAgain(question) }
        let refused: () -> Void = { [weak self] in self?.giveBack(question) }
        guard roomAI.hasKey(for: RoomAIUse.assistant, host: AIConsentHost.chat, carryOn: again, cancelled: refused) else { return false }
        return aiConsent.allowsAssistant(host: AIConsentHost.chat, proceed: again, refused: refused)
    }

    private func sendAgain(_ question: ChatHeldQuestion) {
        guard inputs.callSession == question.callSession else { return }
        guard inputs.gate == ChatSendGate.allowed else {
            giveBack(question)
            return
        }
        if allowsQuestion(question) { onCommand?(question.request) }
    }

    private func giveBack(_ question: ChatHeldQuestion) {
        guard inputs.callSession == question.callSession, returnedMessage == nil else { return }
        returnedMessage = ChatReturnedMessage(draftKey: question.draftKey, text: question.text, replyRowId: question.request.rowId)
    }

    func takeReturnedMessage(draft: String, key: String) -> String {
        guard let message = returnedMessage else { return "" }
        returnedMessage = nil
        guard message.draftKey == key else {
            if drafts.text(for: message.draftKey).isEmpty { drafts.setText(message.text, for: message.draftKey) }
            return ""
        }
        let isFree = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && replyRowId.isEmpty
            && composer.attachment.phase == ChatAttachmentPhase.none
        guard isFree else { return "" }
        if !message.replyRowId.isEmpty { beginReply(rowId: message.replyRowId) }
        return message.text
    }

    func sendGif(_ gif: ChatGifAttachment) {
        if inputs.gate != ChatSendGate.allowed { return }
        if !privateToUserId.isEmpty {
            setInlineNotice(ChatFailure.privateTextOnly)
            return
        }
        sentGifs[gif.id] = gif
        flushDeferredRows()
        let reply = replyTarget
        onCommand?(ChatCommandRequest.make(ChatCommandKind.sendGif, rowId: reply?.id ?? "", messageId: reply?.serverId ?? "",
                                           text: gif.id,
                                           emoji: gif.kind ?? "", fileURL: gif.url))
        replyRowId = ""
        inlineNotice = ChatFailure.none
        publishComposer()
    }

    func takeSentGif(id: String) -> ChatGifAttachment? {
        guard let gif = sentGifs[id] else { return nil }
        sentGifs.removeValue(forKey: id)
        return gif
    }

    func searchGifs(kind: ChatGifKind, query: String, page: Int) async -> ChatGifPage {
        guard let search = gifSearch else { return ChatGifPage.failure }
        return await search(kind, query, page)
    }

    var canAcceptPhoto: Bool {
        let current = composer
        return current.gate == ChatSendGate.allowed && current.privateTo == nil && current.photosEnabled
            && current.attachment.phase == ChatAttachmentPhase.none
    }

    func attachPhoto(fileURL: String, mimeType: String, fileName: String) {
        if fileURL.isEmpty || inputs.gate != ChatSendGate.allowed { return }
        if !privateToUserId.isEmpty {
            setInlineNotice(ChatFailure.privateTextOnly)
            return
        }
        if !inputs.photosEnabled {
            setInlineNotice(ChatFailure.photosDisabled)
            return
        }
        if composer.attachment.phase != ChatAttachmentPhase.none {
            setInlineNotice(ChatFailure.oneAttachment)
            return
        }
        localAttachment = ChatAttachmentState(phase: ChatAttachmentPhase.preparing, progress: -1, thumbnailKey: fileURL,
                                              failure: ChatFailure.none)
        inlineNotice = ChatFailure.none
        onCommand?(ChatCommandRequest.make(ChatCommandKind.attachPhoto, text: fileName, emoji: mimeType, fileURL: fileURL))
        publishComposer()
    }

    func rejectPhoto(_ failure: ChatFailure) {
        setInlineNotice(failure)
    }

    func removeAttachment() {
        let current = composer.attachment
        if current.phase == ChatAttachmentPhase.none { return }
        agreedPhoto = nil
        localAttachment = ChatAttachmentState.none
        onCommand?(ChatCommandRequest.make(ChatCommandKind.removeAttachment, fileURL: current.thumbnailKey))
        publishComposer()
    }

    func retryAttachment() {
        let current = composer.attachment
        if current.phase != ChatAttachmentPhase.failed { return }
        uploadAgain(current)
    }

    private func uploadAgain(_ current: ChatAttachmentState) {
        localAttachment = ChatAttachmentState(phase: ChatAttachmentPhase.preparing, progress: -1, thumbnailKey: current.thumbnailKey,
                                              failure: ChatFailure.none)
        onCommand?(ChatCommandRequest.make(ChatCommandKind.retryAttachment, fileURL: current.thumbnailKey))
        publishComposer()
    }

    func requestLinkPreview(url: String) -> ChatEmbedEntry {
        embeds.request(url)
    }

    func retry(rowId: String) {
        let row = rows.entry(for: rowId).row
        guard row.canRetry else { return }
        onCommand?(ChatCommandRequest.make(ChatCommandKind.retry, rowId: rowId))
    }

    func deleteFailed(rowId: String) {
        let row = rows.entry(for: rowId).row
        guard row.canDelete else { return }
        onCommand?(ChatCommandRequest.make(ChatCommandKind.discard, rowId: rowId))
    }

    func toggleReaction(rowId: String, emoji: String) {
        let row = rows.entry(for: rowId).row
        guard row.canReact, !row.serverId.isEmpty else { return }
        var present = false
        for chip in row.reactions {
            if chip.emoji == emoji { present = true }
        }
        if !present && row.isAtReactionCap { return }
        onCommand?(ChatCommandRequest.make(ChatCommandKind.react, rowId: rowId, messageId: row.serverId, emoji: emoji))
    }

    func reactors(rowId: String, emoji: String) -> [ChatRecipient] {
        var mine: [ChatRecipient] = []
        var others: [ChatRecipient] = []
        for message in inputs.messages {
            if rowIdFor(message) != rowId { continue }
            for reaction in message.reactions {
                if reaction.emoji != emoji { continue }
                for userId in reaction.userIds {
                    if reaction.includesMe && isLocal(userId) {
                        mine.append(ChatRecipient(userId: userId, name: inputs.localName, avatarSeed: inputs.localName + ":" + userId))
                    } else {
                        let name = displayName(userId)
                        others.append(ChatRecipient(userId: userId, name: name, avatarSeed: name + ":" + userId))
                    }
                }
            }
        }
        if mine.count > 1 { mine = [mine[0]] }
        return mine + others
    }

    func beginReply(rowId: String) {
        let row = rows.entry(for: rowId).row
        guard row.canReply else { return }
        replyRowId = rowId
        if row.privacy != ChatPrivacy.everyone && inputs.privateEnabled {

            for message in inputs.messages {
                if rowIdFor(message) != rowId { continue }
                privateToUserId = message.isOwn ? message.dmTargetUserId : message.senderId
            }
        }
        publishComposer()
    }

    func cancelReply() {
        guard !replyRowId.isEmpty else { return }
        replyRowId = ""
        publishComposer()
    }

    func setVoiceMode(_ on: Bool) {
        let next = on && VoiceMessagePolicy.voiceModeAllowed(voiceEnabled: inputs.voiceEnabled, isPrivateMode: !privateToUserId.isEmpty)
        guard next != voiceModeOn else { return }
        voiceModeOn = next
        inlineNotice = ChatFailure.none
        publishComposer()
    }

    func playVoice(rowId: String) {
        let row = rows.entry(for: rowId).row
        guard row.canPlayVoice else { return }
        onCommand?(ChatCommandRequest.make(ChatCommandKind.playVoice, rowId: rowId, messageId: row.serverId,
                                           text: row.plainText, userId: row.senderId))
    }

    func stopVoice() {
        if let onCommand = onCommand { onCommand(ChatCommandRequest.make(ChatCommandKind.stopVoice)) }
    }

    func retryAssistant(rowId: String) {
        let entry = rows.entry(for: rowId)
        guard let model = entry.assistant, model.canRetry else { return }
        let resume: () -> Void = { [weak self] in
            self?.retryAssistant(rowId: rowId)
        }
        guard roomAI.hasKey(for: RoomAIUse.assistant, host: AIConsentHost.chat, carryOn: resume),
              aiConsent.allowsAssistant(host: AIConsentHost.chat, key: "retry:" + rowId, proceed: resume) else { return }
        onCommand?(ChatCommandRequest.make(ChatCommandKind.retryAssistant, rowId: rowId, messageId: entry.row.serverId))
    }

    func setCameraLine(_ shows: Bool) {
        if showsCameraLine != shows { showsCameraLine = shows }
    }

    func setPrivateTo(userId: String) {
        if !userId.isEmpty && !inputs.privateEnabled { return }
        if userId == privateToUserId { return }
        if !userId.isEmpty { voiceModeOn = false }
        privateToUserId = userId
        inlineNotice = ChatFailure.none
        publishComposer()
    }

    func clearInlineNotice() {
        guard inlineNotice != ChatFailure.none else { return }
        inlineNotice = ChatFailure.none
        publishComposer()
    }

    func hideSender(userId: String) {
        guard !userId.isEmpty, !isLocal(userId), userId != ConclaveAssistantChatIdentity.userId else { return }
        if isSenderHidden(userId) { return }
        hiddenSenderIds.append(userId)
        hiddenSenderNames[userId] = senderName(userId)
        hiddenSenderTimes[userId] = now()
        if isSenderHidden(privateToUserId) { privateToUserId = "" }
        onCommand?(ChatCommandRequest.make(ChatCommandKind.hideSender, userId: userId))
        rebuildRows(previousRowIds: currentTimeline.rowIds)
        publishComposer()
    }

    func showSender(userId: String) {
        guard let hiddenId = hiddenSenderId(for: userId) else { return }
        var kept: [String] = []
        for id in hiddenSenderIds {
            if id != hiddenId { kept.append(id) }
        }
        hiddenSenderIds = kept
        hiddenSenderNames.removeValue(forKey: hiddenId)
        hiddenSenderTimes.removeValue(forKey: hiddenId)
        onCommand?(ChatCommandRequest.make(ChatCommandKind.showSender, userId: userId))

        suppressesNewRowTracking = true
        rebuildRows(previousRowIds: currentTimeline.rowIds)
        suppressesNewRowTracking = false
    }

    func reportMessage(rowId: String) {
        let row = rows.entry(for: rowId).row
        guard row.canReport else { return }
        let target = row.kind == ChatRowKind.assistant
            ? ReportTarget.assistantMessage(messageId: row.serverId, name: row.senderName)
            : ReportTarget.message(messageId: row.serverId, senderId: row.senderId, senderName: row.senderName)
        report.present(target, host: ReportHost.chat)
    }

    func isSenderHidden(_ userId: String) -> Bool {
        hiddenSenderId(for: userId) != nil
    }

    private func hiddenSenderId(for userId: String) -> String? {
        if hiddenSenderIds.isEmpty { return nil }
        let person = ChatComposerPolicy.baseUserId(userId)
        return hiddenSenderIds.first(where: { ChatComposerPolicy.baseUserId($0) == person })
    }

    func copyText(rowId: String) -> String {
        rows.entry(for: rowId).row.plainText
    }

    func linkText(rowId: String) -> String {
        rows.entry(for: rowId).row.firstLinkURL
    }

    func noteCopied() {
        postAnnouncement(kind: "copied", name: "", text: "", count: 0)
    }

    func jumpTo(messageId: String) {
        let rowId = rows.rowId(forMessageId: messageId)
        guard !rowId.isEmpty else { return }
        focusId = rowId
        focusRequest += 1
        publishTimeline(force: true)
    }

    private func flushDeferredRows() {
        guard hasDeferredRows else { return }
        rebuildRows(previousRowIds: currentTimeline.rowIds)
    }

    private func trackUnreadWhileClosed() {
        var known: Set<String> = []
        for id in currentTimeline.rowIds { known.insert(id) }
        var firstArrivedId = ""
        var firstArrivedAtMillis = 0.0
        for message in inputs.messages {
            let rowId = rowIdFor(message)
            if message.isOwn && !message.isAssistant { continue }
            if isSenderHidden(message.senderId) { continue }
            if known.contains(rowId) || closedSeenRowIds.contains(rowId) { continue }
            closedSeenRowIds.insert(rowId)
            if message.isHistory || message.isOwn { continue }
            if message.isAssistant {
                let state = AssistantRowPolicy.state(input: message.assistant, content: message.content)
                if message.content.isEmpty || state == AssistantRowState.error || state == AssistantRowState.needsKey { continue }
            }
            if firstArrivedId.isEmpty || message.timestampMillis < firstArrivedAtMillis {
                firstArrivedId = rowId
                firstArrivedAtMillis = message.timestampMillis
            }
            pendingUnreadCount += 1
        }
        if pendingFirstUnreadId.isEmpty { pendingFirstUnreadId = firstArrivedId }
    }

    private func rebuildRows(previousRowIds: [String]) {
        let catchesUp = hasDeferredRows
        hasDeferredRows = false
        closedSeenRowIds = []
        let tracksNewRows = !suppressesNewRowTracking
        if catchesUp { suppressesNewRowTracking = true }
        rebuildRowsNow(previousRowIds: previousRowIds)
        suppressesNewRowTracking = !tracksNewRows
        let dropsReply = !replyRowId.isEmpty && !rowStore.hasEntry(replyRowId)
        if dropsReply { replyRowId = "" }
        if catchesUp || dropsReply { publishComposer() }
    }

    private var replyTarget: ChatRowModel? {
        guard !replyRowId.isEmpty, rowStore.hasEntry(replyRowId) else { return nil }
        return rowStore.entry(for: replyRowId).row
    }

    private func rebuildRowsNow(previousRowIds: [String]) {
        rebuildCount += 1
        let messages = inputs.messages
        var items: [ChatTimelineItem] = []
        var sequence = 0
        var messageIndex = 0
        while messageIndex < messages.count {
            let message = messages[messageIndex]
            let hidden = !message.isOwn && isSenderHidden(message.senderId)
            if !hidden {
                items.append(ChatTimelineItem(source: 0, index: messageIndex, timestampMillis: message.timestampMillis, sequence: sequence))
            }
            sequence += 1
            messageIndex += 1
        }
        var localIndex = 0
        while localIndex < inputs.localRows.count {
            items.append(ChatTimelineItem(source: 1, index: localIndex, timestampMillis: inputs.localRows[localIndex].timestampMillis,
                                          sequence: sequence))
            sequence += 1
            localIndex += 1
        }
        var hiddenIndex = 0
        while hiddenIndex < hiddenSenderIds.count {
            let userId = hiddenSenderIds[hiddenIndex]
            items.append(ChatTimelineItem(source: 2, index: hiddenIndex, timestampMillis: hiddenSenderTimes[userId] ?? now(),
                                          sequence: sequence))
            sequence += 1
            hiddenIndex += 1
        }
        items.sort { left, right in
            if left.timestampMillis != right.timestampMillis { return left.timestampMillis < right.timestampMillis }
            return left.sequence < right.sequence
        }

        var messageToRow: [String: String] = [:]
        for message in messages {
            let rowId = rowIdFor(message)
            messageToRow[message.id] = rowId
            if !message.clientId.isEmpty { messageToRow[message.clientId] = rowId }
        }

        let tokens = knownMentionTokens()
        let youToken = ChatMentionPolicy.normalizedToken(inputs.localName)
        let tokenSignature = tokens.joined(separator: ",") + "|" + youToken
        let todayKey = ChatDayPolicy.dayKey(millis: now())

        var built: [ChatRowModel] = []
        var builtMessageIds: [[String]] = []

        var builtAssistants: [AssistantRowModel?] = []
        var lastDayKey = -1
        var previousForGrouping: ChatRowModel? = nil
        for item in items {
            let dayKey = ChatDayPolicy.dayKey(millis: item.timestampMillis)
            if dayKey != lastDayKey {
                if lastDayKey != -1 || dayKey != todayKey {
                    built.append(ChatRowModel(id: "day:" + String(dayKey), kind: ChatRowKind.daySeparator,
                                              timestampMillis: item.timestampMillis))
                    builtMessageIds.append([String]())
                    builtAssistants.append(nil)
                    previousForGrouping = nil
                }
                lastDayKey = dayKey
            }
            if item.source == 0 {
                let message = messages[item.index]
                let rowId = rowIdFor(message)
                if !firstUnreadId.isEmpty && rowId == firstUnreadId {
                    built.append(ChatRowModel(id: "unread", kind: ChatRowKind.unreadDivider, timestampMillis: item.timestampMillis))
                    builtMessageIds.append([String]())
                    builtAssistants.append(nil)
                    previousForGrouping = nil
                }
                let assistantModel: AssistantRowModel? = message.isAssistant ? assistantRowModel(message, rowId: rowId) : nil
                let draft = messageRow(message, rowId: rowId, assistant: assistantModel, isGroupStart: true, isGroupEnd: true,
                                       messageToRow: messageToRow, tokens: tokens, youToken: youToken,
                                       tokenSignature: tokenSignature)
                let groups = ChatRowGroupingPolicy.groupsWithPrevious(previous: previousForGrouping, current: draft)
                if groups {

                    let lastIndex = built.count - 1
                    built[lastIndex] = messageRowCopy(built[lastIndex], isGroupStart: built[lastIndex].isGroupStart, isGroupEnd: false)
                }
                let row = groups ? messageRowCopy(draft, isGroupStart: false, isGroupEnd: true) : draft
                built.append(row)
                var ids = [message.id]
                if !message.clientId.isEmpty { ids.append(message.clientId) }
                builtMessageIds.append(ids)
                builtAssistants.append(assistantModel)
                previousForGrouping = row
            } else if item.source == 1 {
                let local = inputs.localRows[item.index]
                built.append(ChatRowModel(id: "local:" + local.id, kind: ChatRowKind.system, timestampMillis: local.timestampMillis,
                                          spans: [ChatSpan(kind: ChatSpanKind.text, text: local.text, url: "")],
                                          plainText: local.text,
                                          systemTone: local.isError ? ChatSystemTone.error : ChatSystemTone.info,
                                          notice: local.notice))
                builtMessageIds.append([String]())
                builtAssistants.append(nil)
                previousForGrouping = nil
            } else {
                let userId = hiddenSenderIds[item.index]
                let name = hiddenSenderNames[userId] ?? displayName(userId)
                built.append(ChatRowModel(id: "hidden:" + userId, kind: ChatRowKind.system, senderId: userId, senderName: name,
                                          timestampMillis: item.timestampMillis, plainText: name, notice: ChatNotice.senderHidden,
                                          noticeArgument: name))
                builtMessageIds.append([String]())
                builtAssistants.append(nil)
                previousForGrouping = nil
            }
        }

        var rowIds: [String] = []
        var kinds: [ChatRowKind] = []
        var completedAnswer: ChatRowModel? = nil
        var builtIndex = 0
        while builtIndex < built.count {
            let row = built[builtIndex]
            let assistantModel = builtAssistants[builtIndex]

            if let model = assistantModel, model.state == AssistantRowState.done, rowStore.hasEntry(row.id),
               let previous = rowStore.entry(for: row.id).assistant,
               previous.state == AssistantRowState.thinking || previous.state == AssistantRowState.streaming {
                completedAnswer = row
            }
            let changed = rowStore.upsert(row, messageIds: builtMessageIds[builtIndex], assistant: assistantModel)
            if changed && builtIndex == built.count - 1, let model = assistantModel {
                noteTailGrowth(model.state)
            }
            rowIds.append(row.id)
            kinds.append(row.kind)
            builtIndex += 1
        }
        rowStore.retain(rowIds: rowIds)
        trimCaches(messages: messages)
        trackNewRows(built: built, previousRowIds: previousRowIds, messages: messages)
        if let answer = completedAnswer, isShown, hasTimeline, !suppressesNewRowTracking {
            let sentence = AssistantRowPolicy.firstSentence(answer.plainText)
            if !sentence.isEmpty {
                postAnnouncement(kind: "assistantAnswered", name: answer.senderName, text: sentence, count: 1)
                lastAnnouncementMillis = now()
            }
        }
        scheduleSlowTasks(messages: messages)
        let last = built.last
        let next = ChatTimelineSnapshot(
            revision: timelineRevision,
            rowIds: rowIds,
            rowKinds: kinds,
            newestId: last?.id ?? "",
            newestIsOwn: last?.isOwn ?? false,
            newestIsRemoteMessage: (last?.isMessage ?? false) && !(last?.isOwn ?? true),
            firstUnreadId: firstUnreadId,
            focusId: focusId,
            focusRequest: focusRequest,
            isEmpty: rowIds.isEmpty
        )
        publishTimeline(next)

        publishPlayback()
    }

    private func messageRow(_ message: ChatMessageInput, rowId: String, assistant: AssistantRowModel?, isGroupStart: Bool,
                            isGroupEnd: Bool, messageToRow: [String: String], tokens: [String], youToken: String,
                            tokenSignature: String) -> ChatRowModel {
        let kind = rowKind(message)
        var body = message.content

        let assistantDone = assistant?.state == AssistantRowState.done
        if kind == ChatRowKind.assistant && (assistant?.showsError ?? false) {
            body = ""
        }
        if kind == ChatRowKind.action {
            body = ChatMessageContentPolicy.fullActionText(from: message.content) ?? message.content
        } else if kind == ChatRowKind.photo {
            body = message.content == message.imageFileName ? "" : message.content
        } else if kind == ChatRowKind.gif {
            body = message.gifTitle.isEmpty ? message.content : message.gifTitle
        } else if kind == ChatRowKind.voice {
            body = VoiceMessageText.spokenText(normalizedContent: message.content)
        } else if kind == ChatRowKind.text && !message.isTts {
            body = cachedEmojiBody(rowId: rowId, content: body)
        }
        let spans = kind == ChatRowKind.assistant && !assistantDone ? []
            : cachedSpans(rowId: rowId, body: body, kind: kind, tokens: tokens, youToken: youToken, signature: tokenSignature)
        let privacy: ChatPrivacy = message.isDirect ? (message.isOwn ? ChatPrivacy.privateSent : ChatPrivacy.privateReceived)
            : ChatPrivacy.everyone
        var privateName = ""
        if privacy == ChatPrivacy.privateSent {
            privateName = message.dmTargetName.isEmpty ? displayName(message.dmTargetUserId) : message.dmTargetName
        } else if privacy == ChatPrivacy.privateReceived {
            privateName = message.senderName
        }
        let gate = inputs.gate
        let writable = gate == ChatSendGate.allowed
        let serverId = message.serverId
        let delivered = message.delivery == ChatDelivery.delivered
        var delivery = message.delivery
        if delivery == ChatDelivery.sending && slowRowIds[rowId] == true {
            delivery = ChatDelivery.sendingSlow
        }
        let chips = ChatReactionRules.chips(message.reactions) { userId in
            self.isLocal(userId) ? "" : self.displayName(userId)
        }
        let firstLink = ChatMentionPolicy.firstLink(spans)

        let assistantSettled = kind != ChatRowKind.assistant || assistantDone
        let canReply = writable && delivered && !serverId.isEmpty && kind != ChatRowKind.action && assistantSettled
        let canReact = kind != ChatRowKind.action && delivered && assistantSettled
            && ChatReactionRules.canReact(serverId: serverId, isDirect: message.isDirect, gate: gate,
                                          reactionsEnabled: inputs.reactionsEnabled, isHost: inputs.isHost)
        let canMessagePrivately = writable && !message.isOwn && !message.isAssistant && inputs.privateEnabled
            && kind != ChatRowKind.action && isPresent(message.senderId)
        var canJump = false
        if let reply = message.reply {
            canJump = messageToRow[reply.messageId] != nil
        }
        let senderName = message.isOwn ? inputs.localName : message.senderName

        var embedURLs: [String] = []
        if kind == ChatRowKind.text && !message.suppressEmbeds {
            var isLoading = false
            for url in cachedEmbedURLs(rowId: rowId, body: body) {
                let entry = embeds.request(url)
                if entry.phase == ChatEmbedPhase.loading { isLoading = true }
                if entry.phase == ChatEmbedPhase.ready { embedURLs.append(url) }
            }
            if isLoading { embedURLs = [] }
        }
        return ChatRowModel(
            id: rowId,
            serverId: serverId,
            kind: kind,
            senderId: message.senderId,
            senderName: senderName,
            avatarSeed: senderName + ":" + message.senderId,
            isOwn: message.isOwn,
            isGroupStart: isGroupStart,
            isGroupEnd: isGroupEnd,
            timestampMillis: message.timestampMillis,
            spans: spans,
            plainText: body,
            privacy: privacy,
            privateName: privateName,
            reply: message.reply,
            photoURL: message.imageURL,
            photoCaptionIsEmpty: kind == ChatRowKind.photo ? body.isEmpty : true,
            gifURL: message.gifURL,
            gifPreviewURL: message.gifPreviewURL,
            gifVideoURL: message.gifVideoURL,
            gifKind: ChatGifKind(rawValue: message.gifKind) ?? ChatGifKind.gif,
            gifAspect: gifAspect(width: message.gifWidth, height: message.gifHeight),
            gifTitle: message.gifTitle,
            embedURLs: embedURLs,
            reactions: chips,
            delivery: delivery,
            failure: message.failure,
            failureServerText: message.failureServerText,
            systemTone: ChatSystemTone.info,
            notice: ChatNotice.none,
            noticeArgument: "",
            firstLinkURL: firstLink,
            canReply: canReply,
            canReact: canReact,
            canMessagePrivately: canMessagePrivately,
            canCopy: !body.isEmpty,
            canCopyLink: !firstLink.isEmpty,
            canRetry: message.delivery == ChatDelivery.failed && message.isRetryable,
            canDelete: message.delivery == ChatDelivery.failed,
            canReport: !message.isOwn && !serverId.isEmpty && (message.isAssistant ? assistantDone && message.assistant?.isPrivate != true : !message.senderId.isEmpty),
            canPlayVoice: VoiceMessagePolicy.canPlay(kind: kind, voiceEnabled: inputs.voiceEnabled, text: body),
            isAtReactionCap: chips.count >= ChatReactionRules.maxDistinctPerMessage,
            canHideSender: !message.isOwn && !message.isAssistant && !message.senderId.isEmpty && kind != ChatRowKind.action,
            canJumpToReply: canJump,
            canRetryPhotoLoad: false
        )
    }

    private func messageRowCopy(_ row: ChatRowModel, isGroupStart: Bool, isGroupEnd: Bool) -> ChatRowModel {
        ChatRowModel(
            id: row.id, serverId: row.serverId, kind: row.kind, senderId: row.senderId, senderName: row.senderName,
            avatarSeed: row.avatarSeed, isOwn: row.isOwn, isGroupStart: isGroupStart, isGroupEnd: isGroupEnd,
            timestampMillis: row.timestampMillis, spans: row.spans, plainText: row.plainText, privacy: row.privacy,
            privateName: row.privateName, reply: row.reply, photoURL: row.photoURL, photoCaptionIsEmpty: row.photoCaptionIsEmpty,
            gifURL: row.gifURL, gifPreviewURL: row.gifPreviewURL, gifVideoURL: row.gifVideoURL, gifKind: row.gifKind,
            gifAspect: row.gifAspect, gifTitle: row.gifTitle, embedURLs: row.embedURLs, reactions: row.reactions,
            delivery: row.delivery, failure: row.failure, failureServerText: row.failureServerText, systemTone: row.systemTone,
            notice: row.notice, noticeArgument: row.noticeArgument, firstLinkURL: row.firstLinkURL, canReply: row.canReply,
            canReact: row.canReact, canMessagePrivately: row.canMessagePrivately, canCopy: row.canCopy,
            canCopyLink: row.canCopyLink, canRetry: row.canRetry, canDelete: row.canDelete, canReport: row.canReport,
            canPlayVoice: row.canPlayVoice, isAtReactionCap: row.isAtReactionCap, canHideSender: row.canHideSender,
            canJumpToReply: row.canJumpToReply, canRetryPhotoLoad: row.canRetryPhotoLoad
        )
    }

    private func rowKind(_ message: ChatMessageInput) -> ChatRowKind {
        if message.isAssistant { return ChatRowKind.assistant }
        if !message.imageURL.isEmpty { return ChatRowKind.photo }
        if !message.gifURL.isEmpty { return ChatRowKind.gif }
        if VoiceMessagePolicy.isVoiceRow(isTts: message.isTts, isAssistant: message.isAssistant, hasImage: !message.imageURL.isEmpty,
                                         hasGif: !message.gifURL.isEmpty, isDirect: message.isDirect) {
            return ChatRowKind.voice
        }
        if ChatMessageContentPolicy.fullActionText(from: message.content) != nil { return ChatRowKind.action }
        return ChatRowKind.text
    }

    private func gifAspect(width: Double, height: Double) -> Double {
        if width <= 0 || height <= 0 { return 1.0 }
        let aspect = width / height
        return min(1.8, max(0.6, aspect))
    }

    private func cachedEmojiBody(rowId: String, content: String) -> String {
        if emojiBodySource[rowId] == content, let cached = emojiBodyCache[rowId] {
            return cached
        }
        let replaced = EmojiShortcodes.replaceInMessage(content)
        emojiParseCount += 1
        emojiBodySource[rowId] = content
        emojiBodyCache[rowId] = replaced
        return replaced
    }

    private func cachedSpans(rowId: String, body: String, kind: ChatRowKind, tokens: [String], youToken: String,
                             signature: String) -> [ChatSpan] {
        let key = kind.rawValue + "|" + signature + "|" + body
        if spansSignature[rowId] == key, let cached = spansCache[rowId] {
            return cached
        }
        var spans: [ChatSpan]
        if body.isEmpty {
            spans = []
        } else if kind == ChatRowKind.assistant {

            spans = ChatLinkifyPolicy.spans(body)
        } else {
            spans = ChatMentionPolicy.applyMentions(ChatLinkifyPolicy.spans(body), knownTokens: tokens, youToken: youToken)
        }
        spansCache[rowId] = spans
        spansSignature[rowId] = key
        return spans
    }

    private func cachedEmbedURLs(rowId: String, body: String) -> [String] {
        if embedSourceCache[rowId] == body, let cached = embedURLCache[rowId] {
            return cached
        }
        let urls = LinkEmbedPolicy.embedURLs(body)
        embedURLCache[rowId] = urls
        embedSourceCache[rowId] = body
        return urls
    }

    private func embedDidResolve() {
        guard hasBuilt else { return }
        if !isOpen && hasTimeline {
            hasDeferredRows = true
            return
        }
        rebuildRows(previousRowIds: currentTimeline.rowIds)
    }

    private func trimCaches(messages: [ChatMessageInput]) {
        var live: [String: Bool] = [:]
        for message in messages {
            live[rowIdFor(message)] = true
        }
        var stale: [String] = []
        for key in spansCache.keys {
            if live[key] == nil { stale.append(key) }
        }
        for key in stale {
            spansCache.removeValue(forKey: key)
            spansSignature.removeValue(forKey: key)
        }
        var staleEmoji: [String] = []
        for key in emojiBodyCache.keys {
            if live[key] == nil { staleEmoji.append(key) }
        }
        for key in staleEmoji {
            emojiBodyCache.removeValue(forKey: key)
            emojiBodySource.removeValue(forKey: key)
        }
        var staleEmbeds: [String] = []
        for key in embedURLCache.keys {
            if live[key] == nil { staleEmbeds.append(key) }
        }
        for key in staleEmbeds {
            embedURLCache.removeValue(forKey: key)
            embedSourceCache.removeValue(forKey: key)
        }
        var staleMarkdown: [String] = []
        for key in markdownStates.keys {
            if live[key] == nil { staleMarkdown.append(key) }
        }
        for key in staleMarkdown {
            markdownStates.removeValue(forKey: key)
        }
    }

    private func assistantRowModel(_ message: ChatMessageInput, rowId: String) -> AssistantRowModel {
        let input = message.assistant
        let state = AssistantRowPolicy.state(input: input, content: message.content)
        let showsError = state == AssistantRowState.error || state == AssistantRowState.needsKey
        let errorKind = showsError ? AssistantRowPolicy.errorKind(input: input, content: message.content) : AssistantErrorKind.none
        var blocks: [StreamingMarkdownBlock] = []
        if state == AssistantRowState.streaming || state == AssistantRowState.done {
            blocks = markdownBlocks(rowId: rowId, markdown: message.content, isStreaming: state == AssistantRowState.streaming)
        } else {
            markdownStates.removeValue(forKey: rowId)
        }
        let isAsker = input?.isAsker ?? false
        var tasks: [AssistantTask] = []
        if let input = input {
            tasks = AssistantTaskPolicy.listed(input.tasks)
        }
        return AssistantRowModel(
            state: state,
            isAsker: isAsker,
            reasoning: input?.reasoning ?? "",
            reasoningDone: input?.reasoningDone ?? true,
            thoughtSeconds: input?.thoughtSeconds ?? 0,
            tasks: tasks,
            blocks: blocks,
            approval: nil,
            errorKind: errorKind,
            canRetry: AssistantRowPolicy.canRetry(isAsker: isAsker, state: state, errorKind: errorKind)
        )
    }

    private func markdownBlocks(rowId: String, markdown: String, isStreaming: Bool) -> [StreamingMarkdownBlock] {
        if let existing = markdownStates[rowId] {
            existing.update(markdown: markdown, isStreaming: isStreaming)
            return existing.blocks
        }
        let created = StreamingMarkdownRenderState(markdown: markdown, isStreaming: isStreaming)
        markdownStates[rowId] = created
        return created.blocks
    }

    private func noteTailGrowth(_ state: AssistantRowState) {
        let time = now()
        let isLive = state == AssistantRowState.thinking || state == AssistantRowState.streaming
        if isLive && time - lastTailGrowthMillis < ChatPresenter.tailGrowthIntervalMillis { return }
        lastTailGrowthMillis = time
        tailGrowth += 1
    }

    private func trackNewRows(built: [ChatRowModel], previousRowIds: [String], messages: [ChatMessageInput]) {
        var previous: [String: Bool] = [:]
        for id in previousRowIds {
            previous[id] = true
        }
        var historyRows: [String: Bool] = [:]
        for message in messages {
            if message.isHistory { historyRows[rowIdFor(message)] = true }
        }
        var fresh: [ChatRowModel] = []
        for row in built {
            if previous[row.id] != nil { continue }
            if !row.isMessage || row.isOwn { continue }
            if historyRows[row.id] == true { continue }
            if row.kind == ChatRowKind.assistant && row.plainText.isEmpty { continue }

            if row.kind == ChatRowKind.assistant && isShown { continue }
            fresh.append(row)
        }
        guard hasTimeline else {
            hasTimeline = true
            return
        }
        if fresh.isEmpty || suppressesNewRowTracking { return }
        if isShown {
            let first = fresh[0]
            postNewMessageAnnouncement(name: first.senderName, text: first.plainText, count: fresh.count)
        } else {
            if pendingFirstUnreadId.isEmpty { pendingFirstUnreadId = fresh[0].id }
            pendingUnreadCount += fresh.count
        }
    }

    private func postNewMessageAnnouncement(name: String, text: String, count: Int) {
        let time = now()
        if let current = announcement, time - lastAnnouncementMillis < ChatPresenter.announcementCoalesceMillis,
           current.kind == "newMessage" || current.kind == "newMessages" {
            postAnnouncement(kind: "newMessages", name: "", text: "", count: current.count + count)
        } else if count > 1 {
            postAnnouncement(kind: "newMessages", name: "", text: "", count: count)
        } else {
            postAnnouncement(kind: "newMessage", name: name, text: text, count: 1)
        }
        lastAnnouncementMillis = time
    }

    private func postAnnouncement(kind: String, name: String, text: String, count: Int) {
        announcementId += 1
        announcement = ChatAnnouncement(id: announcementId, kind: kind, name: name, text: text, count: count)
    }

    private func scheduleSlowTasks(messages: [ChatMessageInput]) {
        var sending: [String: Bool] = [:]
        for message in messages {
            if message.delivery == ChatDelivery.sending { sending[rowIdFor(message)] = true }
        }
        var finished: [String] = []
        for key in slowTasks.keys {
            if sending[key] == nil { finished.append(key) }
        }
        for key in finished {
            slowTasks[key]?.cancel()
            slowTasks.removeValue(forKey: key)
        }
        var settled: [String] = []
        for key in slowRowIds.keys {
            if sending[key] == nil { settled.append(key) }
        }
        for key in settled {
            slowRowIds.removeValue(forKey: key)
        }
        for rowId in sending.keys {
            if slowTasks[rowId] != nil || slowRowIds[rowId] == true { continue }
            slowTasksStarted += 1
            let wait = sleep
            slowTasks[rowId] = Task { @MainActor [weak self] in
                await wait(ChatPresenter.slowSendMillis)
                if Task.isCancelled { return }
                guard let self = self else { return }
                self.markSlow(rowId: rowId)
            }
        }
    }

    func markSlow(rowId: String) {
        slowTasks.removeValue(forKey: rowId)
        guard slowRowIds[rowId] == nil else { return }
        var stillSending = false
        for message in inputs.messages {
            if rowIdFor(message) == rowId && message.delivery == ChatDelivery.sending { stillSending = true }
        }
        guard stillSending else { return }
        slowRowIds[rowId] = true
        if !isOpen && hasTimeline {
            hasDeferredRows = true
            return
        }
        rebuildRows(previousRowIds: currentTimeline.rowIds)
    }

    private var currentGateLine: ChatSendGate {
        ChatSendGate(rawValue: DelayedStatusPolicy.visible(gateLineStatus)) ?? ChatSendGate.allowed
    }

    var hasGateLineTask: Bool {
        gateLineTask != nil
    }

    private func stepGateLine(isFirstApply: Bool, at time: Double) {
        let gate = inputs.gate
        let value = ChatGateLinePolicy.statusValue(gate)
        let immediate = isFirstApply || ChatGateLinePolicy.isImmediate(gate)

        let wasDrawn = isFirstApply ? false : ChatGateLinePolicy.showsLine(currentGateLine)
        gateLineStatus = DelayedStatusPolicy.step(gateLineStatus, value: value, isImmediate: immediate, now: time)
        if !wasDrawn && ChatGateLinePolicy.showsLine(currentGateLine) {
            gateLineShowCount += 1
        }
        scheduleGateLineTask(value: value, at: time)
    }

    private func scheduleGateLineTask(value: String, at time: Double) {
        let wake = DelayedStatusPolicy.wakeDeadline(gateLineStatus, value: value, now: time)
        if wake >= 0 && wake == gateLineTaskDeadline && gateLineTask != nil { return }
        gateLineTask?.cancel()
        gateLineTask = nil
        gateLineTaskDeadline = -1.0
        guard wake >= 0 else { return }
        gateLineTaskDeadline = wake
        gateLineTasksStarted += 1
        let wait = sleep
        let delay = max(0.0, wake - time)
        gateLineTask = Task { @MainActor [weak self] in
            await wait(delay)
            if Task.isCancelled { return }
            guard let self = self else { return }
            self.gateLineTask = nil
            self.gateLineDeadlineDidPass()
        }
    }

    func gateLineDeadlineDidPass() {
        let deadline = gateLineStatus.deadline
        gateLineTask?.cancel()
        gateLineTask = nil
        gateLineTaskDeadline = -1.0
        stepGateLine(isFirstApply: false, at: max(now(), deadline))
        publishComposer()
    }

    private func publishTimeline(_ next: ChatTimelineSnapshot) {
        let current = currentTimeline
        let same = current.rowIds == next.rowIds && current.rowKinds == next.rowKinds && current.newestId == next.newestId
            && current.newestIsOwn == next.newestIsOwn && current.newestIsRemoteMessage == next.newestIsRemoteMessage
            && current.firstUnreadId == next.firstUnreadId && current.focusId == next.focusId
            && current.focusRequest == next.focusRequest && current.isEmpty == next.isEmpty
        if same { return }
        timelineRevision += 1
        timelinePublishCount += 1
        currentTimeline = ChatTimelineSnapshot(revision: timelineRevision, rowIds: next.rowIds, rowKinds: next.rowKinds,
                                        newestId: next.newestId, newestIsOwn: next.newestIsOwn,
                                        newestIsRemoteMessage: next.newestIsRemoteMessage, firstUnreadId: next.firstUnreadId,
                                        focusId: next.focusId, focusRequest: next.focusRequest, isEmpty: next.isEmpty)
    }

    private func publishTimeline(force: Bool) {
        let current = currentTimeline
        publishTimeline(ChatTimelineSnapshot(revision: current.revision, rowIds: current.rowIds, rowKinds: current.rowKinds,
                                             newestId: current.newestId, newestIsOwn: current.newestIsOwn,
                                             newestIsRemoteMessage: current.newestIsRemoteMessage,
                                             firstUnreadId: firstUnreadId, focusId: focusId, focusRequest: focusRequest,
                                             isEmpty: current.isEmpty))
    }

    private func publishPanel() {
        let next = ChatPanelSnapshot(revision: panelRevision, isLocked: inputs.isLocked, isHost: inputs.isHost, gate: inputs.gate,
                                     reactionsEnabled: inputs.reactionsEnabled, hasHistory: !inputs.messages.isEmpty)
        let current = panel
        if current.isLocked == next.isLocked && current.isHost == next.isHost && current.gate == next.gate
            && current.reactionsEnabled == next.reactionsEnabled && current.hasHistory == next.hasHistory {
            return
        }
        panelRevision += 1
        panel = ChatPanelSnapshot(revision: panelRevision, isLocked: next.isLocked, isHost: next.isHost, gate: next.gate,
                                  reactionsEnabled: next.reactionsEnabled, hasHistory: next.hasHistory)
    }

    private func setInlineNotice(_ failure: ChatFailure) {
        inlineNotice = failure
        publishComposer()
    }

    private func publishPlayback() {
        let rowId = inputs.activeTtsMessageId.isEmpty ? "" : rowStore.rowId(forMessageId: inputs.activeTtsMessageId)
        if playback.activeVoiceRowId == rowId { return }
        playback = ChatPlaybackSnapshot(activeVoiceRowId: rowId)
    }

    private func publishComposer() {
        let recipients = recipientList()
        var privateTo: ChatRecipient? = nil
        if !privateToUserId.isEmpty && inputs.privateEnabled {
            for recipient in recipients {
                if recipient.userId == privateToUserId { privateTo = recipient }
            }
            if privateTo == nil {
                let name = displayName(privateToUserId)
                privateTo = ChatRecipient(userId: privateToUserId, name: name, avatarSeed: name + ":" + privateToUserId)
            }
        }
        var reply: ChatReplyRef? = nil
        if let row = replyTarget {
            var media = ""
            if row.kind == ChatRowKind.photo { media = "photo" }
            if row.kind == ChatRowKind.gif { media = "gif" }
            reply = ChatReplyRef(messageId: row.serverId, authorName: row.senderName, isAuthorYou: row.isOwn,
                                 preview: ChatPresenter.previewText(row.plainText), media: media,
                                 isPrivate: row.privacy != ChatPrivacy.everyone)
        }
        let next = ChatComposerSnapshot(
            revision: composerRevision,
            gate: inputs.gate,
            gateLine: currentGateLine,
            isHost: inputs.isHost,
            isLockedForOthers: inputs.isLocked && inputs.isHost,
            privateTo: privateTo,
            recipients: inputs.privateEnabled ? recipients : [],
            privateEnabled: inputs.privateEnabled,
            photosEnabled: inputs.photosEnabled,
            voiceEnabled: inputs.voiceEnabled,
            reply: reply,
            attachment: localAttachment ?? inputs.attachment,
            isVoiceMode: voiceModeOn && inputs.voiceEnabled && privateTo == nil,
            voiceKind: inputs.voiceKind,
            textLimit: ChatComposerPolicy.textLimit,
            voiceLimit: ChatComposerPolicy.voiceLimit,
            assistant: inputs.assistant,
            mentionOptions: mentionOptions(recipients: recipients),
            commandRows: ChatComposerPolicy.commandRows(privateEnabled: inputs.privateEnabled, voiceEnabled: inputs.voiceEnabled,
                                                        isPrivateMode: privateTo != nil),
            inlineNotice: inlineNotice,
            draftKey: ChatComposerPolicy.draftKey(roomId: inputs.roomId, privateToUserId: privateTo?.userId ?? ""),
            attachKinds: ChatComposerPolicy.attachKinds
        )
        let current = composer
        let same = current.gate == next.gate && current.gateLine == next.gateLine && current.isHost == next.isHost
            && current.isLockedForOthers == next.isLockedForOthers
            && current.privateTo == next.privateTo && current.recipients == next.recipients
            && current.privateEnabled == next.privateEnabled && current.photosEnabled == next.photosEnabled
            && current.voiceEnabled == next.voiceEnabled && current.reply == next.reply && current.attachment == next.attachment
            && current.isVoiceMode == next.isVoiceMode && current.voiceKind == next.voiceKind && current.assistant == next.assistant
            && current.mentionOptions == next.mentionOptions && current.commandRows == next.commandRows
            && current.inlineNotice == next.inlineNotice && current.draftKey == next.draftKey
            && current.attachKinds == next.attachKinds
        if same { return }
        composerRevision += 1
        composerPublishCount += 1
        composer = ChatComposerSnapshot(
            revision: composerRevision, gate: next.gate, gateLine: next.gateLine, isHost: next.isHost,
            isLockedForOthers: next.isLockedForOthers,
            privateTo: next.privateTo, recipients: next.recipients, privateEnabled: next.privateEnabled,
            photosEnabled: next.photosEnabled, voiceEnabled: next.voiceEnabled, reply: next.reply, attachment: next.attachment,
            isVoiceMode: next.isVoiceMode, voiceKind: next.voiceKind, textLimit: next.textLimit, voiceLimit: next.voiceLimit,
            assistant: next.assistant, mentionOptions: next.mentionOptions, commandRows: next.commandRows,
            inlineNotice: next.inlineNotice, draftKey: next.draftKey, attachKinds: next.attachKinds
        )
    }

    private func rowIdFor(_ message: ChatMessageInput) -> String {
        if !message.clientId.isEmpty {
            if !message.id.isEmpty && message.id != message.clientId {
                serverToClientRowId[message.id] = message.clientId
            }
            return message.clientId
        }
        if let remembered = serverToClientRowId[message.id] { return remembered }
        return message.id
    }

    private func isLocal(_ userId: String) -> Bool {
        if userId.isEmpty { return false }
        if userId == inputs.localUserId { return true }
        return ChatComposerPolicy.baseUserId(userId) == ChatComposerPolicy.baseUserId(inputs.localUserId)
            && !inputs.localUserId.isEmpty
    }

    private func isPresent(_ userId: String) -> Bool {
        for entry in inputs.roster {
            if entry.userId == userId { return entry.isPresent }
        }
        return false
    }

    private func senderName(_ userId: String) -> String {
        for message in inputs.messages {
            if message.senderId == userId && !message.senderName.isEmpty { return message.senderName }
        }
        return displayName(userId)
    }

    private func displayName(_ userId: String) -> String {
        for entry in inputs.roster {
            if entry.userId == userId && !entry.name.isEmpty { return entry.name }
        }
        let handle = ChatComposerPolicy.handle(userId)
        return handle.isEmpty ? userId : handle
    }

    private func recipientList() -> [ChatRecipient] {
        var result: [ChatRecipient] = []
        for entry in inputs.roster {
            if !entry.isPresent || isLocal(entry.userId) || entry.userId == ConclaveAssistantChatIdentity.userId { continue }
            result.append(ChatRecipient(userId: entry.userId, name: entry.name, avatarSeed: entry.name + ":" + entry.userId))
        }
        return result
    }

    private func knownMentionTokens() -> [String] {
        var tokens: [String] = [ConclaveAssistantChatIdentity.mentionToken]
        for entry in inputs.roster {
            let token = ChatMentionPolicy.normalizedToken(entry.name)
            if !token.isEmpty && !tokens.contains(token) { tokens.append(token) }
        }
        return tokens
    }

    private func mentionOptions(recipients: [ChatRecipient]) -> [ChatMentionOption] {
        var options: [ChatMentionOption] = []
        if inputs.assistant != AssistantAvailability.unavailable {
            options.append(ChatMentionOption(id: ConclaveAssistantChatIdentity.userId, name: ConclaveAssistantChatIdentity.displayName,
                                             token: ConclaveAssistantChatIdentity.mentionToken, avatarSeed: "",
                                             isAssistant: true, isYou: false))
        }
        if !inputs.localUserId.isEmpty {
            let token = ChatMentionPolicy.normalizedToken(inputs.localName)
            options.append(ChatMentionOption(id: inputs.localUserId, name: inputs.localName,
                                             token: token.isEmpty ? ChatMentionPolicy.normalizedToken(ChatComposerPolicy.handle(inputs.localUserId)) : token,
                                             avatarSeed: inputs.localName + ":" + inputs.localUserId, isAssistant: false, isYou: true))
        }
        for recipient in recipients {
            let token = ChatMentionPolicy.normalizedToken(recipient.name)
            options.append(ChatMentionOption(id: recipient.userId, name: recipient.name,
                                             token: token.isEmpty ? ChatMentionPolicy.normalizedToken(ChatComposerPolicy.handle(recipient.userId)) : token,
                                             avatarSeed: recipient.avatarSeed, isAssistant: false, isYou: false))
        }
        return options
    }

    static func previewText(_ text: String) -> String {
        let chars = ChatLinkifyPolicy.characters(text)
        if chars.count <= replyPreviewLimit { return text }
        return ChatLinkifyPolicy.join(chars, from: 0, to: replyPreviewLimit)
    }
}
