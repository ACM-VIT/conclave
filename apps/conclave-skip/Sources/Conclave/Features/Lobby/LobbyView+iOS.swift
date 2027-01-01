#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct LobbyView: View {
    let route: PremeetingRoute
    let premeeting: PremeetingPresenter
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var viewportSize = CGSize(width: 390, height: 667)
    @State private var visibleHeight: CGFloat = 0
    @State private var nameRevealed = false
    @FocusState private var isNameFocused: Bool

    private var isWide: Bool {
        viewportSize.width >= 640 && (horizontalSizeClass == .regular || verticalSizeClass == .compact)
    }

    private var isCentered: Bool {
        PremeetingLayoutPolicy.usesCenteredLayout(width: Double(viewportSize.width), horizontalRegular: horizontalSizeClass == .regular,
                                                  verticalRegular: verticalSizeClass == .regular)
    }

    private var joinsInScroll: Bool { dynamicTypeSize.isAccessibilitySize && !isCentered }

    private var card: EntryCard? {
        guard let status = premeeting.lobbyStatus, status.routeId == route.id else { return nil }
        return status.card
    }

    private var isBusy: Bool { card?.isBusy ?? false }

    private var revealsWords: String {
        guard dynamicTypeSize.isAccessibilitySize, let card, !EntryCardPolicy.isReady(card.title), card.title != .inviteCode else { return "" }
        return card.title.rawValue + card.detail.rawValue
    }

    var body: some View {
        lobby
            .background(HostingTheme.background.ignoresSafeArea())
            .navigationTitle(premeeting.lobbyLink?.roomLabel ?? route.roomId)
            .toolbar(.hidden, for: .navigationBar)
            .background { ConclaveSwipeBack(isEnabled: !isBusy) }
            .onChange(of: isBusy) { _, busy in
                if busy { isNameFocused = false }
            }
            .task(id: route.id) {
                premeeting.lobbyDidAppear(routeId: route.id)
            }
            .onDisappear {
                premeeting.lobbyDidDisappear(routeId: route.id)
            }
    }

    private var lobby: some View {
        let layout = isWide
            ? AnyLayout(HStackLayout(alignment: .top, spacing: 24))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 22))
        let centered = isCentered
        return ScrollViewReader { proxy in
            ScrollView {
                if centered {
                    LobbyCenteredComposition(premeeting: premeeting, routeId: route.id, width: viewportSize.width,
                                             visibleHeight: visibleHeight, nameFocus: $isNameFocused)
                } else {
                    layout {
                        LobbyPreviewCard(premeeting: premeeting, isWide: isWide, visibleHeight: viewportSize.height)
                            .frame(maxWidth: isWide ? 560 : .infinity)
                            .padding(.horizontal, isWide ? 0 : 20)
                        VStack(alignment: .leading, spacing: 4) {
                            LobbyControlsColumn(premeeting: premeeting, nameFocus: $isNameFocused)
                            if joinsInScroll {
                                EntryStatusBlock(premeeting: premeeting, routeId: route.id)
                            }
                        }
                        .frame(minWidth: isWide ? 360 : nil, maxWidth: isWide ? 420 : .infinity)
                    }
                    .padding(.horizontal, isWide ? 20 : 0)
                    .padding(.top, 4)
                    .padding(.bottom, 12)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .conclaveScreenBackground()
            .background {
                LobbyKeyboardDismissTap(isEnabled: isNameFocused) { isNameFocused = false }
            }
            .scrollDismissesKeyboard(.interactively)
            .accessibilityIdentifier("lobby")
            .onGeometryChange(for: CGSize.self) { $0.size } action: {
                if viewportSize != $0 { viewportSize = $0 }
            }
            .onGeometryChange(for: CGFloat.self) {
                $0.size.height - $0.safeAreaInsets.top - $0.safeAreaInsets.bottom
            } action: { height in
                let shrank = height < visibleHeight
                visibleHeight = height
                if shrank && isNameFocused && !nameRevealed {
                    nameRevealed = true
                    withAnimation(ConclaveMotion.travel(ConclaveMotion.snap, reduceMotion: reduceMotion)) {
                        proxy.scrollTo(LobbyScrollAnchor.name, anchor: LobbyScrollAnchor.nameReveal)
                    }
                }
            }
            .onChange(of: revealsWords) { _, words in
                guard !words.isEmpty else { return }
                withAnimation(ConclaveMotion.travel(ConclaveMotion.snap, reduceMotion: reduceMotion)) {
                    proxy.scrollTo(LobbyScrollAnchor.status, anchor: .top)
                }
            }
            .task(id: card?.title == .inviteCode) {
                guard card?.title == .inviteCode else { return }
                await Task.yield()
                withAnimation(ConclaveMotion.travel(ConclaveMotion.snap, reduceMotion: reduceMotion)) {
                    proxy.scrollTo(LobbyScrollAnchor.invite, anchor: .bottom)
                }
            }
        }
        .onChange(of: isNameFocused) {
            if !isNameFocused { nameRevealed = false }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            LobbyTopBar(premeeting: premeeting, routeId: route.id)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !centered && !joinsInScroll {
                EntryStatusBlock(premeeting: premeeting, routeId: route.id)
                    .background(HostingTheme.background.ignoresSafeArea())
            }
        }
    }
}

private struct LobbyCenteredComposition: View {
    let premeeting: PremeetingPresenter
    let routeId: Int
    let width: CGFloat
    let visibleHeight: CGFloat
    let nameFocus: FocusState<Bool>.Binding

    var body: some View {
        let previewWidth = CGFloat(PremeetingLayoutPolicy.lobbyPreviewWidth(width: Double(width)))
        HStack(alignment: .center, spacing: CGFloat(PremeetingLayoutPolicy.lobbySpacing)) {
            LobbyPreviewCard(premeeting: premeeting, isWide: true, visibleHeight: visibleHeight, roomy: true)
                .frame(width: previewWidth)
            VStack(alignment: .leading, spacing: 8) {
                LobbyControlsColumn(premeeting: premeeting, nameFocus: nameFocus)
                EntryStatusBlock(premeeting: premeeting, routeId: routeId)
            }
            .padding(.horizontal, -20)
            .frame(width: CGFloat(PremeetingLayoutPolicy.lobbyColumnWidth))
        }
        .padding(.vertical, 24)
        .frame(maxWidth: .infinity, minHeight: max(0, visibleHeight), alignment: .center)
    }
}

private enum LobbyScrollAnchor {
    case name
    case status
    case invite

    static let nameReveal = UnitPoint(x: 0.5, y: 0.3)
}

private struct LobbyControlsColumn: View {
    let premeeting: PremeetingPresenter
    let nameFocus: FocusState<Bool>.Binding

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 0) {
                LobbyHeading(premeeting: premeeting)
                LobbyStatusSection(premeeting: premeeting)
            }
            .id(LobbyScrollAnchor.status)
            LobbyDetailsCard(premeeting: premeeting, nameFocus: nameFocus)
        }
    }
}

private struct LobbyHeading: View {
    let premeeting: PremeetingPresenter
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private static let detailLines = 2

    private var isGuest: Bool {
        guard premeeting.lobbyStatus?.intent != .promotion, let identity = premeeting.lobbyIdentity else { return false }
        return !identity.isSignedIn
    }

    var body: some View {
        if let card = premeeting.lobbyStatus?.card {
            let stacked = dynamicTypeSize.isAccessibilitySize
            let place = LobbyCardCopy.place(room: premeeting.lobbyLink?.roomLabel ?? "", presence: premeeting.lobbyPresence)
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .top, spacing: 12) {
                    LobbyCardLine(text: LobbyCardCopy.title(card.title), others: EntryCardTitle.allCases.map(LobbyCardCopy.title)) {
                        $0.conclaveHeading(size: 23)
                    }
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("lobby.title")
                    if isGuest && !stacked {
                        signIn(card)
                            .padding(.top, -6)
                            .padding(.bottom, -24)
                    }
                }
                LobbyCardLine(text: LobbyCardCopy.detail(card, place: place),
                              others: [place] + EntryCardDetail.allCases.filter(\.hasFixedWords).map { LobbyCardCopy.detail($0) },
                              lines: card.detail == .serverText ? Self.detailLines : 1, reservedLines: Self.detailLines) {
                    $0.font(stacked ? .callout : .callout.leading(.tight)).foregroundStyle(HostingTheme.secondaryText)
                }
                .accessibilityIdentifier("lobby.subtitle")
                if isGuest && stacked {
                    signIn(card)
                }
            }
            .padding(.horizontal, 20)
        }
    }

    private func signIn(_ card: EntryCard) -> some View {
        ConclaveSignInButton(identifier: "lobby.signIn") { premeeting.openAccount() }
            .opacity(card.showsSignIn ? 1 : 0)
            .disabled(!card.showsSignIn)
            .accessibilityHidden(!card.showsSignIn)
    }
}

private struct LobbyCardLine<Styled: View>: View {
    let text: String
    let others: [String]
    var lines = 1
    var reservedLines = 1
    let style: (Text) -> Styled
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var wraps: Bool { dynamicTypeSize.isAccessibilitySize }

    private var measured: [String] {
        guard wraps else { return [String(repeating: "\n", count: reservedLines - 1) + " "] }
        return others.contains(text) ? others : others + [text]
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            ForEach(measured, id: \.self) { other in
                style(Text(other))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .hidden()
        .accessibilityHidden(true)
        .overlay(alignment: .topLeading) {
            style(Text(text))
                .lineLimit(wraps ? nil : lines)
                .minimumScaleFactor(0.75)
        }
    }
}

private struct LobbyDetailsCard: View {
    let premeeting: PremeetingPresenter
    let nameFocus: FocusState<Bool>.Binding

    var body: some View {
        let isPromotion = premeeting.lobbyStatus?.intent == .promotion
        let isBusy = premeeting.lobbyStatus?.card.isBusy ?? false
        LobbyGroupedSection {
            if !isPromotion, let identity = premeeting.lobbyIdentity {
                Group {
                    if identity.isSignedIn {
                        LobbyAccountNameRow(name: identity.accountName, onSwitch: { premeeting.openAccount() })
                    } else {
                        LobbyGuestNameRow(premeeting: premeeting, identity: identity, nameFocus: nameFocus)
                    }
                }
                .disabled(isBusy)
                ConclaveCardDivider()
            }
            LobbyAudioRouteRow(premeeting: premeeting)
            if premeeting.lobbyAudio?.showsInputRow == true {
                ConclaveCardDivider()
                LobbyMicrophoneInputRow(premeeting: premeeting)
            }
            if !isPromotion, premeeting.lobbyIdentity?.needsInviteCode == true {
                ConclaveCardDivider()
                LobbyInviteCodeRow(premeeting: premeeting)
                    .disabled(isBusy)
                    .id(LobbyScrollAnchor.invite)
            } else if !isPromotion, let link = premeeting.lobbyLink, link.canShare, !link.meetingLink.isEmpty {
                ConclaveCardDivider()
                MeetingLinkRow(premeeting: premeeting)
            }
        }
    }
}

private struct LobbyAccountNameRow: View {
    let name: String
    let onSwitch: () -> Void

    var body: some View {
        LobbyDetailRow(title: ConclaveStrings.text("Name"), value: name) {
            Button(ConclaveStrings.text("Switch"), action: onSwitch)
                .buttonStyle(.borderless)
                .fontWeight(.semibold)
                .tint(HostingTheme.coralText)
                .frame(minHeight: 44)
                .accessibilityIdentifier("lobby.identity.switch")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("lobby.identity")
    }
}

private struct LobbyKeyboardDismissTap: UIViewRepresentable {
    let isEnabled: Bool
    let onTap: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onTap: onTap) }

    func makeUIView(context: Context) -> WindowObserver {
        let view = WindowObserver()
        view.isUserInteractionEnabled = false
        let coordinator = context.coordinator
        coordinator.setEnabled(isEnabled)
        view.onWindowChanged = { [weak coordinator] window in coordinator?.attach(to: window) }
        return view
    }

    func updateUIView(_ view: WindowObserver, context: Context) {
        context.coordinator.onTap = onTap
        context.coordinator.setEnabled(isEnabled)
        context.coordinator.attach(to: view.window)
    }

    static func dismantleUIView(_ view: WindowObserver, coordinator: Coordinator) {
        coordinator.attach(to: nil)
        view.onWindowChanged = nil
    }

    final class WindowObserver: UIView {
        var onWindowChanged: ((UIWindow?) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            onWindowChanged?(window)
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var onTap: () -> Void
        private weak var window: UIWindow?
        private lazy var tap: UITapGestureRecognizer = {
            let gesture = UITapGestureRecognizer(target: self, action: #selector(dismissKeyboard))
            gesture.cancelsTouchesInView = false
            gesture.delegate = self
            return gesture
        }()

        init(onTap: @escaping () -> Void) { self.onTap = onTap }

        func attach(to window: UIWindow?) {
            guard self.window !== window else { return }
            self.window?.removeGestureRecognizer(tap)
            self.window = window
            window?.addGestureRecognizer(tap)
        }

        func setEnabled(_ enabled: Bool) { tap.isEnabled = enabled }

        @objc private func dismissKeyboard() { onTap() }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            var view = touch.view
            while let current = view {
                if current is UITextField || current is UITextView { return false }
                view = current.superview
            }
            return true
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            true
        }
    }
}

private struct LobbyGuestNameRow: View {
    let premeeting: PremeetingPresenter
    let identity: LobbyIdentitySnapshot
    let nameFocus: FocusState<Bool>.Binding
    @State private var name = ""
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(spacing: 12))
        LobbyGroupedRow {
            HStack(spacing: 8) {
                layout {
                    Text(ConclaveStrings.text("Name"))
                        .accessibilityHidden(true)
                    ConclaveTextField(ConclaveStrings.text("Your Name"), text: $name, kind: .name, identifier: "lobby.name") {
                        nameFocus.wrappedValue = false
                    }
                    .focused(nameFocus)
                    .multilineTextAlignment(stacked ? .leading : .trailing)
                    .foregroundStyle(nameFocus.wrappedValue ? HostingTheme.text : HostingTheme.secondaryText)
                }
                ConclaveCharacterCounter(count: name.count, limit: identity.nameLimit,
                                         visibleFrom: DisplayNamePolicy.counterThreshold,
                                         identifier: "lobby.name.counter")
                Image(systemName: ConclaveSymbols.pencil)
                    .foregroundStyle(HostingTheme.secondaryText)
                    .frame(width: 24)
                    .accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { nameFocus.wrappedValue = true }
        .id(LobbyScrollAnchor.name)
        .task(id: identity.routeId) {
            if name != identity.guestName {
                name = identity.guestName
            }
        }
        .onChange(of: name) {
            let capped = DisplayNamePolicy.capped(name)
            if capped != name {
                name = capped
                return
            }
            premeeting.setGuestName(name)
        }
    }
}

private struct LobbyInviteCodeRow: View {
    let premeeting: PremeetingPresenter
    @State private var code = ""

    var body: some View {
        LobbyGroupedRow {
            TextField(text: $code, prompt: Text(ConclaveStrings.text("Invite Code")).foregroundStyle(HostingTheme.secondaryText)) {
                Text(ConclaveStrings.text("Invite Code"))
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.join)
            .onSubmit { premeeting.pressCardButton() }
            .accessibilityIdentifier("lobby.invite")
        }
        .task(id: premeeting.lobbyIdentity?.routeId) {
            if code != premeeting.inviteCode {
                code = premeeting.inviteCode
            }
        }
        .onChange(of: code) {
            premeeting.setInviteCode(code)
        }
    }
}

private struct LobbyTopBar: View {
    let premeeting: PremeetingPresenter
    let routeId: Int
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let status = premeeting.lobbyStatus?.routeId == routeId ? premeeting.lobbyStatus : nil
        ConclaveTopBar {
            if status?.card.leading == .cancel {
                Button(ConclaveStrings.text("Cancel"), role: .cancel) { premeeting.cancelJoin() }
                    .keyboardShortcut(.cancelAction)
                    .accessibilityIdentifier(status?.intent == .promotion ? "lobby.promotion.cancel" : "lobby.cancel")
            } else {
                ConclaveBackButton { dismiss() }
            }
        } trailing: {
            MeetingShareLinkButton(premeeting: premeeting)
        }
    }
}
#endif
