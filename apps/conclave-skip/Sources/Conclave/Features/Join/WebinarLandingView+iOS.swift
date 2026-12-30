#if os(iOS) && !SKIP
import SwiftUI

struct WebinarLandingView: View {
    let route: PremeetingRoute
    let premeeting: PremeetingPresenter
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let snapshot = premeeting.webinar?.routeId == route.id ? premeeting.webinar : nil
        let status = snapshot?.status ?? .loading
        let isJoining = WebinarLandingPolicy.isJoining(status)
        WebinarLandingContent(snapshot: snapshot, premeeting: premeeting)
            .safeAreaInset(edge: .top, spacing: 0) {
                if WebinarLandingPolicy.showsTopBar(status) {
                    ConclaveTopBar {
                        ConclaveBackButton { dismiss() }
                    } trailing: {
                        EmptyView()
                    }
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
            .onChange(of: snapshot?.status) { previous, current in

                guard let previous, let current, previous != current, WebinarLandingPolicy.announces(current) else { return }
                AccessibilityNotification.Announcement(WebinarLandingCopy.announcement(current)).post()
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("webinar")
    }
}

private struct WebinarLandingContent: View {
    let snapshot: WebinarLandingSnapshot?
    let premeeting: PremeetingPresenter

    var body: some View {
        if let snapshot, snapshot.status != .loading {
            switch snapshot.status {
            case .joining, .almostThere, .waitingForHost:
                WebinarProgress(snapshot: snapshot, premeeting: premeeting)
            case .locked, .full, .unavailable, .ended, .cancelled, .failed:
                WebinarStatusMessage(snapshot: snapshot, premeeting: premeeting)
            default:
                WebinarDetails(snapshot: snapshot, premeeting: premeeting)
            }
        } else {
            ConclaveLoadingStatus(label: ConclaveStrings.text("Loading Webinar"), identifier: "webinar.loading")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

private struct WebinarDetails: View {
    let snapshot: WebinarLandingSnapshot
    let premeeting: PremeetingPresenter
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var calendarDraft: WebinarCalendarDraft? = nil

    private var startsInScroll: Bool { dynamicTypeSize.isAccessibilitySize }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                WebinarHeader(tag: snapshot.tag, title: snapshot.title, hostName: snapshot.hostName)
                if snapshot.status == .early {
                    WebinarEarlySections(snapshot: snapshot) {
                        calendarDraft = WebinarLandingCopy.calendarDraft(snapshot)
                    }
                } else {
                    WebinarOpenSections(snapshot: snapshot, premeeting: premeeting)
                }
                if startsInScroll {
                    WebinarPrimaryBar(snapshot: snapshot, premeeting: premeeting)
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
            if !startsInScroll {
                WebinarPrimaryBar(snapshot: snapshot, premeeting: premeeting)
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
}

private struct WebinarHeader: View {
    let tag: WebinarLandingTag
    let title: String
    let hostName: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if tag != .none {
                Text(WebinarLandingCopy.tag(tag))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(tag == .live ? HostingTheme.coralText : HostingTheme.secondaryText)
                    .accessibilityIdentifier("webinar.tag")
            }
            Text(title.isEmpty ? ConclaveStrings.text("Join the Audience") : title)
                .conclaveHeading(size: 26, relativeTo: .title)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("webinar.title")
            Text(hostName.isEmpty ? ConclaveStrings.text("Hosted by the organizer")
                 : ConclaveStrings.format("Hosted by %@", hostName))
                .font(.subheadline)
                .foregroundStyle(HostingTheme.secondaryText)
                .accessibilityIdentifier("webinar.host")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
    }
}

private struct WebinarEarlySections: View {
    let snapshot: WebinarLandingSnapshot
    let onAddToCalendar: () -> Void

    private var opensNote: String {
        guard snapshot.earlyEntryMinutes > 0 else { return "" }
        return ConclaveStrings.format("The lobby opens %lld minutes before the start.", Int64(snapshot.earlyEntryMinutes))
    }

    var body: some View {
        LobbyGroupedSection(footer: opensNote, footerIdentifier: "webinar.opensNote") {
            VStack(alignment: .leading, spacing: 8) {
                Text(ConclaveStrings.text("You\u{2019}re a Little Early"))
                    .font(.headline)
                if snapshot.startsAtMillis > 0.0 {
                    CountdownText(startsAtMillis: snapshot.startsAtMillis)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("webinar.early")
        }
        VStack(spacing: 10) {
            if snapshot.startsAtMillis > 0.0 {
                ConclaveButton(ConclaveStrings.text("Add to Calendar"), role: .tonal, identifier: "webinar.calendar",
                               action: onAddToCalendar)
            }
            if let url = URL(string: snapshot.link), !snapshot.link.isEmpty {
                ShareLink(item: url) {
                    Text(ConclaveStrings.text("Share Link"))
                        .fontWeight(.semibold)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .tint(HostingTheme.coralText)
                .accessibilityIdentifier("webinar.share")
            }
        }
        .padding(.horizontal, 20)
    }
}

private struct WebinarOpenSections: View {
    let snapshot: WebinarLandingSnapshot
    let premeeting: PremeetingPresenter

    var body: some View {
        if snapshot.needsName {
            WebinarNameSection(routeId: snapshot.routeId, limit: snapshot.nameLimit, premeeting: premeeting)
        }
        if snapshot.needsInviteCode {
            WebinarInviteSection(routeId: snapshot.routeId, isInvalid: snapshot.inviteCodeInvalid, premeeting: premeeting)
        }
        Text(ConclaveStrings.text("You\u{2019}ll join as an attendee. Your camera and mic stay off."))
            .font(.footnote)
            .foregroundStyle(HostingTheme.secondaryText)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 20)
            .accessibilityIdentifier("webinar.attendeeNote")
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

private struct WebinarProgress: View {
    let snapshot: WebinarLandingSnapshot
    let premeeting: PremeetingPresenter

    var body: some View {
        ConclaveFullScreenStatus(title: WebinarLandingCopy.progressTitle(snapshot.status), message: snapshot.title) {
            ConclaveButton(ConclaveStrings.text("Cancel"), role: .tonal, identifier: "webinar.cancel") { premeeting.cancelJoin() }
                .keyboardShortcut(.cancelAction)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("webinar.progress")
    }
}

private struct WebinarStatusMessage: View {
    let snapshot: WebinarLandingSnapshot
    let premeeting: PremeetingPresenter

    var body: some View {
        ConclaveFullScreenStatus(title: WebinarLandingCopy.messageTitle(snapshot.status), message: message) {
            if snapshot.action == .tryAgain {
                ConclaveButton(ConclaveStrings.text("Try Again"), identifier: "webinar.status.tryAgain") { premeeting.retryWebinar() }
            } else if snapshot.action == .backHome {
                ConclaveButton(ConclaveStrings.text("Back to Home"), role: .tonal, identifier: "webinar.status.backHome") {
                    premeeting.webinarBackHome()
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("webinar.status")
    }

    private var message: String {
        [snapshot.title, WebinarLandingCopy.message(snapshot)].filter { !$0.isEmpty }.joined(separator: "\n")
    }
}

private struct WebinarPrimaryBar: View {
    let snapshot: WebinarLandingSnapshot
    let premeeting: PremeetingPresenter

    var body: some View {
        if snapshot.action == .startWatching {
            VStack(spacing: 12) {
                ConclaveButton(ConclaveStrings.text("Start Watching"), role: .primary, isEnabled: snapshot.isPrimaryEnabled,
                               identifier: "webinar.startWatching") {
                    premeeting.startWatching()
                }
                LegalAgreementLine(agreement: .joining)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        }
    }
}

enum WebinarLandingCopy {
    static func tag(_ tag: WebinarLandingTag) -> String {
        switch tag {
        case .live:
            return ConclaveStrings.text("Live")
        case .startsSoon:
            return ConclaveStrings.text("Starts Soon")
        case .ended:
            return ConclaveStrings.text("Ended")
        case .none:
            return ""
        }
    }

    static func progressTitle(_ status: WebinarLandingStatus) -> String {
        switch status {
        case .almostThere:
            return ConclaveStrings.text("Almost There")
        case .waitingForHost:
            return ConclaveStrings.text("Waiting for the Host to Start")
        default:
            return ConclaveStrings.text("Getting You In")
        }
    }

    static func messageTitle(_ status: WebinarLandingStatus) -> String {
        switch status {
        case .locked:
            return ConclaveStrings.text("This webinar is locked.")
        case .full:
            return ConclaveStrings.text("This webinar is full.")
        case .unavailable:
            return ConclaveStrings.text("This webinar isn\u{2019}t available.")
        case .ended:
            return ConclaveStrings.text("Webinar Ended")
        case .cancelled:
            return ConclaveStrings.text("Webinar Cancelled")
        default:
            return ConclaveStrings.text("We Hit a Snag")
        }
    }

    static func message(_ snapshot: WebinarLandingSnapshot) -> String {
        switch snapshot.status {
        case .ended:
            return ConclaveStrings.text("Reach out to the organizer for a replay or about future sessions.")
        case .cancelled:
            return ConclaveStrings.text("The organizer cancelled this session. Reach out to them for an update.")
        case .failed:
            return ConclaveStrings.text("Couldn\u{2019}t load this webinar.")
        default:
            return ""
        }
    }

    static func announcement(_ status: WebinarLandingStatus) -> String {
        switch status {
        case .openNow:
            return ConclaveStrings.text("Start Watching")
        case .waitingForHost:
            return ConclaveStrings.text("Waiting for the Host to Start")
        case .ended:
            return ConclaveStrings.text("Webinar Ended")
        case .cancelled:
            return ConclaveStrings.text("Webinar Cancelled")
        default:
            return ""
        }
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
