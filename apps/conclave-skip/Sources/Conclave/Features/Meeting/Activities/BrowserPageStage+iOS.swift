#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct BrowserPageStage: View {
    let page: BrowserPagePresenter
    let keyboardTopY: CGFloat?
    let onShowVideo: () -> Void
    let onTapped: () -> Void
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isStageCovered) private var isStageCovered

    private var isSeen: Bool { scenePhase != .background && !isStageCovered }

    var body: some View {
        let model = page.model
        VStack(spacing: 0) {
            BrowserPageBar(page: page, model: model, isTyping: page.isTyping, onShowVideo: onShowVideo)
            Rectangle()
                .fill(HostingTheme.inCallBorder)
                .frame(height: 1)
                .accessibilityHidden(true)
            BrowserPageArea(page: page, model: model, onShowVideo: onShowVideo)
                .modifier(KeyboardOverlapAvoidance(keyboardTopY: keyboardTopY))
                .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                    page.setStage(width: Double(size.width), height: Double(size.height))
                }
        }
        .onAppear {
            page.onTapped = onTapped
            page.setOnScreen(isSeen)
        }
        .onDisappear { page.setOnScreen(false) }
        .onChange(of: isSeen) { _, isSeen in page.setOnScreen(isSeen) }
        .onChange(of: model.notice) { _, notice in
            if let text = BrowserPageCopy.notice(notice), notice != .opening {
                UIAccessibility.post(notification: .announcement, argument: text)
            }
        }
        .onChange(of: page.note) { _, note in
            if let text = BrowserPageCopy.note(note) { UIAccessibility.post(notification: .announcement, argument: text) }
        }
    }
}

struct BrowserPageBar: View {
    let page: BrowserPagePresenter
    let model: BrowserPageModel
    let isTyping: Bool
    let onShowVideo: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var draft = ""
    @State private var isEditing = false
    @State private var isWide = false
    @State private var confirmsClose = false
    @FocusState private var isFocused: Bool

    var body: some View {
        Group {
            if isEditing {
                editor
            } else if typeSize.isAccessibilitySize {
                VStack(spacing: 4) {
                    address
                    HStack(spacing: 0) {
                        leading
                        Spacer(minLength: 0)
                        trailing
                    }
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                }
            } else {
                HStack(spacing: 0) {
                    leading
                    address
                    trailing
                }
            }
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 4)
        .frame(minHeight: 52)
        .onGeometryChange(for: Bool.self) { $0.size.width >= BrowserPageMetrics.wideBar } action: { isWide = $0 }
        .onChange(of: model.canUse) { _, canUse in
            if !canUse { stopEditing() }
        }
        .onChange(of: isFocused) { _, focused in
            if !focused { stopEditing() }
        }
        .confirmationDialog(ConclaveStrings.text("Close the Shared Browser for Everyone?"), isPresented: $confirmsClose,
                            titleVisibility: .visible) {
            Button(ConclaveStrings.text("Close"), role: .destructive) { page.close() }
            Button(ConclaveStrings.text("Cancel"), role: .cancel) {}
        }
    }

    @ViewBuilder private var leading: some View {
        if model.canUse {
            ActivityToolButton(title: ConclaveStrings.text("Back"), systemImage: "chevron.backward", isSelected: false, isPending: false,
                               isEnabled: model.canGoBack, identifier: "browser.back") { page.control(.back) }
            if isWide {
                ActivityToolButton(title: ConclaveStrings.text("Forward"), systemImage: "chevron.forward", isSelected: false,
                                   isPending: false, isEnabled: model.canGoForward, identifier: "browser.forward") {
                    page.control(.forward)
                }
            }
            ActivityToolButton(title: ConclaveStrings.text("Reload"), systemImage: ConclaveSymbols.arrowClockwise, isSelected: false,
                               isPending: model.isLoading, isEnabled: true, identifier: "browser.reload") { page.control(.reload) }
        }
    }

    @ViewBuilder private var trailing: some View {
        if model.canUse {
            ActivityToolButton(title: ConclaveStrings.text(isTyping ? "Hide Keyboard" : "Keyboard"), systemImage: ConclaveSymbols.keyboard,
                               isSelected: isTyping, isPending: false, isEnabled: model.notice != .unreachable,
                               identifier: "browser.keyboard") { page.setTyping(!isTyping) }
        }
        if model.canUse || model.isHost {
            menu
        } else {
            ActivityToolButton(title: ConclaveStrings.text("Show Video"), systemImage: ConclaveSymbols.videoFill, isSelected: false,
                               isPending: false, isEnabled: true, identifier: "stage.activity.showVideo", action: onShowVideo)
        }
    }

    @ViewBuilder private var address: some View {
        let sharer = BrowserPageCopy.sharer(model)
        let lines = VStack(alignment: .leading, spacing: 0) {
            Text(model.site)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(HostingTheme.token(DesignTokens.iosInCallText))
                .truncationMode(.head)
            if !sharer.isEmpty {
                Text(sharer)
                    .font(.caption)
                    .foregroundStyle(HostingTheme.inCallTextSecondary)
                    .truncationMode(.middle)
            }
        }
        .lineLimit(1)
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        if model.canUse {
            Button(action: startEditing) {
                lines
                    .background(HostingTheme.token(DesignTokens.iosInCallSurfaceRaised),
                                in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 4)
            .accessibilityLabel(ConclaveStrings.format("Address: %@", model.address))
            .accessibilityValue(sharer)
            .accessibilityIdentifier("browser.address")
        } else {
            lines
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(model.site)
                .accessibilityValue(sharer)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("browser.site")
        }
    }

    private var editor: some View {
        HStack(spacing: 0) {
            TextField(ConclaveStrings.text("Website"), text: $draft)
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .focused($isFocused)
                .font(.body)
                .foregroundStyle(HostingTheme.token(DesignTokens.iosInCallText))
                .tint(HostingTheme.inCallCoralText)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(HostingTheme.token(DesignTokens.iosInCallSurfaceRaised),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .padding(.leading, 4)
                .onSubmit(go)
                .onChange(of: draft) { _, _ in page.clearProblem() }
                .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { note in
                    (note.object as? UITextField)?.selectAll(nil)
                }
                .accessibilityIdentifier("browser.addressField")
            Button(ConclaveStrings.text("Cancel"), action: stopEditing)
                .font(.body)
                .foregroundStyle(HostingTheme.token(DesignTokens.iosInCallText))
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
                .accessibilityIdentifier("browser.cancelEditing")
        }
    }

    private var menu: some View {
        Menu {
            if model.canUse {
                if !isWide {
                    Button(ConclaveStrings.text("Forward"), systemImage: "chevron.forward") { page.control(.forward) }
                        .disabled(!model.canGoForward)
                }
                Button(ConclaveStrings.text("Copy"), systemImage: "doc.on.doc") { page.copy() }
                PasteButton(payloadType: String.self) { page.paste($0.joined(separator: "\n")) }
            }
            Button(ConclaveStrings.text("Show Video"), systemImage: ConclaveSymbols.videoFill, action: onShowVideo)
            if model.isHost {
                Section(ConclaveStrings.text("Who can use it")) {
                    Toggle(ConclaveStrings.text("Everyone"), isOn: allows(.everyone))
                    Toggle(BrowserPageCopy.onlySharer(model), isOn: allows(.sharer))
                }
                Section {
                    Button(ConclaveStrings.text("Close"), systemImage: "xmark", role: .destructive) { confirmsClose = true }
                        .disabled(model.isClosing)
                }
            }
        } label: {
            ActivityToolGlyph(systemImage: ConclaveSymbols.ellipsis, isSelected: false, isPending: model.isClosing)
        }
        .accessibilityLabel(ConclaveStrings.text("More Shared Browser Actions"))
        .accessibilityIdentifier("browser.menu")
    }

    private func allows(_ access: SharedBrowserAccess) -> Binding<Bool> {
        Binding(get: { model.access == access }, set: { _ in page.setAccess(access) })
    }

    private func startEditing() {
        page.setTyping(false)
        draft = model.address
        isEditing = true
        isFocused = true
    }

    private func stopEditing() {
        page.clearProblem()
        isFocused = false
        isEditing = false
    }

    private func go() {
        if page.open(draft) {
            isEditing = false
        } else {
            isFocused = true
        }
    }
}

struct BrowserPageArea: View {
    let page: BrowserPagePresenter
    let model: BrowserPageModel
    let onShowVideo: () -> Void

    var body: some View {
        ZStack {
            BrowserPageSurfaceView(page: page, model: model, isTyping: page.isTyping, label: BrowserPageCopy.picture(model))
                .accessibilityHidden(isCovered)
            if isCovered {
                Rectangle()
                    .fill(HostingTheme.token(DesignTokens.iosInCallTile))
                    .accessibilityHidden(true)
            }
            switch model.notice {
            case .unreachable, .undrawable:
                ActivityFailureBlock(title: BrowserPageCopy.notice(model.notice) ?? "", detail: nil, showsRetry: model.canTryAgain,
                                     identifier: "browser.failed", retryIdentifier: "browser.tryAgain",
                                     showVideoIdentifier: "browser.failedShowVideo", onRetry: { page.tryAgain() },
                                     onShowVideo: onShowVideo)
            case .opening, .reconnecting:
                if isCovered {
                    ActivityLoadingBlock(title: BrowserPageCopy.notice(model.notice) ?? "", identifier: "browser.loading")
                }
            case .none:
                EmptyView()
            }
            if let chip = chip {
                ConclaveStageChip(title: chip, identifier: "browser.chip")
                    .background(HostingTheme.token(DesignTokens.iosInCallSurface), in: Capsule())
                    .padding(10)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .allowsHitTesting(false)
            }
        }
        .clipped()
    }

    private var isCovered: Bool {
        switch model.notice {
        case .none: return false
        case .reconnecting: return !model.hasPicture
        case .opening, .unreachable, .undrawable: return true
        }
    }

    private var chip: String? {
        if let problem = ActivitiesCopy.validation(model.problem) { return problem }
        if model.didNotOpen { return ActivitiesCopy.failure(.navigateFailed) }
        if model.notice == .reconnecting && model.hasPicture { return BrowserPageCopy.notice(.reconnecting) }
        return BrowserPageCopy.note(page.note)
    }
}

enum BrowserPageMetrics {
    static let wideBar: CGFloat = 480
}

enum BrowserPageCopy {
    static func sharer(_ model: BrowserPageModel) -> String {
        if model.isYouSharing || model.sharerName.isEmpty { return "" }
        return ConclaveStrings.format("Shared by %@", model.sharerName)
    }

    static func onlySharer(_ model: BrowserPageModel) -> String {
        model.isYouSharing ? ConclaveStrings.text("Only me") : ConclaveStrings.format("Only %@", model.sharerName)
    }

    static func picture(_ model: BrowserPageModel) -> String {
        ConclaveStrings.format("Shared browser, %@", model.title.isEmpty ? model.site : model.title)
    }

    static func notice(_ notice: BrowserPageNotice) -> String? {
        switch notice {
        case .none: return nil
        case .opening: return ConclaveStrings.text("Opening page")
        case .reconnecting: return ConclaveStrings.text("Reconnecting")
        case .unreachable: return ConclaveStrings.text("Couldn’t reach the page")
        case .undrawable: return ConclaveStrings.text("Couldn’t show the page")
        }
    }

    static func note(_ note: BrowserPageNote) -> String? {
        switch note {
        case .none: return nil
        case .copied: return ConclaveStrings.text("Copied")
        case .nothingSelected: return ConclaveStrings.text("Nothing selected")
        }
    }
}
#endif
