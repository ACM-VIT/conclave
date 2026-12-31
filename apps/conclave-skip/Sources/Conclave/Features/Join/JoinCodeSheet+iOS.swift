#if os(iOS) && !SKIP
import SwiftUI

private enum JoinCodeSheetAnchor {
    static let rejoin = "join.row.rejoin"
    static let confirm = "join.row.confirm"
}

struct JoinCodeSheet: View {
    let premeeting: PremeetingPresenter
    @State private var input = ""
    @State private var showsInvalid = false
    @State private var invalidReveal = 0
    @State private var detent: PresentationDetent = .medium
    @FocusState private var isFocused: Bool
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isValid: Bool {
        EntryPolicies.isValidJoinInput(input)
    }

    private var suggestion: String? {
        premeeting.home.card.flatMap { $0.kind.canRejoin ? $0.roomLabel : nil }
    }

    private var seed: String {
        JoinRoomIdentityPolicy.seed(input: input, knownRoomIds: JoinRoomIdentityPolicy.knownRoomIds(home: premeeting.home))
    }

    private var rejoinSeed: String {
        JoinRoomIdentityPolicy.rejoinSeed(home: premeeting.home)
    }

    private var confirmsInForm: Bool {
        dynamicTypeSize.isAccessibilitySize || verticalSizeClass == .compact
    }

    private var inputBinding: Binding<String> {
        Binding(get: { input }, set: { newValue in
            input = EntryPolicies.sanitizeRoomInput(newValue)
            showsInvalid = false
        })
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    JoinCodeField(text: inputBinding, seed: seed, isFocused: $isFocused, onSubmit: submit) { pasted in
                        input = EntryPolicies.sanitizeRoomInput(pasted)
                        revealInvalid(EntryPolicies.showsInvalidJoinInput(input))
                    }
                    JoinCodeFooter(showsInvalid: showsInvalid)
                    if let suggestion {
                        JoinRejoinRow(title: suggestion, seed: rejoinSeed, action: { premeeting.rejoin() })
                            .id(JoinCodeSheetAnchor.rejoin)
                    }
                    if confirmsInForm {
                        JoinConfirmButton(isValid: isValid, action: submit)
                            .id(JoinCodeSheetAnchor.confirm)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .conclaveScreenBackground()
            .onChange(of: invalidReveal) {
                guard confirmsInForm else { return }
                withAnimation(ConclaveMotion.travel(ConclaveMotion.snap, reduceMotion: reduceMotion)) {
                    proxy.scrollTo(suggestion == nil ? JoinCodeSheetAnchor.confirm : JoinCodeSheetAnchor.rejoin)
                }
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            JoinSheetHeader(onCancel: { premeeting.dismissJoinSheet() })
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !confirmsInForm {
                JoinConfirmButton(isValid: isValid, action: submit)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .background(HostingTheme.background.ignoresSafeArea())
            }
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationBackground(HostingTheme.background)
        .presentationDragIndicator(.visible)
        .onChange(of: isFocused) {
            if isFocused {
                detent = .large
            }
        }
    }

    private func revealInvalid(_ invalid: Bool) {
        showsInvalid = invalid
        if invalid {
            invalidReveal += 1
        }
    }

    private func submit() {
        guard isValid else {
            revealInvalid(!input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            premeeting.submitJoinInput(input)
            return
        }
        premeeting.submitJoinInput(input)
    }
}

private struct JoinSheetHeader: View {
    let onCancel: () -> Void
    @Environment(\.verticalSizeClass) private var verticalSizeClass

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(ConclaveStrings.text("Join with a code"))
                .conclaveHeading(size: 22)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(ConclaveStrings.text("Cancel"), role: .cancel, action: onCancel)
                .buttonStyle(.borderless)
                .font(.body.weight(.semibold))
                .tint(HostingTheme.text)
                .fixedSize()
                .frame(minHeight: 44)
                .keyboardShortcut(.cancelAction)
                .accessibilityIdentifier("join.cancel")
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .padding(.horizontal, 20)
        .padding(.top, verticalSizeClass == .compact ? 8 : 24)
        .background(HostingTheme.background.ignoresSafeArea())
    }
}

private struct JoinCodeField: View {
    let text: Binding<String>
    let seed: String
    let isFocused: FocusState<Bool>.Binding
    let onSubmit: () -> Void
    let onPaste: (String) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            HStack(spacing: 12) {
                JoinRoomSlot(seed: seed)
                TextField(text: text, prompt: Text(ConclaveStrings.text("Code or Link")).foregroundStyle(HostingTheme.secondaryText)) {
                    Text(ConclaveStrings.text("Meeting Code or Link"))
                }
                .foregroundStyle(HostingTheme.text)
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.join)
                .onSubmit(onSubmit)
                .focused(isFocused)
                .accessibilityIdentifier("join.field")
            }
            PasteButton(payloadType: String.self) { strings in
                guard let first = strings.first else { return }
                onPaste(first)
            }
            .labelStyle(.titleOnly)
            .buttonBorderShape(.capsule)
            .tint(HostingTheme.text)
            .accessibilityIdentifier("join.paste")
        }
        .padding(.leading, 16)
        .padding(.trailing, 10)
        .padding(.vertical, 8)
        .frame(minHeight: 56)
        .conclaveCard()
        .contentShape(Rectangle())
        .onTapGesture { isFocused.wrappedValue = true }
    }
}

private struct JoinRejoinRow: View {
    let title: String
    let seed: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                if seed.isEmpty {
                    Image(systemName: ConclaveSymbols.arrowClockwise)
                        .frame(width: 28)
                        .accessibilityHidden(true)
                } else {
                    ConclaveAvatar(identity: ConclaveAvatarIdentity.fromSeed(seed), size: .mention, diameter: 28)
                        .accessibilityHidden(true)
                }
                Text(ConclaveStrings.format("Rejoin %@", title))
                    .fontWeight(.semibold)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .foregroundStyle(HostingTheme.coralText)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(minHeight: 56)
        }
        .buttonStyle(JoinRowButtonStyle())
        .accessibilityIdentifier("join.rejoinSuggestion")
    }
}

private struct JoinRowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? HostingTheme.control : HostingTheme.card)
            .conclaveCard()
            .contentShape(Rectangle())
    }
}

private struct JoinRoomSlot: View {
    let seed: String

    var body: some View {
        ZStack {
            if seed.isEmpty {
                Image(systemName: ConclaveSymbols.link)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 17, height: 17)
                    .foregroundStyle(HostingTheme.secondaryText)
            } else {
                ConclaveAvatar(identity: ConclaveAvatarIdentity.fromSeed(seed), size: .mention, diameter: 28)
                    .id(seed)
                    .transition(.scale(0.85).combined(with: .opacity))
            }
        }
        .frame(width: 28, height: 28)
        .animation(ConclaveMotion.snap, value: seed)
        .accessibilityHidden(true)
    }
}

private struct JoinCodeFooter: View {
    let showsInvalid: Bool

    var body: some View {
        if showsInvalid {
            Label(ConclaveStrings.text("This isn\u{2019}t a Conclave code or link."), systemImage: PremeetingSymbols.error)
                .font(.footnote)
                .foregroundStyle(HostingTheme.errorText)
                .accessibilityIdentifier("join.error")
        }
    }
}

private struct JoinConfirmButton: View {
    let isValid: Bool
    let action: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            ConclaveButton(ConclaveStrings.text("Join"), isEnabled: isValid, identifier: "join.confirm", action: action)
            LegalAgreementLine(agreement: .joining)
        }
    }
}
#endif
