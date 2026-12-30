#if os(iOS) && !SKIP
import SwiftUI
import UIKit

enum PremeetingSymbols {
    static let account = ConclaveSymbols.personCropCircle
    static let recent = ConclaveSymbols.clockArrowCirclepath
    static let info = ConclaveSymbols.infoCircle
    static let close = ConclaveSymbols.xmark
    static let copyLink = ConclaveSymbols.docOnDoc
    static let invite = ConclaveSymbols.squareAndArrowUp
    static let delete = ConclaveSymbols.trash
    static let error = ConclaveSymbols.exclamationmarkOctagonFill
}

struct HomeView: View {
    let premeeting: PremeetingPresenter
    @State private var noticeHeight: CGFloat = 0

    var body: some View {
        let home = premeeting.home
        let isEmpty = home.recents.isEmpty && home.rejoin == nil
        List {
            Group {
                HomeNotices(home: home, premeeting: premeeting)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { noticeHeight = $0 }
                if let card = home.rejoin {
                    RejoinCardRow(card: card, onRejoin: { premeeting.rejoin() })
                        .padding(.top, 20)
                }
                if !home.recents.isEmpty {
                    Text(ConclaveStrings.text("Recent"))
                        .conclaveHeading(size: 22)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("home.recent.header")
                        .padding(.top, 20)
                        .padding(.bottom, 14)
                    ForEach(Array(home.recents.enumerated()), id: \.element.id) { index, row in
                        RecentMeetingRowView(
                            row: row,
                            position: HomeCardPosition(isFirst: index == 0, isLast: index == home.recents.count - 1),
                            onJoin: { premeeting.openRecent(id: row.id) },
                            onRemove: { premeeting.removeRecent(id: row.id) }
                        )
                    }
                    Color.clear.frame(height: 20).accessibilityHidden(true)
                }
            }
            .homeColumn()
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 0)
        .scrollBounceBehavior(.basedOnSize)
        .overlay {
            if isEmpty {
                HomeEmptyMark(noticeHeight: noticeHeight)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            HomeTopBar(home: home, onAccount: { premeeting.openAccount() })
                .homeColumn()
                .background(HostingTheme.background.ignoresSafeArea())
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            HomeActionDock(onNewMeeting: { premeeting.newMeeting() }, onJoin: { premeeting.openJoinSheet() })
                .homeColumn()
                .background(HostingTheme.background.ignoresSafeArea())
        }
        .conclaveScreenBackground()
        .navigationTitle(ConclaveStrings.text("Conclave"))
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct HomeTopBar: View {
    let home: HomeSnapshot
    let onAccount: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            ConclaveWordmark()
            Spacer(minLength: 0)
            if home.isSignedIn {
                HomeAccountButton(name: home.accountName, seed: home.accountSeed, action: onAccount)
            } else {
                ConclaveSignInButton(identifier: "home.signIn", action: onAccount)
            }
        }
        .frame(minHeight: 56)
    }
}

struct ConclaveSignInButton: View {
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(ConclaveStrings.text("Sign in"))
                .font(.subheadline.weight(.semibold))
                .fixedSize()
                .padding(.horizontal, 16)
                .frame(minHeight: 36)
        }
        .buttonStyle(ConclaveSignInButtonStyle())
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .accessibilityIdentifier(identifier)
    }
}

private struct ConclaveSignInButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(HostingTheme.text)
            .background(configuration.isPressed ? HostingTheme.control : HostingTheme.background, in: Capsule())
            .overlay { Capsule().strokeBorder(HostingTheme.line, lineWidth: 1) }
            .frame(minWidth: ConclaveButtonMetrics.minimumHeight, minHeight: ConclaveButtonMetrics.minimumHeight)
            .contentShape(Rectangle())
            .contentShape(.hoverEffect, Capsule())
            .hoverEffect()
    }
}

private struct HomeActionDock: View {
    let onNewMeeting: () -> Void
    let onJoin: () -> Void

    var body: some View {
        HomeActionLayout {
            ConclaveButton(ConclaveStrings.text("New meeting"), systemImage: ConclaveSymbols.plus, identifier: "home.newMeeting",
                           action: onNewMeeting)
                .keyboardShortcut("n", modifiers: .command)
            ConclaveButton(ConclaveStrings.text("Join with a code"), systemImage: ConclaveSymbols.keyboard, role: .tonal,
                           identifier: "home.join", action: onJoin)
                .keyboardShortcut("j", modifiers: .command)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .padding(.top, 12)
        .padding(.bottom, 8)
    }
}

private struct HomeActionLayout: Layout {
    private static let besideSpacing: CGFloat = 12
    private static let stackedSpacing: CGFloat = 10

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        return CGSize(width: width, height: frames(width: width, subviews: subviews).last?.maxY ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (subview, frame) in zip(subviews, frames(width: bounds.width, subviews: subviews)) {
            subview.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func frames(width: CGFloat, subviews: Subviews) -> [CGRect] {
        let count = CGFloat(max(subviews.count, 1))
        let isPaired = PremeetingLayoutPolicy.pairsHomeActions(width: Double(width))
        let itemWidth = isPaired ? max(0, (width - Self.besideSpacing * (count - 1)) / count) : width
        let heights = subviews.map { $0.sizeThatFits(ProposedViewSize(width: itemWidth, height: nil)).height }
        if isPaired {
            let height = heights.max() ?? 0
            return heights.indices.map { CGRect(x: CGFloat($0) * (itemWidth + Self.besideSpacing), y: 0, width: itemWidth, height: height) }
        }
        var top: CGFloat = 0
        return heights.map { height in
            defer { top += height + Self.stackedSpacing }
            return CGRect(x: 0, y: top, width: itemWidth, height: height)
        }
    }
}

private extension View {
    func homeColumn() -> some View {
        frame(maxWidth: CGFloat(PremeetingLayoutPolicy.homeContentMaxWidth), alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, CGFloat(PremeetingLayoutPolicy.minimumMargin))
    }
}

private struct HomeEmptyMark: View {
    let noticeHeight: CGFloat
    @State private var frame = CGSize.zero

    private var fits: Bool {
        let width = min(ConclaveBrandArt.cameraWidth, frame.width)
        let height = min(width * 0.647, frame.height)
        return PremeetingLayoutPolicy.emptyMarkFits(availableHeight: Double(frame.height), noticeHeight: Double(noticeHeight),
                                                    markHeight: Double(height))
    }

    var body: some View {
        ConclaveCameraMark()
            .opacity(fits ? 1 : 0)
            .accessibilityElement()
            .accessibilityLabel(ConclaveStrings.text("No Recent Meetings"))
            .accessibilityIdentifier("home.empty")
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .allowsHitTesting(false)
            .onGeometryChange(for: CGSize.self) { $0.size } action: { frame = $0 }
    }
}

private struct HomeAccountButton: View {
    let name: String
    let seed: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ConclaveAvatar(identity: ConclaveAvatarIdentity.make(name: name, id: seed), size: .chat, diameter: 34)
                .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name.isEmpty ? ConclaveStrings.text("Account") : ConclaveStrings.format("Account, %@", name))
        .accessibilityIdentifier("home.account")
    }
}

private struct HomeNotices: View {
    let home: HomeSnapshot
    let premeeting: PremeetingPresenter

    var body: some View {
        VStack(spacing: 12) {
            if home.updateRequired {
                HomeUpdateBanner(onOpen: { premeeting.openStoreListing() })
                    .padding(.top, 12)
            }
            if home.noticeKind != .none {
                HomeNoticeRow(kind: home.noticeKind, onDismiss: { premeeting.dismissHomeNotice() },
                              onSignIn: { premeeting.openAccount() })
                    .padding(.top, home.updateRequired ? 0 : 12)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

private struct HomeUpdateBanner: View {
    let onOpen: () -> Void

    var body: some View {
        ConclaveBanner(
            kind: .info,
            text: ConclaveStrings.text("This version of Conclave can no longer join meetings. Update to continue."),
            surface: .app,
            actions: [ConclaveBannerAction(title: ConclaveStrings.text("Update"), identifier: "home.update.action", action: onOpen)],
            identifier: "home.update"
        )
    }
}

private struct HomeNoticeRow: View {
    let kind: HomeNoticeKind
    let onDismiss: () -> Void
    let onSignIn: () -> Void
    @State private var announced = HomeNoticeAnnouncementLatch()

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: PremeetingSymbols.info)
                .foregroundStyle(HostingTheme.secondaryText)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 8) {
                Text(HomeNoticeCopy.text(kind))
                    .font(.subheadline)
                    .foregroundStyle(HostingTheme.text)
                    .fixedSize(horizontal: false, vertical: true)
                if kind == .sessionExpired {
                    Button(ConclaveStrings.text("Sign in"), action: onSignIn)
                        .buttonStyle(.borderless)
                        .fontWeight(.semibold)
                        .tint(HostingTheme.coralText)
                        .accessibilityIdentifier("home.notice.signIn")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onDismiss) {
                Image(systemName: PremeetingSymbols.close)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .padding(.vertical, -12)
            .padding(.trailing, -12)
            .buttonStyle(.plain)
            .foregroundStyle(HostingTheme.secondaryText)
            .accessibilityLabel(ConclaveStrings.text("Dismiss"))
            .accessibilityIdentifier("home.notice.dismiss")
        }
        .padding(16)
        .conclaveCard()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home.notice")
        .onAppear { announce() }
        .onChange(of: kind) { announce() }
    }

    private func announce() {
        guard announced.kind != kind else { return }
        announced.kind = kind
        HomeNoticeCopy.announce(kind)
    }
}

private final class HomeNoticeAnnouncementLatch {
    var kind: HomeNoticeKind = .none
}

enum HomeNoticeCopy {
    static func text(_ kind: HomeNoticeKind) -> String {
        switch kind {
        case .endedByHost:
            return ConclaveStrings.text("The host ended the meeting.")
        case .roomClosed:
            return ConclaveStrings.text("This meeting has ended.")
        case .invalidLink:
            return ConclaveStrings.text("This link can\u{2019}t be opened in Conclave.")
        case .sessionExpired:
            return ConclaveStrings.text("Your sign-in expired. Sign in again, or keep going as a guest.")
        case .movedToAudience:
            return ConclaveStrings.text("A host moved you to the audience.")
        case .none:
            return ""
        }
    }

    static func announce(_ kind: HomeNoticeKind) {
        let value = text(kind)
        guard !value.isEmpty else { return }
        AccessibilityNotification.Announcement(value).post()
    }
}

private struct RejoinCardRow: View {
    let card: RejoinCard
    let onRejoin: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var subtitle: String {
        card.end == .connectionLost
            ? ConclaveStrings.format("Connection lost at %@", card.endedAtText)
            : ConclaveStrings.format("Left at %@", card.endedAtText)
    }

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(card.title)
                    .font(.body.weight(.medium))
                    .foregroundStyle(HostingTheme.text)
                    .lineLimit(2)
                Text(subtitle)
                    .modifier(HomeRowDetail())
                    .foregroundStyle(HostingTheme.secondaryText)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button(action: onRejoin) {
                Text(ConclaveStrings.text("Rejoin"))
                    .fixedSize()
            }
            .buttonStyle(ConclaveBrandButtonStyle(isMain: false, isCompact: true))
            .accessibilityLabel(ConclaveStrings.format("Rejoin %@", card.title))
            .accessibilityIdentifier("home.rejoin")
        }
        .padding(16)
        .conclaveCard()
        .accessibilityIdentifier("home.rejoin.card")
    }
}

private struct HomeRowDetail: ViewModifier {
    @ScaledMetric(relativeTo: .subheadline) private var size: CGFloat = 14

    func body(content: Content) -> some View {
        content.font(.system(size: size))
    }
}

struct HomeCardPosition: Equatable {
    let isFirst: Bool
    let isLast: Bool

    var shape: UnevenRoundedRectangle {
        let radius = CGFloat(DesignTokens.radiusCard)
        return UnevenRoundedRectangle(topLeadingRadius: isFirst ? radius : 0, bottomLeadingRadius: isLast ? radius : 0,
                                      bottomTrailingRadius: isLast ? radius : 0, topTrailingRadius: isFirst ? radius : 0,
                                      style: .continuous)
    }
}

private struct HomeRowSurface: View {
    let position: HomeCardPosition
    let isPressed: Bool

    var body: some View {
        position.shape
            .fill(isPressed ? HostingTheme.control : HostingTheme.card)
            .overlay {
                position.shape.strokeBorder(HostingTheme.line, lineWidth: 1)
                    .padding(.top, position.isFirst ? 0 : -2)
                    .padding(.bottom, position.isLast ? 0 : -2)
            }
            .clipShape(position.shape)
            .overlay(alignment: .bottom) {
                if !position.isLast { ConclaveCardDivider() }
            }
    }
}

private struct RecentMeetingButtonStyle: ButtonStyle {
    let position: HomeCardPosition

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background { HomeRowSurface(position: position, isPressed: configuration.isPressed) }
            .contentShape(position.shape)
            .contentShape(.contextMenuPreview, position.shape)
    }
}

private struct RecentMeetingRowView: View {
    let row: RecentMeetingRow
    let position: HomeCardPosition
    let onJoin: () -> Void
    let onRemove: () -> Void
    @State private var copyCount = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var link: String {
        row.routeKind == .webinarLanding
            ? EntryPolicies.recentLink(roomId: row.roomId, isWebinar: true)
            : MeetingLinkBuilder.url(roomCode: row.roomId, clientId: nil)
    }

    private var subtitle: String {
        switch row.role {
        case .host:
            return row.relativeTime + " \u{00B7} " + ConclaveStrings.text("Host")
        case .attendee:
            return row.relativeTime + " \u{00B7} " + ConclaveStrings.text("Webinar")
        case .participant:
            return row.relativeTime
        }
    }

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        Button(action: onJoin) {
            layout {
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title)
                        .font(.body.weight(.medium))
                        .foregroundStyle(HostingTheme.text)
                        .lineLimit(2)
                    Text(subtitle)
                        .modifier(HomeRowDetail())
                        .foregroundStyle(HostingTheme.secondaryText)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(ConclaveStrings.text("Join"))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(HostingTheme.coralText)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .frame(minHeight: 66)
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(RecentMeetingButtonStyle(position: position))
        .contextMenu {
            Button(ConclaveStrings.text("Join"), action: onJoin)
            Button(action: copyLink) {
                Label(ConclaveStrings.text("Copy Link"), systemImage: PremeetingSymbols.copyLink)
            }
            if let url = URL(string: link) {
                ShareLink(item: url,
                          subject: Text(ConclaveStrings.text("Join My Conclave Meeting")),
                          message: Text(ConclaveStrings.text("Join me in this Conclave meeting.")),
                          preview: SharePreview(row.title)) {
                    Label(ConclaveStrings.text("Share Invite"), systemImage: PremeetingSymbols.invite)
                }
            }
            Divider()
            Button(role: .destructive, action: onRemove) {
                Label(ConclaveStrings.text("Remove From Recents"), systemImage: PremeetingSymbols.delete)
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive, action: onRemove) {
                Label(ConclaveStrings.text("Remove"), systemImage: PremeetingSymbols.delete)
            }
        }
        .accessibilityAction(named: Text(ConclaveStrings.text("Join")), onJoin)
        .accessibilityAction(named: Text(ConclaveStrings.text("Copy Link")), copyLink)
        .accessibilityAction(named: Text(ConclaveStrings.text("Remove From Recents")), onRemove)
        .conclaveGestureFeedback(.linkCopied, trigger: copyCount)
        .accessibilityIdentifier("home.recent." + row.id)
    }

    private func copyLink() {
        UIPasteboard.general.string = link
        copyCount += 1
    }
}
#endif
