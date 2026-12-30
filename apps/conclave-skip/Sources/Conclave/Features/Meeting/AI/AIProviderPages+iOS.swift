#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct AIProvidersPage<Route: Hashable>: View {
    let roomAI: RoomAIPresenter
    let link: (SettingsRoute) -> Route

    var body: some View {
        Form {
            Section {
                ForEach(RoomAIUse.allCases, id: \.self) { use in
                    NavigationLink(value: link(SettingsRoutePolicy.aiUseRoute(use))) {
                        LabeledContent {
                            Text(AICopy.status(roomAI.status(use)))
                        } label: {
                            ConclaveRowLabel(title: AICopy.use(use), symbol: AICopy.symbol(use))
                        }
                    }
                    .accessibilityIdentifier("ai.use." + use.rawValue)
                }
            }
            Section {
                ForEach(RoomAIProvider.allCases, id: \.self) { provider in
                    let status = roomAI.keyStatus(provider)
                    NavigationLink(value: link(SettingsRoutePolicy.aiProviderRoute(provider))) {
                        LabeledContent {
                            Text(AICopy.key(status))
                                .foregroundStyle(status == RoomAIKeyStatus.missing ? HostingTheme.coralText : HostingTheme.secondaryText)
                        } label: {
                            HStack(spacing: 14) {
                                AICompanyLogo(provider: provider, size: 26)
                                Text(provider.label)
                            }
                        }
                    }
                    .accessibilityIdentifier("ai.provider." + provider.rawValue)
                }
            } header: {
                Text(ConclaveStrings.text("Keys"))
            }
        }
        .formStyle(.grouped)
        .labeledContentStyle(ConclaveValueRowStyle())
        .accessibilityIdentifier("ai.providers")
    }
}

struct AICompanyLogo: View {
    let provider: RoomAIProvider
    let size: CGFloat

    var body: some View {
        Image(AICopy.logo(provider))
            .resizable()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.275, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct AIUsePage: View {
    let roomAI: RoomAIPresenter
    let use: RoomAIUse

    var body: some View {
        let status = roomAI.status(use)
        Form {
            if status == RoomAIUseStatus.needsKey {
                let editor = roomAI.editor(for: use)
                AIKeyForm(editor: editor, title: AICopy.notesStep(use, choices: editor.choices)) {
                    Task { await roomAI.addKey(editor, for: use) }
                }
                .onDisappear { roomAI.pageDidClose(editor) }
            } else {
                AIUseSettings(roomAI: roomAI, use: use, isOn: status == RoomAIUseStatus.on)
            }
        }
        .formStyle(.grouped)
        .accessibilityIdentifier("ai.page." + use.rawValue)
    }
}

private struct AIUseSettings: View {
    let roomAI: RoomAIPresenter
    let use: RoomAIUse
    let isOn: Bool

    var body: some View {
        let canChange = roomAI.canChange(use)
        let isPending = roomAI.pending == use.rawValue
        Section {
            if canChange {
                Toggle(isOn: Binding(get: { isOn }, set: { on in Task { await roomAI.setEnabled(use, on: on) } })) {
                    HStack(spacing: 8) {
                        Text(ConclaveStrings.text("On for Everyone"))
                        Spacer(minLength: 0)
                        if isPending { ProgressView().accessibilityHidden(true) }
                    }
                }
                .accessibilityIdentifier("ai.enabled")
            } else {
                LabeledContent(AICopy.use(use), value: AICopy.status(roomAI.status(use)))
                    .accessibilityIdentifier("ai.enabled")
            }
            if isOn {
                if use == RoomAIUse.notes {
                    AIModelPicker(roomAI: roomAI, use: use, title: ConclaveStrings.text("Listens With"),
                                  features: [RoomAIFeatureID.transcription], canChange: canChange)
                }
                if !use.writingFeatures.isEmpty {
                    AIModelPicker(roomAI: roomAI, use: use,
                                  title: use == RoomAIUse.notes ? ConclaveStrings.text("Writes With") : ConclaveStrings.text("Model"),
                                  features: use.writingFeatures, canChange: canChange)
                }
            }
        } footer: {
            if roomAI.failure == use.rawValue {
                AIFailureText(text: roomAI.failureText)
            }
        }
        .disabled(isPending)
    }
}

private struct AIFailureText: View {
    let text: String

    var body: some View {
        let shown = text.isEmpty ? AICopy.notSaved() : text
        Text(shown)
            .foregroundStyle(Color(uiColor: .systemRed))
            .accessibilityIdentifier("ai.failure")
            .onAppear { AccessibilityNotification.Announcement(shown).post() }
    }
}

private struct AIModelPicker: View {
    let roomAI: RoomAIPresenter
    let use: RoomAIUse
    let title: String
    let features: [RoomAIFeatureID]
    let canChange: Bool

    var body: some View {
        if let first = features.first {
            let current = RoomAIPolicy.model(first, in: roomAI.state)
            let models = RoomAIPolicy.models(first, in: roomAI.state)
            if canChange {
                Picker(title, selection: Binding(get: { current }, set: { model in
                    Task { await roomAI.setModel(use, features: features, model: model) }
                })) {
                    ForEach(models) { model in
                        Text(model.label).tag(model.id)
                    }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("ai.model." + first.rawValue)
            } else {
                LabeledContent(title, value: models.first { $0.id == current }?.label ?? current)
                    .accessibilityIdentifier("ai.model." + first.rawValue)
            }
        }
    }
}

struct AIProviderPage: View {
    let roomAI: RoomAIPresenter
    let provider: RoomAIProvider
    @State private var confirmsRemoval = false

    var body: some View {
        let status = roomAI.keyStatus(provider)
        Form {
            if status == RoomAIKeyStatus.missing {
                let editor = roomAI.editor(for: provider)
                AIKeyForm(editor: editor, title: AICopy.purpose(provider)) {
                    Task { await roomAI.addKey(editor) }
                }
                .onDisappear { roomAI.pageDidClose(editor) }
            } else {
                Section {
                    LabeledContent(ConclaveStrings.text("Key"), value: AICopy.key(status))
                        .accessibilityIdentifier("ai.key")
                    if roomAI.canRemoveKey(provider) { removeButton }
                } header: {
                    Text(AICopy.purpose(provider))
                } footer: {
                    if roomAI.failure == provider.rawValue {
                        AIFailureText(text: roomAI.failureText)
                    }
                }
            }
        }
        .formStyle(.grouped)
        .accessibilityIdentifier("ai.page." + provider.rawValue)
    }

    private var removeButton: some View {
        let isPending = roomAI.pending == provider.rawValue
        return Button(role: .destructive) {
            confirmsRemoval = true
        } label: {
            HStack(spacing: 8) {
                Text(ConclaveStrings.text("Remove Key\u{2026}")).foregroundStyle(Color(uiColor: .systemRed))
                Spacer(minLength: 0)
                if isPending { ProgressView().accessibilityHidden(true) }
            }
        }
        .disabled(isPending)
        .accessibilityIdentifier("ai.key.remove")
        .confirmationDialog(ConclaveStrings.format("Remove the %@ Key?", provider.label), isPresented: $confirmsRemoval,
                            titleVisibility: .visible) {
            Button(ConclaveStrings.text("Remove Key"), role: .destructive) { Task { await roomAI.removeKey(provider) } }
            Button(ConclaveStrings.text("Cancel"), role: .cancel) {}
        } message: {
            Text(ConclaveStrings.text("Anything using it stops for everyone."))
        }
    }
}

struct AIKeyForm: View {
    let editor: RoomAIKeyEditor
    let title: String?
    let submit: () -> Void
    @FocusState private var isFocused: Bool

    var body: some View {
        Section {
            if editor.provider == RoomAIProvider.cloudflare {
                TextField(ConclaveStrings.text("Account ID"),
                          text: Binding(get: { editor.accountId }, set: { editor.editAccountId($0) }))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(editor.isChecking)
                    .accessibilityIdentifier("ai.key.account")
            }
            HStack(spacing: 12) {
                SecureField(AICopy.fieldPrompt(editor.choices), text: Binding(get: { editor.key }, set: { editor.editKey($0) }))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .onSubmit { if editor.canSubmit { submit() } }
                    .focused($isFocused)
                    .disabled(editor.isChecking)
                    .accessibilityIdentifier("ai.key.field")
                if editor.choices.count > 1, RoomAIKeyPolicy.recognize(editor.key) == editor.provider {
                    Text(editor.provider.label)
                        .foregroundStyle(HostingTheme.secondaryText)
                        .accessibilityIdentifier("ai.key.company")
                }
            }
            .alignmentGuide(.listRowSeparatorLeading) { dimensions in dimensions[.leading] }
            PasteButton(payloadType: String.self) { strings in
                guard let first = strings.first else { return }
                editor.editKey(RoomAIKeyPolicy.trimmed(first))
            }
            .disabled(editor.isChecking)
            .accessibilityIdentifier("ai.key.paste")
        } header: {
            if let title { Text(title) }
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                if let problem = AICopy.problem(editor) {
                    Text(problem)
                        .foregroundStyle(Color(uiColor: .systemRed))
                        .accessibilityIdentifier("ai.key.problem")
                }
                Text(ConclaveStrings.text("Everyone here can use it until the meeting ends. Your account pays."))
                    .accessibilityIdentifier("ai.key.terms")
            }
        }
        .onChange(of: editor.problem) { _, _ in
            if let problem = AICopy.problem(editor) { AccessibilityNotification.Announcement(problem).post() }
        }
        Section {
            VStack(spacing: CGFloat(DesignTokens.space8)) {
                ConclaveFloatingActionButton(title: editor.isChecking ? ConclaveStrings.text("Checking") : ConclaveStrings.text("Add Key"),
                                             isEnabled: editor.canSubmit || editor.isChecking, isPending: editor.isChecking,
                                             identifier: "ai.key.add") {
                    isFocused = false
                    submit()
                }
                AIGetKeyLink(choices: editor.choices)
            }
            .frame(maxWidth: .infinity)
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
    }
}

private struct AIGetKeyLink: View {
    let choices: [RoomAIProvider]

    var body: some View {
        Group {
            if choices.count == 1, let url = choices.first.flatMap({ URL(string: $0.keysURL) }) {
                Link(destination: url) { title }
            } else {
                Menu {
                    ForEach(choices, id: \.self) { choice in
                        if let url = URL(string: choice.keysURL) { Link(choice.label, destination: url) }
                    }
                } label: {
                    title
                }
            }
        }
        .buttonStyle(.borderless)
        .tint(HostingTheme.coralText)
        .accessibilityIdentifier("ai.key.get")
    }

    private var title: some View {
        Text(ConclaveStrings.text("Get a Key"))
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
    }
}

struct AIKeySheetHost: ViewModifier {
    let roomAI: RoomAIPresenter
    let host: AIConsentHost

    func body(content: Content) -> some View {
        let shown = roomAI.request(on: host)
        content.sheet(item: Binding(get: { shown }, set: { next in
            if next == nil, let shown { roomAI.cancelRequest(id: shown.id) }
        }), onDismiss: { roomAI.requestDidClose() }) { request in
            AIKeySheet(roomAI: roomAI, opened: request)
        }
    }
}

private struct AIKeySheet: View {
    let roomAI: RoomAIPresenter
    let opened: RoomAIKeyRequest

    var body: some View {
        let editor = (roomAI.request(on: opened.host) ?? opened).editor
        NavigationStack {
            Form {
                AIKeyForm(editor: editor, title: AICopy.notesStep(opened.use, choices: editor.choices)) {
                    Task { await roomAI.addRequestedKey() }
                }
            }
            .formStyle(.grouped)
            .scrollDismissesKeyboard(.interactively)
            .tint(HostingTheme.coralText)
            .navigationTitle(AICopy.use(opened.use))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(ConclaveStrings.text("Cancel"), role: .cancel) { roomAI.cancelRequest(id: opened.id) }
                        .accessibilityIdentifier("ai.key.cancel")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Color(uiColor: .systemGroupedBackground))
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("ai.key.sheet")
    }
}
#endif
