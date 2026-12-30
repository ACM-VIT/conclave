#if os(iOS) && !SKIP
import SwiftUI
import UIKit

enum SettingsTaskLifetime {
    static func waitForCancellation() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(60))
        }
    }

    static func announce(_ text: String) {
        UIAccessibility.post(notification: .announcement, argument: text)
    }
}

struct SettingsContext<Route: Hashable> {
    let settings: SettingsPresenter
    var roomAI: RoomAIPresenter? = nil
    var people: PeoplePresenter? = nil
    let link: (SettingsRoute) -> Route
}

struct SettingsPanel: View {
    let settings: SettingsPresenter
    let shell: MeetingShellPresenter
    let people: PeoplePresenter?
    let adapter: NativePanelHostAdapter
    let presentation: NativePanelPresentation
    let resolved: PanelPresentation
    @Environment(\.conclaveSystemColorScheme) private var systemScheme
    @State private var path: [SettingsRoute] = []

    var body: some View {
        let context = SettingsContext<SettingsRoute>(settings: settings, roomAI: shell.roomAI, people: people, link: { $0 })
        PanelShell(title: SettingsCopy.panelTitle(), presentation: resolved, hostStyle: resolved.style, systemScheme: systemScheme,
                   path: $path,
                   onClose: { shell.panels.dismiss(cancelPending: true) },
                   onPromoteToLarge: { adapter.promoteToLarge() }) {
            SettingsRowList(route: SettingsRoute.root, context: context)
                .navigationDestination(for: SettingsRoute.self) { route in
                    SettingsPage(route: route, context: context)
                        .panelPageBackground()
                }
                .environment(\.settingsPresentationID, presentation.request.presentationID)
                .task(id: presentation.request.presentationID) {
                    let initial = SettingsRoutePolicy.initialPath(destination: presentation.request.destination)
                    if !initial.isEmpty && path.isEmpty { path = initial }
                }
        }
        .onChange(of: path.count) { previous, next in
            if next > previous { adapter.promoteToLarge() }
        }
        .background {
            SettingsPanelLeaves(settings: settings, panels: shell.panels, presentationID: presentation.request.presentationID,
                                path: $path)
        }
        .accessibilityIdentifier("settings.panel")
    }
}

private struct SettingsPanelLeaves: View {
    let settings: SettingsPresenter
    let panels: PanelCoordinator
    let presentationID: Int
    @Binding var path: [SettingsRoute]

    private var destinationSequence: Int {
        panels.latestDestination(for: presentationID)?.sequence ?? 0
    }

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .task(id: presentationID) {
                settings.panelDidOpen()
                await SettingsTaskLifetime.waitForCancellation()
                settings.panelDidClose()
                SettingsPreviewRendererCache.shared.release(presentationID: presentationID)
            }
            .onChange(of: destinationSequence) { _, _ in
                guard let request = panels.latestDestination(for: presentationID) else { return }
                path = SettingsRoutePolicy.initialPath(destination: request.destination)
            }
            .onChange(of: settings.general.showsHostSection) { _, shows in
                if !shows { path = SettingsRoutePolicy.pathAfterHostLoss(path) }
            }
            .onChange(of: settings.general.isAttendee) { _, attendee in
                guard attendee else { return }
                SettingsTaskLifetime.announce(ConclaveStrings.text("Settings closed."))
                panels.dismiss(cancelPending: true)
            }
    }
}

struct SettingsRowList<Route: Hashable>: View {
    let route: SettingsRoute
    let context: SettingsContext<Route>

    var body: some View {
        Form {
            ForEach(context.settings.layout.sections(route)) { section in
                Section {
                    ForEach(section.rows, id: \.self) { row in
                        SettingsRowView(row: row, showsSymbol: section.section != SettingsSection.plain, context: context)
                    }
                } header: {
                    if let title = SettingsCopy.sectionTitle(section.section) { Text(title) }
                } footer: {
                    SettingsRowNotes(rows: section.rows, settings: context.settings)
                }
            }
        }
        .formStyle(.grouped)
        .scrollDismissesKeyboard(.interactively)
        .tint(HostingTheme.coralText)
        .accessibilityIdentifier("settings." + route.rawValue)
    }
}

struct SettingsPage<Route: Hashable>: View {
    let route: SettingsRoute
    let context: SettingsContext<Route>

    var body: some View {
        content
            .tint(HostingTheme.coralText)
            .navigationTitle(SettingsCopy.pageTitle(route))
            .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder
    private var content: some View {
        switch route {
        case .microphone: SettingsMicrophonePage(settings: context.settings)
        case .output: SettingsSpeakerPage(settings: context.settings)
        case .cameraQuality: SettingsCameraQualityPage(context: context)
        case .cameraAdvanced: SettingsAdvancedPage(settings: context.settings, isScreenShare: false)
        case .screenShareQuality: SettingsShareQualityPage(context: context)
        case .screenShareAdvanced: SettingsAdvancedPage(settings: context.settings, isScreenShare: true)
        case .connection: SettingsConnectionPage(settings: context.settings)
        case .voice: SettingsVoicePage(context: context)
        case .voiceRecord: SettingsVoiceRecordPage(settings: context.settings)
        case .terms: LegalPageScreen(page: .terms)
        case .privacy: LegalPageScreen(page: .privacy)
        case .support: LegalPageScreen(page: .support)
        case .root, .camera, .notifications, .account, .general: SettingsRowList(route: route, context: context)
        case .hostControls, .hostInviteCode, .hostAccessList, .hostNotice, .hostWebinar, .hostAttendeeCode, .hostCustomLink:
            if let page = SettingsRoutePolicy.peopleRoute(route) {
                if let people = context.people {
                    HostPageView(people: people, page: page, link: { context.link(SettingsRoutePolicy.hostRoute($0)) })
                } else {
                    PeopleHostPage(route: page)
                }
            }
        case .aiProviders:
            if let roomAI = context.roomAI { AIProvidersPage(roomAI: roomAI, link: context.link) }
        case .aiAssistant, .aiNotes, .aiVoice, .aiGames:
            if let roomAI = context.roomAI, let use = SettingsRoutePolicy.aiUse(route) { AIUsePage(roomAI: roomAI, use: use) }
        case .aiOpenAI, .aiAnthropic, .aiSarvam, .aiCloudflare, .aiTypeSafe:
            if let roomAI = context.roomAI, let provider = SettingsRoutePolicy.aiProvider(route) {
                AIProviderPage(roomAI: roomAI, provider: provider)
            }
        }
    }
}

struct SettingsAppScopeList<Route: Hashable>: View {
    let context: SettingsContext<Route>

    var body: some View {
        SettingsPage(route: SettingsRoute.root, context: context)
            .task {
                context.settings.panelDidOpen()
                await SettingsTaskLifetime.waitForCancellation()
                context.settings.panelDidClose()
            }
            .accessibilityIdentifier("settings.appScope")
    }
}

struct SettingsAttendeeList<Route: Hashable>: View {
    let context: SettingsContext<Route>

    var body: some View {
        SettingsPage(route: SettingsRoute.root, context: context)
            .task {
                context.settings.refreshPreferences()
            }
            .accessibilityIdentifier("settings.attendee")
    }
}
#endif
