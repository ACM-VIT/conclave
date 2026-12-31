#if os(iOS) && !SKIP
import SwiftUI

struct WebinarLandingView: View {
    let route: PremeetingRoute
    let premeeting: PremeetingPresenter
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let snapshot = premeeting.webinar?.routeId == route.id ? premeeting.webinar : nil
        let isJoining = snapshot?.card?.button == .joining
        Group {
            if let snapshot, let card = snapshot.card {
                WebinarPage(snapshot: snapshot, card: card, premeeting: premeeting)
            } else {
                ConclaveLoadingStatus(label: ConclaveStrings.text("Loading Webinar"), identifier: "webinar.loading")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            ConclaveTopBar {
                if isJoining {
                    Button(ConclaveStrings.text("Cancel"), role: .cancel) { premeeting.cancelJoin() }
                        .keyboardShortcut(.cancelAction)
                        .accessibilityIdentifier("webinar.cancel")
                } else {
                    ConclaveBackButton { dismiss() }
                }
            } trailing: {
                EmptyView()
            }
        }
        .background(HostingTheme.background.ignoresSafeArea())
        .background { ConclaveSwipeBack(isEnabled: !isJoining) }
        .navigationTitle(ConclaveStrings.text("Webinar"))
        .toolbar(.hidden, for: .navigationBar)
        .task(id: route.id) {
            premeeting.webinarDidAppear(routeId: route.id)
        }
        .onDisappear {
            premeeting.webinarDidDisappear(routeId: route.id)
        }
        .onChange(of: scenePhase) { _, phase in
            premeeting.webinarSceneDidChange(isActive: phase == .active)
        }
        .onChange(of: snapshot?.card) { previous, next in
            guard let previous, let next, let snapshot else { return }
            if next.button == .joining && previous.button != .joining {
                AccessibilityNotification.Announcement(WebinarLandingCopy.button(.joining)).post()
            } else if next.announces(after: previous) {
                AccessibilityNotification.Announcement(
                    WebinarLandingCopy.title(next.title) + ". " + WebinarLandingCopy.detail(next.detail, snapshot: snapshot)).post()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("webinar")
    }
}

private struct WebinarPage: View {
    let snapshot: WebinarLandingSnapshot
    let card: WebinarCard
    let premeeting: PremeetingPresenter
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var calendarDraft: WebinarCalendarDraft? = nil

    private var buttonsInScroll: Bool { dynamicTypeSize.isAccessibilitySize }

    private var asksForWords: Bool { card.button == .startWatching || card.button == .joining }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                WebinarHeader(snapshot: snapshot)
                WebinarStatusCard(snapshot: snapshot, card: card)
                if asksForWords {
                    Group {
                        if snapshot.needsName {
                            WebinarNameSection(routeId: snapshot.routeId, limit: snapshot.nameLimit, premeeting: premeeting)
                        }
                        if snapshot.needsInviteCode {
                            WebinarInviteSection(routeId: snapshot.routeId, isInvalid: snapshot.inviteCodeInvalid, premeeting: premeeting)
                        }
                    }
                    .disabled(card.button == .joining)
                }
                if buttonsInScroll {
                    buttons
                }
            }
            .frame(maxWidth: CGFloat(PremeetingLayoutPolicy.homeContentMaxWidth))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .conclaveScreenBackground()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !buttonsInScroll {
                buttons
                    .frame(maxWidth: CGFloat(PremeetingLayoutPolicy.homeContentMaxWidth))
                    .frame(maxWidth: .infinity)
                    .background(HostingTheme.background.ignoresSafeArea())
            }
        }
        .sheet(item: $calendarDraft) { draft in
            EventEditView(draft: draft) {
                calendarDraft = nil
            }
            .ignoresSafeArea()
        }
    }

    private var buttons: some View {
        VStack(spacing: 12) {
            ConclaveButton(WebinarLandingCopy.button(card.button),
                           role: card.button == .leave || card.button == .home ? .tonal : .primary,
                           isEnabled: card.button != .startWatching || snapshot.isPrimaryEnabled,
                           isPending: card.button == .joining, identifier: "webinar." + card.button.rawValue, action: press)
            if card.button == .addToCalendar, let url = URL(string: snapshot.link), !snapshot.link.isEmpty {
                ShareLink(item: url) {
                    ConclaveBrandButtonLabel(title: ConclaveStrings.text("Share link"), systemImage: "", isPending: false, lineLimit: nil)
                }
                .buttonStyle(ConclaveBrandButtonStyle(isMain: false))
                .accessibilityIdentifier("webinar.share")
            }
            if card.asksAgreement {
                LegalAgreementLine(agreement: .joining)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)
        .padding(.bottom, card.asksAgreement ? 2 : 8)
    }

    private func press() {
        switch card.button {
        case .addToCalendar:
            calendarDraft = WebinarLandingCopy.calendarDraft(snapshot)
        case .startWatching:
            premeeting.startWatching()
        case .tryAgain:
            premeeting.retryWebinar()
        case .leave, .home:
            premeeting.webinarBackHome()
        case .joining:
            break
        }
    }
}

private struct WebinarHeader: View {
    let snapshot: WebinarLandingSnapshot

    var body: some View {
        let detail = WebinarLandingCopy.place(snapshot)
        VStack(alignment: .leading, spacing: 5) {
            Text(snapshot.title.isEmpty ? ConclaveStrings.text("Join the Audience") : snapshot.title)
                .conclaveHeading(size: 23)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("webinar.title")
            if !detail.isEmpty {
                Text(detail)
                    .font(.callout)
                    .foregroundStyle(HostingTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("webinar.host")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
    }
}

private struct WebinarStatusCard: View {
    let snapshot: WebinarLandingSnapshot
    let card: WebinarCard

    var body: some View {
        LobbyGroupedSection {
            VStack(alignment: .leading, spacing: 4) {
                if card.title == .startsIn {
                    CountdownText(startsAtMillis: snapshot.startsAtMillis)
                } else {
                    Text(WebinarLandingCopy.title(card.title))
                        .font(.title2)
                }
                Text(WebinarLandingCopy.detail(card.detail, snapshot: snapshot))
                    .font(.subheadline)
                    .foregroundStyle(HostingTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("webinar.card." + card.title.rawValue)
        }
    }
}

private struct WebinarNameSection: View {
    let routeId: Int
    let limit: Int
    let premeeting: PremeetingPresenter
    @State private var name = ""

    var body: some View {
        LobbyGroupedSection(footer: ConclaveStrings.text("Add your name so the host knows who\u{2019}s asking when you join the Q&A."),
                            footerIdentifier: "webinar.name.footer") {
            LobbyGroupedRow {
                HStack(spacing: 8) {
                    ConclaveTextField(ConclaveStrings.text("Your Name"), text: $name, kind: .name, identifier: "webinar.name") {
                        premeeting.startWatching()
                    }
                    ConclaveCharacterCounter(count: name.count, limit: limit, visibleFrom: DisplayNamePolicy.counterThreshold,
                                             identifier: "webinar.name.counter")
                }
            }
        }
        .task(id: routeId) {

            let draft = premeeting.webinarNameText
            if name != draft {
                name = draft
            }
        }
        .onChange(of: name) {

            let capped = DisplayNamePolicy.capped(name)
            if capped != name {
                name = capped
                return
            }
            premeeting.setWebinarName(name)
        }
    }
}

private struct WebinarInviteSection: View {
    let routeId: Int
    let isInvalid: Bool
    let premeeting: PremeetingPresenter
    @State private var code = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            LobbyGroupedSection(footer: isInvalid ? "" : ConclaveStrings.text("Enter the invite code from the organizer."),
                                footerIdentifier: "webinar.invite.footer") {
                LobbyGroupedRow {
                    ConclaveTextField(ConclaveStrings.text("Invite Code"), text: $code, kind: .code, identifier: "webinar.invite") {
                        premeeting.startWatching()
                    }
                }
            }
            if isInvalid {
                ConclaveFieldError(text: ConclaveStrings.text("That invite code didn\u{2019}t work. Check it and try again."),
                                   identifier: "webinar.invite.error")
                    .padding(.horizontal, 36)
            }
        }
        .task(id: routeId) {
            let draft = premeeting.webinarInviteText
            if code != draft {
                code = draft
            }
        }
        .onChange(of: code) {
            premeeting.setWebinarInviteCode(code)
        }
    }
}

enum WebinarLandingCopy {
    static func title(_ title: WebinarCardTitle) -> String {
        switch title {
        case .startsIn, .startingSoon:
            return ConclaveStrings.text("Starting soon")
        case .live:
            return ConclaveStrings.text("Live")
        case .ended:
            return ConclaveStrings.text("Ended")
        case .cancelled:
            return ConclaveStrings.text("Cancelled")
        case .locked:
            return ConclaveStrings.text("Locked")
        case .full:
            return ConclaveStrings.text("Full")
        case .notAvailable:
            return ConclaveStrings.text("Not available")
        case .couldNotLoad:
            return ConclaveStrings.text("Couldn\u{2019}t load")
        case .couldNotJoin:
            return ConclaveStrings.text("Couldn\u{2019}t join")
        }
    }

    static func detail(_ detail: WebinarCardDetail, snapshot: WebinarLandingSnapshot) -> String {
        switch detail {
        case .opensBefore:
            return ConclaveStrings.format("The lobby opens %lld minutes before", snapshot.earlyEntryMinutes)
        case .opensAtStart:
            return ConclaveStrings.text("The lobby opens at the start")
        case .hostGettingReady:
            return snapshot.hostName.isEmpty ? ConclaveStrings.text("The host is getting ready")
                : ConclaveStrings.format("%@ is getting ready", snapshot.hostName)
        case .listenOnly:
            return ConclaveStrings.text("Your camera and mic stay off")
        case .askForRecording:
            return ConclaveStrings.text("Ask the host for a recording")
        case .askForUpdate:
            return ConclaveStrings.text("Ask the host for an update")
        case .noOneElse:
            return ConclaveStrings.text("No one else can join")
        case .noRoom:
            return ConclaveStrings.text("There\u{2019}s no room for more people")
        case .checkLink:
            return ConclaveStrings.text("Check the link with the host")
        case .checkConnection:
            return ConclaveStrings.text("Check your connection")
        }
    }

    static func button(_ button: WebinarCardButton) -> String {
        switch button {
        case .addToCalendar:
            return ConclaveStrings.text("Add to calendar")
        case .startWatching:
            return ConclaveStrings.text("Start Watching")
        case .joining:
            return ConclaveStrings.text("Joining\u{2026}")
        case .tryAgain:
            return ConclaveStrings.text("Try again")
        case .leave:
            return ConclaveStrings.text("Leave")
        case .home:
            return ConclaveStrings.text("Home")
        }
    }

    static func place(_ snapshot: WebinarLandingSnapshot) -> String {
        guard snapshot.startsAtMillis > 0.0 else { return snapshot.hostName }
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        formatter.doesRelativeDateFormatting = true
        formatter.formattingContext = .middleOfSentence
        let start = formatter.string(from: Date(timeIntervalSince1970: snapshot.startsAtMillis / 1000.0))
        return snapshot.hostName.isEmpty ? start.prefix(1).uppercased() + String(start.dropFirst()) : snapshot.hostName + ", " + start
    }

    static func calendarDraft(_ snapshot: WebinarLandingSnapshot) -> WebinarCalendarDraft {
        let endMillis = WebinarLandingPolicy.eventEndMillis(startsAtMillis: snapshot.startsAtMillis,
                                                            endsAtMillis: snapshot.endsAtMillis)
        return WebinarCalendarDraft(
            id: snapshot.revision,
            title: snapshot.title.isEmpty ? ConclaveStrings.text("Webinar") : snapshot.title,
            startsAt: Date(timeIntervalSince1970: snapshot.startsAtMillis / 1000.0),
            endsAt: Date(timeIntervalSince1970: endMillis / 1000.0),
            link: snapshot.link
        )
    }
}
#endif
