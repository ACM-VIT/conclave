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
    @State private var showsWaiting = false
    @Environment(\.entryTransitionAnchors) private var anchors
    @FocusState private var isNameFocused: Bool

    private var isWide: Bool {
        viewportSize.width >= 640 && (horizontalSizeClass == .regular || verticalSizeClass == .compact)
    }

    private var isCentered: Bool {
        PremeetingLayoutPolicy.usesCenteredLayout(width: Double(viewportSize.width), horizontalRegular: horizontalSizeClass == .regular,
                                                  verticalRegular: verticalSizeClass == .regular)
    }

    private var joinsInScroll: Bool { dynamicTypeSize.isAccessibilitySize && !isCentered }

    private var revealsInviteCode: Bool {
        guard let identity = premeeting.lobbyIdentity, identity.routeId == route.id, identity.needsInviteCode, identity.inviteCodeInvalid,
              let status = premeeting.lobbyStatus, status.routeId == route.id else { return false }
        return status.mode == .editing || status.mode == .failed
    }

    private var revealsStatusReason: Bool {
        guard let status = premeeting.lobbyStatus, status.routeId == route.id else { return false }
        let reasonRows = LobbyStatusPolicy.rows(status: status, media: nil, supportsRationale: false, offersAppInfo: false)
        if reasonRows.contains(where: { $0.kind == .issue }) { return true }
        let refused = status.mode == .editing && [LobbyIssue.roomNotFound, .signInRequired, .failedServerText].contains(status.issue)
        guard status.mode == .failed || refused else { return false }
        let isSignedIn = premeeting.lobbyIdentity?.routeId == route.id && premeeting.lobbyIdentity?.isSignedIn == true
        return LobbyStatusCopy.line(status: status, isSignedIn: isSignedIn) != nil
    }

    private var mode: LobbyMode {
        guard let status = premeeting.lobbyStatus, status.routeId == route.id else { return .editing }
        return status.mode
    }

    var body: some View {
        ZStack {
            lobby
                .accessibilityHidden(showsWaiting)
            if showsWaiting {
                LobbyWaitingView(premeeting: premeeting, routeId: route.id)
                    .transition(.opacity)
            }
        }
        .animation(ConclaveMotion.crossFade, value: showsWaiting)
        .background(HostingTheme.background.ignoresSafeArea())
        .navigationTitle(premeeting.lobbyLink?.roomLabel ?? route.roomId)
        .toolbar(.hidden, for: .navigationBar)
        .background { ConclaveSwipeBack(isEnabled: mode == .editing || mode == .failed) }
        .onChange(of: mode, initial: true) { _, next in
            let shows = LobbyStatusPolicy.showsWaitingScreen(wasShown: showsWaiting, mode: next)
            guard shows != showsWaiting else { return }
            if shows { isNameFocused = false }
            anchors?.isCovered = shows
            showsWaiting = shows
        }
        .task(id: route.id) {
            premeeting.lobbyDidAppear(routeId: route.id)
        }
        .onDisappear {
            anchors?.isCovered = false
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
            .onChange(of: revealsStatusReason) { _, reveals in
                guard reveals, dynamicTypeSize.isAccessibilitySize else { return }
                withAnimation(ConclaveMotion.travel(ConclaveMotion.snap, reduceMotion: reduceMotion)) {
                    proxy.scrollTo(LobbyScrollAnchor.status, anchor: .top)
                }
            }
            .task(id: revealsInviteCode) {
                guard revealsInviteCode else { return }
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
        let isPromotion = premeeting.lobbyStatus?.intent == LobbyIntent.promotion
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 0) {
                LobbyHeading(premeeting: premeeting)
                LobbyStatusSection(premeeting: premeeting, nameFocused: nameFocus.wrappedValue)
            }
            .id(LobbyScrollAnchor.status)
            LobbyDetailsCard(premeeting: premeeting, isPromotion: isPromotion, nameFocus: nameFocus)
            if !isPromotion {
                LobbyInviteCodeSection(premeeting: premeeting)
                    .id(LobbyScrollAnchor.invite)
            }
        }
        .modifier(LobbyInviteAnnouncement(premeeting: premeeting, isPromotion: isPromotion))
    }
}

private struct LobbyHeading: View {
    let premeeting: PremeetingPresenter

    private var title: String {
        switch premeeting.lobbyStatus?.intent {
        case .newMeeting:
            return ConclaveStrings.text("New meeting")
        case .promotion:
            return ConclaveStrings.text("Join as a Speaker")
        case .join, .rejoin, .resume, .none:
            return ConclaveStrings.text("Ready to join?")
        }
    }

    private var subtitle: String {
        guard premeeting.lobbyStatus?.intent != .newMeeting else { return "" }
        let presence = EntryStatusCopy.subtitle(status: premeeting.lobbyStatus, presence: premeeting.lobbyPresence)
        return [premeeting.lobbyLink?.roomLabel ?? "", presence].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }

    private var isGuest: Bool {
        guard premeeting.lobbyStatus?.intent != .promotion, let identity = premeeting.lobbyIdentity else { return false }
        return !identity.isSignedIn
    }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 12) {
                words(wraps: false)
                Spacer(minLength: 0)
                signIn
            }
            VStack(alignment: .leading, spacing: 8) {
                words(wraps: true)
                signIn
            }
        }
        .padding(.horizontal, 20)
    }

    private func words(wraps: Bool) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title)
                .conclaveHeading(size: 23)
                .lineLimit(wraps ? nil : 1)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("lobby.title")
            if !subtitle.isEmpty {
                Text(subtitle)
                    .font(.callout)
                    .foregroundStyle(HostingTheme.secondaryText)
                    .lineLimit(wraps ? nil : 1)
                    .accessibilityIdentifier("lobby.subtitle")
            }
        }
    }

    @ViewBuilder
    private var signIn: some View {
        if isGuest {
            ConclaveSignInButton(identifier: "lobby.signIn") { premeeting.openAccount() }
                .padding(.top, -6)
        }
    }
}

private struct LobbyDetailsCard: View {
    let premeeting: PremeetingPresenter
    let isPromotion: Bool
    let nameFocus: FocusState<Bool>.Binding

    var body: some View {
        let showsInput = premeeting.lobbyAudio?.showsInputRow ?? false
        LobbyGroupedSection {
            if !isPromotion, let identity = premeeting.lobbyIdentity {
                if identity.isSignedIn {
                    LobbyAccountNameRow(name: identity.accountName, onSwitch: { premeeting.openAccount() })
                } else {
                    LobbyGuestNameRow(premeeting: premeeting, identity: identity, nameFocus: nameFocus)
                }
                ConclaveCardDivider()
            }
            LobbyAudioRouteRow(premeeting: premeeting)
            if showsInput {
                ConclaveCardDivider()
                LobbyMicrophoneInputRow(premeeting: premeeting)
            }
            if !isPromotion, let link = premeeting.lobbyLink, link.canShare, !link.meetingLink.isEmpty {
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

private struct LobbyInviteCodeSection: View {
    let premeeting: PremeetingPresenter
    @State private var code = ""

    var body: some View {
        if let identity = premeeting.lobbyIdentity, identity.needsInviteCode {
            LobbyGroupedSection(footer: identity.inviteCodeInvalid ? LobbyInviteCopy.invalid : ConclaveStrings.text("Enter the invite code from the host."),
                                footerIdentifier: identity.inviteCodeInvalid ? "lobby.invite.error" : "lobby.invite.footer") {
                LobbyGroupedRow {
                    TextField(text: $code, prompt: Text(ConclaveStrings.text("Invite Code")).foregroundStyle(HostingTheme.secondaryText)) {
                        Text(ConclaveStrings.text("Invite Code"))
                    }
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.join)
                        .onSubmit { premeeting.startOrJoin() }
                        .accessibilityIdentifier("lobby.invite")
                }
            }
            .task(id: identity.routeId) {
                if code != premeeting.inviteCode {
                    code = premeeting.inviteCode
                }
            }
            .onChange(of: code) {
                premeeting.setInviteCode(code)
            }
        }
    }
}

private struct LobbyInviteAnnouncement: ViewModifier {
    let premeeting: PremeetingPresenter
    let isPromotion: Bool

    func body(content: Content) -> some View {
        let identity = premeeting.lobbyIdentity
        let wrongCode = !isPromotion && identity?.needsInviteCode == true && identity?.inviteCodeInvalid == true
        content
            .onChange(of: wrongCode) { _, isWrong in
                if isWrong { EntryStatusAnnouncer.announce(LobbyInviteCopy.invalid) }
            }
    }
}

enum LobbyInviteCopy {
    static var invalid: String { ConclaveStrings.text("That code didn\u{2019}t work") }
}

enum LobbyPrimaryCopy {
    static func title(_ intent: LobbyIntent) -> String {
        switch intent {
        case .newMeeting:
            return ConclaveStrings.text("Start Meeting")
        case .promotion:
            return ConclaveStrings.text("Join as a Speaker")
        case .join, .rejoin, .resume:
            return ConclaveStrings.text("Join")
        }
    }

    static func reason(_ raw: String) -> String? {
        switch LobbyPrimaryReason(rawValue: raw) ?? LobbyPrimaryReason.none {
        case .nameMissingJoin, .nameMissingStart:
            return ConclaveStrings.text("Add your name")
        case .offline:
            return ConclaveStrings.text("You\u{2019}re offline")
        case .updateRequired, .none:
            return nil
        }
    }
}

enum LobbyPresenceCopy {
    static func text(_ presence: LobbyPresenceSnapshot?) -> String {
        guard let presence else { return "" }
        switch presence.kind {
        case .hidden:
            return ""
        case .checking:
            return ConclaveStrings.text("Checking who\u{2019}s here")
        case .empty:
            return ConclaveStrings.text("No one here yet")
        case .count:
            return ConclaveStrings.format("%lld people here", presence.count)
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
            if status?.intent == LobbyIntent.promotion {
                Button(ConclaveStrings.text("Cancel"), role: .cancel) { premeeting.cancelPromotion() }
                    .accessibilityIdentifier("lobby.promotion.cancel")
            } else if status?.mode == .connecting || status?.mode == .waiting {
                Button(ConclaveStrings.text("Cancel"), role: .cancel) { premeeting.cancelJoin() }
                    .accessibilityIdentifier("lobby.cancel")
            } else {
                ConclaveBackButton { dismiss() }
            }
        } trailing: {
            MeetingShareLinkButton(premeeting: premeeting)
        }
    }
}
#endif
