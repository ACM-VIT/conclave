import Foundation

enum SettingsRoute: String, CaseIterable, Hashable {
    case root, microphone, output, camera, cameraQuality, cameraAdvanced, screenShareQuality, screenShareAdvanced
    case voice, voiceRecord, notifications, connection, account, general, terms, privacy, support
    case hostControls, hostInviteCode, hostAccessList, hostNotice, hostWebinar, hostAttendeeCode, hostCustomLink
    case aiProviders, aiAssistant, aiNotes, aiVoice, aiGames, aiOpenAI, aiAnthropic, aiSarvam, aiCloudflare, aiTypeSafe
}

enum SettingsRoutePolicy {

    static func initialPath(destination: PanelDestination) -> [SettingsRoute] {
        if destination == PanelDestination.settingsVoice { return [SettingsRoute.voice] }
        return []
    }

    static func rowRoute(_ row: SettingsRowID) -> SettingsRoute? {
        switch row {
        case .microphone: return SettingsRoute.microphone
        case .output: return SettingsRoute.output
        case .camera: return SettingsRoute.camera
        case .screenSharing: return SettingsRoute.screenShareQuality
        case .voiceMessages: return SettingsRoute.voice
        case .notifications: return SettingsRoute.notifications
        case .connection: return SettingsRoute.connection
        case .account: return SettingsRoute.account
        case .general: return SettingsRoute.general
        case .hostControls: return SettingsRoute.hostControls
        case .aiProviders: return SettingsRoute.aiProviders
        case .cameraQuality: return SettingsRoute.cameraQuality
        case .terms: return SettingsRoute.terms
        case .privacy: return SettingsRoute.privacy
        case .support: return SettingsRoute.support
        default: return nil
        }
    }

    static func hostRoute(_ page: PeopleRoute) -> SettingsRoute {
        switch page {
        case .root, .hostControls: return SettingsRoute.hostControls
        case .inviteCode: return SettingsRoute.hostInviteCode
        case .accessList: return SettingsRoute.hostAccessList
        case .notice: return SettingsRoute.hostNotice
        case .webinar: return SettingsRoute.hostWebinar
        case .attendeeCode: return SettingsRoute.hostAttendeeCode
        case .customLink: return SettingsRoute.hostCustomLink
        }
    }

    static func peopleRoute(_ route: SettingsRoute) -> PeopleRoute? {
        switch route {
        case .hostControls: return PeopleRoute.hostControls
        case .hostInviteCode: return PeopleRoute.inviteCode
        case .hostAccessList: return PeopleRoute.accessList
        case .hostNotice: return PeopleRoute.notice
        case .hostWebinar: return PeopleRoute.webinar
        case .hostAttendeeCode: return PeopleRoute.attendeeCode
        case .hostCustomLink: return PeopleRoute.customLink
        default: return nil
        }
    }

    static func legalPage(_ route: SettingsRoute) -> LegalPage? {
        switch route {
        case .terms: return LegalPage.terms
        case .privacy: return LegalPage.privacy
        case .support: return LegalPage.support
        default: return nil
        }
    }

    static func isHostRoute(_ route: SettingsRoute) -> Bool {
        peopleRoute(route) != nil
    }

    static func hostRouteForPeopleRoute(rawValue: String) -> SettingsRoute? {
        guard let page = PeopleRoute(rawValue: rawValue) else { return nil }
        return hostRoute(page)
    }

    static func aiUseRoute(_ use: RoomAIUse) -> SettingsRoute {
        switch use {
        case .assistant: return SettingsRoute.aiAssistant
        case .notes: return SettingsRoute.aiNotes
        case .voice: return SettingsRoute.aiVoice
        case .games: return SettingsRoute.aiGames
        }
    }

    static func aiUse(_ route: SettingsRoute) -> RoomAIUse? {
        for use in RoomAIUse.allCases where aiUseRoute(use) == route { return use }
        return nil
    }

    static func aiProviderRoute(_ provider: RoomAIProvider) -> SettingsRoute {
        switch provider {
        case .openai: return SettingsRoute.aiOpenAI
        case .anthropic: return SettingsRoute.aiAnthropic
        case .sarvam: return SettingsRoute.aiSarvam
        case .cloudflare: return SettingsRoute.aiCloudflare
        case .typesafe: return SettingsRoute.aiTypeSafe
        }
    }

    static func aiProvider(_ route: SettingsRoute) -> RoomAIProvider? {
        for provider in RoomAIProvider.allCases where aiProviderRoute(provider) == route { return provider }
        return nil
    }

    static func pathAfterHostLoss(_ path: [SettingsRoute]) -> [SettingsRoute] {
        var kept: [SettingsRoute] = []
        for route in path {
            if isHostRoute(route) { break }
            kept.append(route)
        }
        return kept
    }
}
