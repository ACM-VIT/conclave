#if os(iOS) && !SKIP
import SwiftUI

struct HostCodePageModel {
    let tag: String
    let pageTag: String
    let title: String
    let requiresCode: Bool
    let knownCode: String
    let saving: Bool
    let fieldID: String
    let consequence: String
    let confirmation: PeopleConfirmationKind
    let shareText: String
}

struct InviteCodePage: View {
    let people: PeoplePresenter

    var body: some View {
        let host = people.host
        let snapshot = host.snapshot
        let known = host.knownInviteCode
        let link = people.stage.layout.meetingLink
        HostCodePage(
            people: people,
            model: HostCodePageModel(
                tag: "host.inviteCode", pageTag: "host.page.inviteCode", title: ConclaveStrings.text("Invite Code"),
                requiresCode: snapshot.access.requiresCode, knownCode: known,
                saving: snapshot.inviteCodePhase == HostFieldPhase.sending, fieldID: HostFieldID.inviteCode,
                consequence: ConclaveStrings.text("New people can\u{2019}t join without this code."),
                confirmation: PeopleConfirmationKind.clearInviteCode,
                shareText: link.isEmpty ? ConclaveStrings.format("Conclave invite code: %@", known)
                    : ConclaveStrings.format("Join my Conclave meeting: %@\nInvite code: %@", link, known)),
            savedToken: snapshot.inviteCodeSavedSerial,
            draft: { host.drafts.meetingCode },
            setDraft: { host.drafts.meetingCode = $0 },
            onSave: { host.setMeetingInviteCode($0) },
            onClear: { host.requestClearMeetingInviteCode() })
    }
}

struct HostCodePage: View {
    let people: PeoplePresenter
    let model: HostCodePageModel
    let savedToken: Int
    let draft: () -> String
    let setDraft: (String) -> Void
    let onSave: (String) -> Void
    let onClear: () -> Void
    @State private var text = ""
    @State private var didSeed = false
    @State private var seenSavedToken = 0
    @State private var showsSaved = false
    @State private var savedPulse = 0
    @State private var copies = 0
    @State private var showsCopied = false
    @FocusState private var fieldFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let snapshot = people.host.snapshot
        let blocked = snapshot.blockedReason != MeetingBlockedReason.none.rawValue
        let status = HostInviteCodePolicy.status(requiresCode: model.requiresCode, knownCode: model.knownCode)
        let canSave = HostControlsPolicy.canSaveInviteCode(text, isPending: model.saving, isBlocked: blocked)
            && !HostInviteCodePolicy.isUnchanged(text, knownCode: model.knownCode)
        Form {
            if status == HostInviteCodeStatus.onKnown {
                Section {
                    Text(model.knownCode)
                        .font(.system(.title, design: .monospaced).weight(.semibold))
                        .kerning(2)
                        .textSelection(.enabled)
                        .padding(.vertical, 4)
                        .accessibilityLabel(model.title)
                        .accessibilityValue(model.knownCode)
                        .accessibilityIdentifier(model.tag + ".current")
                    Button {
                        copy(model.knownCode)
                    } label: {
                        Label(showsCopied ? ConclaveStrings.text("Copied") : ConclaveStrings.text("Copy Code"),
                              systemImage: showsCopied ? ConclaveSymbols.checkmark : ConclaveSymbols.docOnDoc)
                            .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
                    }
                    .conclaveGestureFeedback(.linkCopied, trigger: copies)
                    .accessibilityIdentifier(model.tag + ".copy")
                    ShareLink(item: model.shareText) {
                        Label(ConclaveStrings.text("Share Code"), systemImage: ConclaveSymbols.squareAndArrowUp)
                    }
                    .accessibilityIdentifier(model.tag + ".share")
                }
            }
            Section {
                HStack(spacing: 12) {
                    TextField(status == .off ? ConclaveStrings.text("Type a Code") : ConclaveStrings.text("Type a New Code"), text: $text)
                        .font(.body.monospaced())
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .focused($fieldFocused)
                        .onSubmit { save(canSave) }
                        .disabled(model.saving || blocked)
                        .accessibilityIdentifier(model.tag + ".field")
                    Button {
                        text = HostInviteCodePolicy.generate()
                    } label: {
                        Image(systemName: ConclaveSymbols.arrowClockwise)
                    }
                    .buttonStyle(.borderless)
                    .disabled(model.saving || blocked)
                    .accessibilityLabel(ConclaveStrings.text("Generate a Code"))
                    .accessibilityIdentifier(model.tag + ".generate")
                }
                HostInlineFailureLine(people: people, sourceKey: model.fieldID)
            } footer: {
                Text(model.consequence)
            }
            Section {
                Button {
                    save(canSave)
                } label: {
                    HStack(spacing: 8) {
                        Text(status == .off ? ConclaveStrings.text("Turn On") : ConclaveStrings.text("Change Code"))
                            .fontWeight(.semibold)
                        Spacer(minLength: 0)
                        if model.saving { ProgressView().accessibilityHidden(true) }
                    }
                }
                .disabled(!canSave)
                .accessibilityIdentifier(model.tag + ".save")
                if showsSaved {
                    Label(ConclaveStrings.text("Code saved"), systemImage: ConclaveSymbols.checkmark)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier(model.tag + ".saved")
                }
            }
            if status != .off {
                Section {
                    Button(ConclaveStrings.text("Turn Off\u{2026}"), role: .destructive) { onClear() }
                        .disabled(model.saving || blocked)
                        .modifier(HostRowConfirmation(people: people, kinds: [model.confirmation]))
                        .accessibilityIdentifier(model.tag + ".remove")
                }
            }
        }
        .formStyle(.grouped)
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle(model.title)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {

            if !didSeed {
                didSeed = true
                text = draft()
                seenSavedToken = savedToken
            }
        }
        .onChange(of: text) { _, value in
            setDraft(value)
        }
        .onChange(of: savedToken) { _, token in
            guard token > seenSavedToken else { return }
            seenSavedToken = token
            text = draft()
            showsSaved = true
            savedPulse += 1
            AccessibilityNotification.Announcement(ConclaveStrings.text("Code saved")).post()
        }
        .task(id: savedPulse) {
            guard savedPulse > 0 else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { showsSaved = false }
        }
        .task(id: copies) {
            guard copies > 0 else { return }
            try? await Task.sleep(for: .milliseconds(Int(MeetingInfoPolicy.copiedMillis)))
            if !Task.isCancelled { showsCopied = false }
        }
        .accessibilityIdentifier(model.pageTag)
    }

    private func save(_ allowed: Bool) {
        fieldFocused = false
        guard allowed else { return }
        onSave(text)
    }

    private func copy(_ code: String) {
        UIPasteboard.general.string = code
        copies += 1
        withAnimation(ConclaveMotion.travel(ConclaveMotion.snap, reduceMotion: reduceMotion)) { showsCopied = true }
    }
}

struct AccessListPage: View {
    let people: PeoplePresenter
    @State private var keyDraft = ""
    @State private var didSeed = false

    var body: some View {
        let host = people.host
        let snapshot = host.snapshot
        let access = snapshot.access
        let blocked = snapshot.blockedReason != MeetingBlockedReason.none.rawValue
        let valid = HostControlsPolicy.normalizedAccessKey(keyDraft) != nil
        List {
            Section {
                TextField(ConclaveStrings.text("Email or User Key"), text: $keyDraft)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .onSubmit { if valid { host.allow(keyDraft) } }
                    .disabled(blocked)
                    .accessibilityIdentifier("host.access.field")
                if HostControlsPolicy.showsInvalidAccessKey(keyDraft) {
                    Text(ConclaveStrings.text("Enter a valid user key or email."))
                        .font(.footnote)
                        .foregroundStyle(Color(uiColor: .systemRed))
                        .accessibilityIdentifier("host.access.invalid")
                }
                HStack(spacing: 12) {
                    Button(ConclaveStrings.text("Allow")) { host.allow(keyDraft) }
                        .buttonStyle(.bordered)
                        .tint(.primary)
                        .disabled(!valid || blocked)
                        .accessibilityIdentifier("host.access.allow")
                    Button(ConclaveStrings.text("Block\u{2026}")) { host.requestBlock(keyDraft) }
                        .buttonStyle(.bordered)
                        .tint(Color(uiColor: .systemRed))
                        .disabled(!valid || blocked)
                        .modifier(HostRowConfirmation(people: people, kinds: [PeopleConfirmationKind.block]))
                        .accessibilityIdentifier("host.access.block")
                }
                HostInlineFailureLine(people: people, sourceKey: HostFieldID.accessKey)
            }
            Section {
                if access.allowed.isEmpty {
                    Text(ConclaveStrings.text("No One"))
                        .foregroundStyle(.secondary)
                }
                ForEach(access.allowed, id: \.self) { key in
                    HStack(spacing: 8) {
                        LabeledContent {
                            if access.lockedAllowed.contains(key) {
                                Text(ConclaveStrings.text("Also while locked"))
                            }
                        } label: {
                            Text(title(key, access)).textSelection(.enabled)
                        }
                        if snapshot.pendingAccessKeys.contains(key) { ProgressView().accessibilityHidden(true) }
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        Button(ConclaveStrings.text("Revoke"), role: .destructive) { host.revoke(key) }
                    }
                    .contextMenu {
                        Button(ConclaveStrings.text("Revoke"), role: .destructive) { host.revoke(key) }
                    }
                    .accessibilityAction(named: Text(ConclaveStrings.text("Revoke"))) { host.revoke(key) }
                }
            } header: {
                ConclaveSectionHeader(ConclaveStrings.text("Allowed"), count: access.allowed.isEmpty ? nil : access.allowedCount,
                                      identifier: "host.access.allowed.header")
                    .textCase(nil)
            }
            Section {
                if access.blocked.isEmpty {
                    Text(ConclaveStrings.text("No One"))
                        .foregroundStyle(.secondary)
                }
                ForEach(access.blocked, id: \.self) { key in
                    HStack(spacing: 8) {
                        Text(title(key, access)).textSelection(.enabled)
                        Spacer(minLength: 0)
                        if snapshot.pendingAccessKeys.contains(key) { ProgressView().accessibilityHidden(true) }
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        Button(ConclaveStrings.text("Unblock")) { host.unblock(key) }
                            .tint(Color(uiColor: .systemGray))
                    }
                    .contextMenu {
                        Button(ConclaveStrings.text("Unblock")) { host.unblock(key) }
                    }
                    .accessibilityAction(named: Text(ConclaveStrings.text("Unblock"))) { host.unblock(key) }
                }
            } header: {
                ConclaveSectionHeader(ConclaveStrings.text("Blocked"), count: access.blocked.isEmpty ? nil : access.blockedCount,
                                      identifier: "host.access.blocked.header")
                    .textCase(nil)
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(ConclaveStrings.text("Access List"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                if access.isRefreshing {
                    ProgressView()
                } else {
                    Button {
                        host.refreshAccessLists()
                    } label: {
                        Label(ConclaveStrings.text("Refresh Access List"), systemImage: HostAccessSymbols.refresh)
                    }
                    .accessibilityIdentifier("host.access.refresh")
                }
            }
        }
        .onAppear {
            if !didSeed {
                didSeed = true
                keyDraft = host.drafts.accessKey
            }
        }
        .onChange(of: keyDraft) { _, value in
            host.drafts.accessKey = value
        }
        .onChange(of: snapshot.pendingAccessKeys) { _, _ in

            if host.drafts.accessKey != keyDraft { keyDraft = host.drafts.accessKey }
        }
        .task {
            host.refreshAccessLists()
        }
        .accessibilityIdentifier("host.page.accessList")
    }

    private func title(_ key: String, _ access: HostAccessSummary) -> String {
        HostControlsPolicy.accessTitle(key, names: access.names, account: ConclaveStrings.text("Signed-in person"),
                                       guest: ConclaveStrings.text("Guest"))
    }
}

enum HostAccessSymbols {
    static let refresh = "arrow.clockwise"
}
#endif
