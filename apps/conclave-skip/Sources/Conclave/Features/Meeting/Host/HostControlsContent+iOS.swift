#if os(iOS) && !SKIP
import SwiftUI

struct HostControlsContent<Route: Hashable>: View {
    let people: PeoplePresenter

    let link: (PeopleRoute) -> Route

    var body: some View {
        let snapshot = people.host.snapshot
        Group {
            if snapshot.isAvailable {
                HostControlsForm(people: people, snapshot: snapshot, link: link)
            } else {

                ContentUnavailableView {
                    Label(ConclaveStrings.text("Host Controls Unavailable"), systemImage: ConclaveSymbols.crownFill)
                } description: {
                    Text(ConclaveStrings.text("You\u{2019}re no longer a host."))
                }
                .accessibilityIdentifier("host.unavailable")
            }
        }
        .navigationTitle(ConclaveStrings.text("Host Controls"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct HostControlsForm<Route: Hashable>: View {
    let people: PeoplePresenter
    let snapshot: HostControlsSnapshot
    let link: (PeopleRoute) -> Route

    var body: some View {
        Form {
            if snapshot.isConfigLoading {
                Section {
                    HStack(spacing: 12) {
                        ProgressView()
                        Text(ConclaveStrings.text("Loading Settings"))
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("host.loading")
                }
            }
            if let reason = HostText.reason(snapshot.blockedReason) {
                Section {
                    Text(reason)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("host.blocked")
                }
            }
            Section {
                ForEach(HostPolicyID.accessRows, id: \.self) { policy in
                    HostPolicyToggleRow(people: people, policy: policy)
                }
                NavigationLink(value: link(PeopleRoute.inviteCode)) {
                    LabeledContent {
                        Text(HostText.onOff(snapshot.access.requiresCode))
                    } label: {
                        ConclaveRowLabel(title: ConclaveStrings.text("Invite Code"), symbol: ConclaveSymbols.key)
                    }
                }
                .accessibilityIdentifier("host.inviteCode")
                NavigationLink(value: link(PeopleRoute.accessList)) {
                    LabeledContent {
                        Text(HostText.accessSummary(snapshot.access))
                    } label: {
                        ConclaveRowLabel(title: ConclaveStrings.text("Access List"), symbol: ConclaveSymbols.person2)
                    }
                }
                .accessibilityIdentifier("host.accessList")
            } header: {
                Text(ConclaveStrings.text("Access"))
            }
            .id(HostControlsAnchor.access)
            Section {
                ForEach(HostPolicyID.mediaRows + HostPolicyID.chatRows, id: \.self) { policy in
                    HostPolicyToggleRow(people: people, policy: policy)
                }
            } header: {
                Text(ConclaveStrings.text("People Can"))
            }
            Section {
                NavigationLink(value: link(PeopleRoute.webinar)) {
                    LabeledContent {
                        Text(HostText.onOff(snapshot.webinar.enabled))
                    } label: {
                        ConclaveRowLabel(title: ConclaveStrings.text("Webinar"), symbol: ConclaveSymbols.dotRadiowavesLeftAndRight)
                    }
                }
                .accessibilityIdentifier("host.webinar")
            }
            Section {
                ForEach(snapshot.visibleBulk()) { row in
                    HostBulkRowView(people: people, row: row)
                }
                NavigationLink(value: link(PeopleRoute.notice)) {
                    ConclaveRowLabel(title: ConclaveStrings.text("Send a Notice"), symbol: ConclaveSymbols.megaphone)
                }
                .accessibilityIdentifier("host.notice")
            }
            Section {
                HostEndRow(people: people, snapshot: snapshot)
            }
        }
        .formStyle(.grouped)
        .labeledContentStyle(ConclaveValueRowStyle())
        .tint(HostingTheme.coralText)
        .accessibilityIdentifier("host.controls")
    }
}

enum HostControlsAnchor {
    static let access = "host.section.access"
}

private struct HostEndRow: View {
    let people: PeoplePresenter
    let snapshot: HostControlsSnapshot
    @State private var prompts = 0

    var body: some View {
        let shell = people.shell
        let confirmation = shell.session.confirmation
        let mine = confirmation?.invoker == MeetingConfirmationInvoker.hostControls ? confirmation : nil
        let ending = snapshot.endPhase == HostEndPhase.ending
        let failed = HostEndRow.endFailed(shell)
        VStack(alignment: .leading, spacing: 6) {
            Button(role: .destructive) {
                people.host.requestEndForEveryone()
            } label: {
                HStack(spacing: 8) {
                    HStack(spacing: 14) {
                        Image(systemName: ConclaveSymbols.phoneDownFill)
                            .font(.body.weight(.medium))
                            .frame(width: 26)
                            .accessibilityHidden(true)
                        Text(ending ? ConclaveStrings.text("Ending\u{2026}") : ConclaveStrings.text("End Call for Everyone\u{2026}"))
                    }
                    .foregroundStyle(Color(uiColor: .systemRed))
                    Spacer(minLength: 0)
                    if ending { ProgressView().accessibilityHidden(true) }
                }
            }
            .disabled(!snapshot.canEndForEveryone || ending)
            .accessibilityIdentifier("host.end")
            .confirmationDialog(ConclaveStrings.text("End Call for Everyone?"),
                                isPresented: Binding(get: { mine != nil }, set: { shown in
                                    if !shown, let open = shell.session.confirmation,
                                       open.invoker == MeetingConfirmationInvoker.hostControls {
                                        shell.cancelConfirmation(id: open.id)
                                    }
                                }),
                                titleVisibility: .visible, presenting: mine) { open in
                Button(ConclaveStrings.text("End Call for Everyone"), role: .destructive) {
                    _ = shell.confirmEndForEveryone(id: open.id)
                }
                .accessibilityIdentifier("host.end.confirm")
                Button(ConclaveStrings.text("Cancel"), role: .cancel) {
                    shell.cancelConfirmation(id: open.id)
                }
            } message: { _ in
                Text(ConclaveStrings.text("Everyone, including people waiting to join, will be disconnected."))
            }
            .onChange(of: mine?.id ?? 0) { _, id in
                if id != 0 { prompts += 1 }
            }
            .conclaveGestureFeedback(.endForEveryonePrompted, trigger: prompts)
            if failed && !ending {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: ConclaveSymbols.exclamationmarkTriangleFill)
                        .foregroundStyle(Color(uiColor: .systemRed))
                        .accessibilityHidden(true)
                    Text(ConclaveStrings.text("Couldn\u{2019}t end the call for everyone. Try again."))
                        .font(.footnote)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button(ConclaveStrings.text("Retry")) { people.host.requestEndForEveryone() }
                        .buttonStyle(.borderless)
                }
                .accessibilityIdentifier("host.failure.end")
            }
        }
    }

    static func endFailed(_ shell: MeetingShellPresenter) -> Bool {
        for row in shell.controls.rows {
            if row.id == MeetingControlID.endForEveryone.rawValue {
                return row.failure != MeetingActionFailure.none
            }
        }
        return false
    }
}

struct HostPageView<Route: Hashable>: View {
    let people: PeoplePresenter
    let page: PeopleRoute
    let link: (PeopleRoute) -> Route

    var body: some View {
        switch page {
        case .root, .hostControls:
            HostControlsContent(people: people, link: link)
        case .inviteCode:
            InviteCodePage(people: people)
        case .accessList:
            AccessListPage(people: people)
        case .notice:
            NoticeComposerPage(people: people)
        case .webinar:
            WebinarSettingsPage(people: people, link: link)
        case .attendeeCode:
            AttendeeCodePage(people: people)
        case .customLink:
            CustomLinkPage(people: people)
        }
    }
}

struct HostControlsPanel: View {
    let people: PeoplePresenter
    let shell: MeetingShellPresenter
    let adapter: NativePanelHostAdapter
    let presentation: NativePanelPresentation
    let resolved: PanelPresentation
    @Environment(\.conclaveSystemColorScheme) private var systemScheme
    @State private var route: [PeopleRoute] = []

    var body: some View {
        PanelShell(title: ConclaveStrings.text("Host Controls"), presentation: resolved, hostStyle: resolved.style,
                   systemScheme: systemScheme, path: $route,
                   onClose: { shell.panels.dismiss(cancelPending: true) },
                   onPromoteToLarge: { adapter.promoteToLarge() }) {
            ScrollViewReader { proxy in
                HostControlsContent(people: people, link: { $0 })
                    .navigationDestination(for: PeopleRoute.self) { page in
                        HostPageView(people: people, page: page, link: { $0 })
                            .panelPageBackground()
                    }
                    .task(id: presentation.request.presentationID) {
                        people.platform = NoticePlatform.ios
                        people.hostPanelDidOpen(presentationID: presentation.request.presentationID)

                        if presentation.request.destination == PanelDestination.hostControlsAccess {
                            proxy.scrollTo(HostControlsAnchor.access, anchor: .top)
                        }
                    }
            }
        }

        .onChange(of: route.count) { _, count in
            if count > 0 { adapter.promoteToLarge() }
        }
        .onChange(of: people.host.snapshot.isAvailable) { _, available in

            if !available && !route.isEmpty { route = [] }
        }
        .accessibilityIdentifier("host.panel")
    }
}
#endif
