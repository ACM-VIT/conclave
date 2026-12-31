#if os(iOS) && !SKIP
import SwiftUI
import UIKit
import UniformTypeIdentifiers

private enum AIKeySheetMetrics {
    static let fieldHeight: CGFloat = 64
    static let fieldRadius: CGFloat = 16
    static let buttonHeight: CGFloat = 52
    static let buttonRadius: CGFloat = 14
    static let edgeWidth: CGFloat = 1.5
    static let margin: CGFloat = 16
    static let fill = Color(uiColor: .secondarySystemGroupedBackground)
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
    @State private var contentHeight: CGFloat = 220
    @State private var buttonsHeight: CGFloat = 70

    var body: some View {
        let request = roomAI.request(on: opened.host) ?? opened
        let isMissing = request.status == RoomAIKeyStatus.missing
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    AIKeySheetHeader(request: request)
                    if isMissing {
                        AIKeyEntry(editor: request.editor, submit: submit).id(ObjectIdentifier(request.editor))
                    } else {
                        AIStoredKey(roomAI: roomAI, request: request)
                    }
                }
                .padding(.horizontal, AIKeySheetMetrics.margin)
                .padding(.top, 26)
                .padding(.bottom, 12)
                .onGeometryChange(for: CGFloat.self) { proxy in proxy.size.height } action: { height in contentHeight = height }
            }
            .scrollBounceBehavior(.basedOnSize)
            Group {
                if isMissing {
                    AIKeyEntryButtons(editor: request.editor, submit: submit)
                } else if roomAI.canRemoveKey(request.editor.provider) {
                    AIRemoveKeyButton(roomAI: roomAI, provider: request.editor.provider)
                }
            }
            .padding(.horizontal, AIKeySheetMetrics.margin)
            .padding(.top, 6)
            .padding(.bottom, 8)
            .onGeometryChange(for: CGFloat.self) { proxy in proxy.size.height } action: { height in buttonsHeight = height }
        }
        .presentationDetents([.height(contentHeight + buttonsHeight)])
        .presentationBackground(Color(uiColor: .systemGroupedBackground))
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("ai.key.sheet")
    }

    private func submit() {
        Task { await roomAI.addRequestedKey() }
    }
}

private struct AIKeySheetHeader: View {
    let request: RoomAIKeyRequest
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let editor = request.editor
        let company = request.use == nil ? editor.provider : editor.recognized
        let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) : AnyLayout(HStackLayout(spacing: 14))
        layout {
            if let company {
                AICompanyLogo(provider: company, size: 40)
            } else if let use = request.use {
                Image(systemName: AICopy.symbol(use))
                    .font(.system(size: 18, weight: .medium))
                    .frame(width: 40, height: 40)
                    .background(AIKeySheetMetrics.fill, in: Circle())
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(company?.label ?? request.use.map(AICopy.use) ?? "")
                    .font(.title3.weight(.bold))
                    .accessibilityAddTraits(.isHeader)
                Text(company.map(AICopy.purpose) ?? request.use.map { AICopy.need($0, choices: editor.choices) } ?? "")
                    .font(.subheadline)
                    .foregroundStyle(HostingTheme.secondaryText)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 20)
        .accessibilityElement(children: .combine)
    }
}

private struct AIKeyEntry: View {
    let editor: RoomAIKeyEditor
    let submit: () -> Void

    var body: some View {
        let problem = AICopy.problem(editor)
        let isAccountProblem = editor.problem == RoomAIKeyProblem.account
        VStack(spacing: 10) {
            if editor.provider == RoomAIProvider.cloudflare {
                AIKeyField(text: Binding(get: { editor.accountId }, set: { editor.editAccountId($0) }),
                           label: ConclaveStrings.text("Account ID"), prompt: ConclaveStrings.text("Account ID"),
                           problem: isAccountProblem ? problem : nil, isFilled: !editor.accountId.isEmpty, isEnabled: !editor.isBusy,
                           identifier: "ai.key.account", pasteIdentifier: "ai.key.account.paste",
                           onPaste: { editor.editAccountId(RoomAIKeyPolicy.trimmed($0)) })
            }
            AIKeyField(text: Binding(get: { editor.key }, set: { editor.editKey($0) }), label: AICopy.fieldLabel(editor.recognized),
                       prompt: AICopy.fieldPrompt(editor.choices), problem: isAccountProblem ? nil : problem, isFilled: editor.hasKeyText,
                       isEnabled: !editor.isBusy, isSecret: true, shortForm: editor.shortForm, identifier: "ai.key.field",
                       pasteIdentifier: "ai.key.paste", onPaste: { editor.pasteKey($0) }, onLeave: { editor.leaveKey() },
                       onSubmit: { if editor.canSubmit { submit() } })
        }
        .onChange(of: editor.problem) { _, _ in
            if let problem = AICopy.problem(editor) { AccessibilityNotification.Announcement(problem).post() }
        }
        AIKeyTerms()
    }
}

private struct AIKeyTerms: View {
    var body: some View {
        Text(ConclaveStrings.text("Everyone here can use it until the meeting ends. Your account pays."))
            .font(.footnote)
            .foregroundStyle(HostingTheme.secondaryText)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 4)
            .padding(.top, 12)
            .accessibilityIdentifier("ai.key.terms")
    }
}

private struct AIKeyFieldHeight: ViewModifier {
    @ScaledMetric(relativeTo: .caption) private var labelLine: CGFloat = 16
    @ScaledMetric(relativeTo: .body) private var keyLine: CGFloat = 22
    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View {
        let enlarged = max(AIKeySheetMetrics.fieldHeight, labelLine * 2 + keyLine + 12)
        content.frame(maxWidth: .infinity, minHeight: textSize > .large ? enlarged : AIKeySheetMetrics.fieldHeight, alignment: .leading)
    }
}

private struct AIKeyFieldFrame: ViewModifier {
    let hasProblem: Bool
    var isFocused = false

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: AIKeySheetMetrics.fieldRadius, style: .continuous)
        content
            .modifier(AIKeyFieldHeight())
            .background(AIKeySheetMetrics.fill, in: shape)
            .overlay { shape.strokeBorder(edge, lineWidth: AIKeySheetMetrics.edgeWidth).allowsHitTesting(false) }
    }

    private var edge: Color {
        if hasProblem { return Color(uiColor: .systemRed) }
        return isFocused ? HostingTheme.secondaryText : .clear
    }
}

private struct AIKeyFieldLabel: View {
    let text: String
    let isProblem: Bool

    var body: some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(isProblem ? Color(uiColor: .systemRed) : HostingTheme.secondaryText)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct AIKeyField: View {
    @Binding var text: String
    let label: String
    let prompt: String
    let problem: String?
    let isFilled: Bool
    let isEnabled: Bool
    var isSecret = false
    var shortForm = ""
    let identifier: String
    let pasteIdentifier: String
    let onPaste: (String) -> Void
    var onLeave: () -> Void = {}
    var onSubmit: () -> Void = {}
    @FocusState private var isFocused: Bool
    @State private var hasTextToPaste = false
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let isStacked = textSize.isAccessibilitySize && !isFilled
        let layout = isStacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            VStack(alignment: .leading, spacing: 0) {
                if isFilled {
                    AIKeyFieldLabel(text: problem ?? label, isProblem: problem != nil)
                        .accessibilityHidden(problem == nil)
                        .accessibilityIdentifier("ai.key.problem")
                }
                ZStack(alignment: .leading) {
                    if !isFilled {
                        Text(prompt)
                            .foregroundStyle(HostingTheme.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityHidden(true)
                    }
                    input
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($isFocused)
                        .foregroundStyle(shortForm.isEmpty ? Color.primary : Color.clear)
                        .tint(shortForm.isEmpty ? HostingTheme.coralText : Color.clear)
                        .accessibilityLabel(isFilled ? label : prompt)
                        .accessibilityIdentifier(identifier)
                    if isFilled && !shortForm.isEmpty {
                        Text(shortForm)
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
                .font(.body)
            }
            .padding(.leading, AIKeySheetMetrics.margin)
            .padding(.vertical, 6)
            .modifier(AIKeyFieldHeight())
            .contentShape(Rectangle())
            .onTapGesture { isFocused = true }
            if isFilled {
                Button {
                    text = ""
                } label: {
                    Image(systemName: ConclaveSymbols.xmark)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(HostingTheme.secondaryText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, 4)
                .accessibilityLabel(ConclaveStrings.text("Clear"))
                .accessibilityIdentifier(identifier + ".clear")
            } else if hasTextToPaste {
                AIPasteControl(onPaste: onPaste)
                    .fixedSize()
                    .padding(isStacked ? [.leading, .bottom] : .trailing, isStacked ? AIKeySheetMetrics.margin : 12)
                    .accessibilityIdentifier(pasteIdentifier)
            }
        }
        .disabled(!isEnabled)
        .modifier(AIKeyFieldFrame(hasProblem: problem != nil, isFocused: isFocused))
        .modifier(ClipboardTextWatch(hasText: $hasTextToPaste))
        .onChange(of: isFocused) { _, focused in
            if !focused { onLeave() }
        }
        .onChange(of: isEnabled) { _, enabled in
            if !enabled { isFocused = false }
        }
    }

    @ViewBuilder
    private var input: some View {
        if isSecret {
            SecureField("", text: $text)
                .submitLabel(.done)
                .onSubmit(onSubmit)
        } else {
            TextField("", text: $text)
                .submitLabel(.next)
        }
    }
}

private struct ClipboardTextWatch: ViewModifier {
    @Binding var hasText: Bool
    @State private var changes = 0
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: UIPasteboard.changedNotification)) { _ in changes += 1 }
            .onChange(of: scenePhase) { _, _ in changes += 1 }
            .task(id: changes) {
                let found = await ClipboardReader.hasText()
                if !Task.isCancelled && hasText != found { hasText = found }
            }
    }
}

private struct AIPasteControl: UIViewRepresentable {
    let onPaste: (String) -> Void

    final class Target: UIResponder {
        var onPaste: (String) -> Void = { _ in }

        override init() {
            super.init()
            pasteConfiguration = UIPasteConfiguration(acceptableTypeIdentifiers: [UTType.plainText.identifier])
        }

        override func paste(itemProviders: [NSItemProvider]) {
            guard let provider = itemProviders.first(where: { $0.canLoadObject(ofClass: String.self) }) else { return }
            let deliver = onPaste
            _ = provider.loadObject(ofClass: String.self) { text, _ in
                guard let text else { return }
                Task { @MainActor in deliver(text) }
            }
        }
    }

    func makeCoordinator() -> Target { Target() }

    func makeUIView(context: Context) -> UIPasteControl {
        let configuration = UIPasteControl.Configuration()
        configuration.displayMode = .labelOnly
        configuration.cornerStyle = .capsule
        configuration.baseBackgroundColor = .label
        configuration.baseForegroundColor = .systemBackground
        let control = UIPasteControl(configuration: configuration)
        control.target = context.coordinator
        return control
    }

    func updateUIView(_ control: UIPasteControl, context: Context) {
        context.coordinator.onPaste = onPaste
    }
}

private struct AIKeyEntryButtons: View {
    let editor: RoomAIKeyEditor
    let submit: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(spacing: 10) {
                add
                AIGetKeyButton(choices: editor.choices)
            }
        } else {
            HStack(spacing: 10) {
                AIGetKeyButton(choices: editor.choices)
                add
            }
        }
    }

    private var add: some View {
        Button(action: submit) {
            AIKeyButtonLabel(title: editor.isBusy ? ConclaveStrings.text("Checking") : ConclaveStrings.text("Add key"), isPending: editor.isBusy)
        }
        .buttonStyle(AIKeyButtonStyle(kind: .main, isPending: editor.isBusy))
        .disabled(!editor.canSubmit)
        .accessibilityIdentifier("ai.key.add")
    }
}

private struct AIGetKeyButton: View {
    let choices: [RoomAIProvider]

    var body: some View {
        Group {
            if choices.count == 1, let url = choices.first.flatMap({ URL(string: $0.keysURL) }) {
                Link(destination: url) { label }
            } else {
                Menu {
                    ForEach(choices, id: \.self) { choice in
                        if let url = URL(string: choice.keysURL) { Link(choice.label, destination: url) }
                    }
                } label: {
                    label
                }
            }
        }
        .buttonStyle(AIKeyButtonStyle(kind: .plain))
        .accessibilityIdentifier("ai.key.get")
    }

    private var label: some View {
        AIKeyButtonLabel(title: ConclaveStrings.text("Get a key"))
    }
}

private struct AIKeyButtonLabel: View {
    let title: String
    var isPending = false
    var spinner = HostingTheme.token(DesignTokens.neutralWhite)

    var body: some View {
        HStack(spacing: 8) {
            if isPending { ProgressView().tint(spinner).accessibilityHidden(true) }
            Text(title)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(.callout.weight(.bold))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: AIKeySheetMetrics.buttonHeight)
    }
}

private struct AIKeyButtonStyle: ButtonStyle {
    enum Kind { case main, plain, destructive }

    let kind: Kind
    var isPending = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: AIKeySheetMetrics.buttonRadius, style: .continuous)
        configuration.label
            .foregroundStyle(ink)
            .background(fill, in: shape)
            .overlay { if kind != .main { shape.strokeBorder(Color(uiColor: .separator), lineWidth: AIKeySheetMetrics.edgeWidth) } }
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.7 : 1)
    }

    private var isReady: Bool { isEnabled || isPending }

    private var fill: Color {
        guard kind == .main else { return .clear }
        return isReady ? HostingTheme.coralFill : AIKeySheetMetrics.fill
    }

    private var ink: Color {
        switch kind {
        case .main: return isReady ? HostingTheme.token(DesignTokens.neutralWhite) : HostingTheme.secondaryText
        case .plain: return .primary
        case .destructive: return Color(uiColor: .systemRed)
        }
    }
}

private struct AIStoredKey: View {
    let roomAI: RoomAIPresenter
    let request: RoomAIKeyRequest

    var body: some View {
        let failed = roomAI.failure == request.editor.provider.rawValue
        let problem = roomAI.failureText.isEmpty ? AICopy.notSaved() : roomAI.failureText
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
                if failed {
                    AIKeyFieldLabel(text: problem, isProblem: true)
                        .accessibilityIdentifier("ai.failure")
                        .onAppear { AccessibilityNotification.Announcement(problem).post() }
                }
                Text(AICopy.storedKey(request.status, owner: roomAI.keyOwnerName(request.editor.provider))).font(.body)
            }
            Spacer(minLength: 0)
            Image(systemName: ConclaveSymbols.checkmark)
                .font(.body.weight(.medium))
                .accessibilityHidden(true)
        }
        .padding(.horizontal, AIKeySheetMetrics.margin)
        .padding(.vertical, 6)
        .modifier(AIKeyFieldFrame(hasProblem: failed))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("ai.key")
        if request.status == RoomAIKeyStatus.mine { AIKeyTerms() }
    }
}

private struct AIRemoveKeyButton: View {
    let roomAI: RoomAIPresenter
    let provider: RoomAIProvider
    @State private var confirmsRemoval = false

    var body: some View {
        let isPending = roomAI.pending == provider.rawValue
        Button {
            confirmsRemoval = true
        } label: {
            AIKeyButtonLabel(title: ConclaveStrings.text("Remove key"), isPending: isPending, spinner: Color(uiColor: .systemRed))
        }
        .buttonStyle(AIKeyButtonStyle(kind: .destructive))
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
#endif
