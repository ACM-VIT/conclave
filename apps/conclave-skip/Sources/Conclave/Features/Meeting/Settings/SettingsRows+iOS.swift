#if os(iOS) && !SKIP
import AVKit
import SwiftUI
import UIKit

struct ConclaveRowLabel: View {
    let title: String
    let symbol: String?
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        HStack(spacing: 14) {
            if let symbol {
                Image(systemName: symbol)
                    .font(.body.weight(.medium))
                    .frame(width: 26)
                    .accessibilityHidden(true)
            }
            Text(title)
        }
        .foregroundStyle(isEnabled ? Color.primary : Color(uiColor: .tertiaryLabel))
    }
}

struct ConclaveValueRowStyle: LabeledContentStyle {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func makeBody(configuration: Configuration) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            LabeledContent(configuration)
        } else {
            HStack(spacing: 0) {
                configuration.label
                    .layoutPriority(1)
                Spacer(minLength: 8)
                configuration.content
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.9)
            }
        }
    }
}

struct SettingsRowView<Route: Hashable>: View {
    let row: SettingsRowID
    let showsSymbol: Bool
    let context: SettingsContext<Route>

    var body: some View {
        if let route = SettingsRoutePolicy.rowRoute(row) {
            NavigationLink(value: context.link(route)) {
                LabeledContent {
                    SettingsRowValue(row: row, settings: context.settings, roomAI: context.roomAI)
                } label: {
                    ConclaveRowLabel(title: SettingsCopy.rowTitle(row), symbol: showsSymbol ? SettingsRowSymbols.symbol(row) : nil)
                }
                .labeledContentStyle(ConclaveValueRowStyle())
            }
            .disabled(row == SettingsRowID.hostControls && context.settings.general.isRecovering)
            .accessibilityIdentifier("settings.row." + row.rawValue)
        } else {
            SettingsControlRow(row: row, showsSymbol: showsSymbol, settings: context.settings)
        }
    }
}

enum SettingsRowSymbols {
    static func symbol(_ row: SettingsRowID) -> String? {
        switch row {
        case .microphone: return ConclaveSymbols.mic
        case .output: return ConclaveSymbols.speakerWave2
        case .camera: return ConclaveSymbols.video
        case .screenSharing: return ConclaveSymbols.rectangleOnRectangle
        case .captions: return ConclaveSymbols.captionsBubble
        case .voiceMessages: return ConclaveSymbols.waveform
        case .notifications: return ConclaveSymbols.bell
        case .connection: return ConclaveSymbols.wifi
        case .account: return ConclaveSymbols.personCropCircle
        case .general: return ConclaveSymbols.gearshape
        case .hostControls: return ConclaveSymbols.personBadgeShieldCheckmarkFill
        case .aiProviders: return ConclaveSymbols.sparkles
        default: return nil
        }
    }
}

private struct SettingsRowValue: View {
    let row: SettingsRowID
    let settings: SettingsPresenter
    let roomAI: RoomAIPresenter?

    var body: some View {
        switch row {
        case .microphone: Text(SettingsRouteNames.inputName(settings.routeOwner.route))
        case .output: Text(SettingsRouteNames.outputName(settings.routeOwner.route))
        case .camera: Text(SettingsCopy.cameraFacing(settings.video.cameraFacing))
        case .cameraQuality: Text(SettingsCopy.cameraPreset(settings.video.effectiveCameraPreset))
        case .screenSharing: Text(SettingsCopy.screenSharePreset(settings.video.screenSharePreset))
        case .voiceMessages: Text(HostText.onOff(settings.chat.playsVoiceMessages))
        case .connection: Text(SettingsCopy.connectionValue(settings.general.connection))
        case .account: Text(settings.account.savedDisplayName)
        case .hostControls:
            if settings.general.isRecovering { Text(ConclaveStrings.text("Reconnecting")) }
        case .aiProviders:
            if let roomAI, roomAI.isKnown { Text(AICopy.connected(roomAI.state)) }
        default: EmptyView()
        }
    }
}

private struct SettingsControlRow: View {
    let row: SettingsRowID
    let showsSymbol: Bool
    let settings: SettingsPresenter

    var body: some View {
        let video = settings.video
        let chat = settings.chat
        let general = settings.general
        switch row {
        case .noiseSuppression:
            toggle(settings.audio.noiseSuppressionOn) { settings.setNoiseSuppression($0) }
                .disabled(settings.audio.noiseSuppression == SettingsCapability.unavailable)
        case .cameraFacing:
            SettingsLivePreviewCard(settings: settings)
                .listRowInsets(EdgeInsets())
            SettingsCameraFacingRow(settings: settings, video: video)
        case .mirror:
            toggle(video.mirrorsSelfView) { settings.setMirrorsSelfView($0) }
                .disabled(video.isAudioOnly)
        case .dataSaver:
            toggle(video.dataSaverOn) { settings.setDataSaver($0) }
                .disabled(video.systemDataSaverOn)
        case .captions: toggle(chat.captionsOn) { settings.setCaptions($0) }
        case .chatPreviews: toggle(chat.showsChatPreviews) { settings.setShowsChatPreviews($0) }
        case .knockSound: toggle(general.knockSoundOn) { settings.setKnockSound($0) }
        case .handSound: toggle(general.handSoundOn) { settings.setHandSound($0) }
        case .alwaysShowControls: toggle(general.alwaysShowControls) { settings.setAlwaysShowControls($0) }
        case .haptics: toggle(general.hapticsOn) { settings.setHaptics($0) }
        case .crashReports: toggle(general.shareCrashReports) { settings.setShareCrashReports($0) }
        case .messageNotifications: MessageNotificationsRow(notifications: SystemNotifications.shared)
        case .appearance: AppearanceSettingRow()
        case .name:
            if let editor = settings.nameEditor {
                SettingsNameRow(settings: settings, editor: editor, canEdit: settings.account.canEditName)
            } else {
                LabeledContent(SettingsCopy.rowTitle(.name), value: settings.account.savedDisplayName)
            }
        case .identity: SettingsIdentityRow(account: settings.account)
        case .signOut: SettingsSignOutRow(settings: settings)
        case .exportDiagnostics: DiagnosticsExportRow(presenter: DiagnosticsExportPresenter.shared)
        case .version:
            LabeledContent(SettingsCopy.rowTitle(.version), value: MeetingDetailsCopy.versionText())
                .textSelection(.enabled)
                .accessibilityIdentifier("settings.row.version")
        default: EmptyView()
        }
    }

    private func toggle(_ isOn: Bool, set: @escaping (Bool) -> Void) -> some View {
        Toggle(isOn: Binding(get: { isOn }, set: { set($0) })) {
            ConclaveRowLabel(title: SettingsCopy.rowTitle(row), symbol: showsSymbol ? SettingsRowSymbols.symbol(row) : nil)
        }
        .accessibilityIdentifier("settings.row." + row.rawValue)
    }
}

private struct SettingsCameraFacingRow: View {
    let settings: SettingsPresenter
    let video: SettingsVideo
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        LabeledContent(SettingsCopy.rowTitle(.cameraFacing)) {
            if dynamicTypeSize.isAccessibilitySize {
                picker.pickerStyle(.menu)
            } else {
                picker.pickerStyle(.segmented).fixedSize()
            }
        }
        .disabled(!video.canFlipCamera || video.isFlipInFlight)
        .onChange(of: video.flipFailed) { _, failed in
            if failed { SettingsTaskLifetime.announce(SettingsCopy.flipFailed()) }
        }
        .accessibilityIdentifier("settings.row.cameraFacing")
    }

    private var picker: some View {
        Picker(SettingsCopy.rowTitle(.cameraFacing),
               selection: Binding(get: { video.cameraFacing }, set: { settings.setCameraFacing(front: $0 == "front") })) {
            Text(SettingsCopy.cameraFacing("front")).tag("front")
            Text(SettingsCopy.cameraFacing("back")).tag("back")
        }
        .labelsHidden()
    }
}

private struct SettingsSignOutRow: View {
    let settings: SettingsPresenter
    @State private var confirms = false

    var body: some View {
        let account = settings.account
        Button(role: .destructive) {
            confirms = true
        } label: {
            LabeledContent {
                if account.signOutPending { ProgressView() }
            } label: {
                Text(SettingsCopy.rowTitle(.signOut)).foregroundStyle(Color(uiColor: .systemRed))
            }
        }
        .disabled(account.signOutPending)
        .accessibilityIdentifier("settings.row.signOut")
        .confirmationDialog(ConclaveStrings.text("Sign Out?"), isPresented: $confirms, titleVisibility: .visible) {
            Button(ConclaveStrings.text("Sign Out"), role: .destructive) { settings.signOut() }
            Button(ConclaveStrings.text("Cancel"), role: .cancel) {}
        } message: {
            Text(SettingsCopy.signOutMessage(isHost: account.isHost))
        }
    }
}

struct SettingsRowNotes: View {
    let rows: [SettingsRowID]
    let settings: SettingsPresenter

    var body: some View {
        if rows.contains(SettingsRowID.name) {
            if let editor = settings.nameEditor {
                SettingsNameStatus(settings: settings, editor: editor, account: settings.account)
            } else if let reason = SettingsCopy.nameReason(settings.account.nameReason) {
                Text(reason)
            }
        } else if rows.contains(SettingsRowID.messageNotifications) {
            MessageNotificationsFooter(notifications: SystemNotifications.shared)
        } else {
            let notes = notes
            if !notes.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(notes, id: \.self) { note in Text(note) }
                }
                .accessibilityIdentifier("settings.notes")
            }
        }
    }

    private var notes: [String] {
        let video = settings.video
        var result: [String] = []
        if rows.contains(SettingsRowID.noiseSuppression), let note = SettingsCopy.reason(settings.audio.noiseSuppressionReason) {
            result.append(note)
        }
        if rows.contains(SettingsRowID.cameraFacing) {
            if let note = SettingsCopy.reason(video.flipReason) { result.append(note) }
            if video.flipFailed { result.append(SettingsCopy.flipFailed()) }
        }
        if rows.contains(SettingsRowID.cameraQuality), video.qualityCappedByHost,
           let note = SettingsCopy.reason(SettingsReason.hostQualityCap) {
            result.append(note)
        }
        if rows.contains(SettingsRowID.dataSaver), video.systemDataSaverOn,
           let note = SettingsCopy.reason(SettingsReason.systemDataSaver) {
            result.append(note)
        }
        return result
    }
}

enum SettingsRouteNames {
    static func inputName(_ route: AudioRouteSnapshot) -> String {
        for input in route.inputs where input.id == route.currentInputId {
            return input.name
        }
        return route.inputs.first?.name ?? ""
    }

    static func outputName(_ route: AudioRouteSnapshot) -> String {
        LobbyAudioCopy.routeName(kind: route.routeKind.rawValue, name: route.routeName)
    }
}

struct SettingsRouteOutputRow: View {
    let owner: AudioRouteOwner

    var body: some View {
        LabeledContent {
            HStack(spacing: 8) {
                Text(SettingsRouteNames.outputName(owner.route))
                    .lineLimit(2)
                SettingsRoutePicker(onDismiss: { owner.noteSystemRoutePickerDismissed() })
                    .frame(width: 44, height: 44)
                    .accessibilityIdentifier("settings.output.picker")
            }
        } label: {
            Text(ConclaveStrings.text("Output"))
        }
        .accessibilityIdentifier("settings.output.route")
    }
}

struct SettingsTestSoundRow: View {
    let settings: SettingsPresenter
    let phase: SpeakerTestPhase

    var body: some View {
        let playing = phase == SpeakerTestPhase.playing
        Button {
            settings.playTestSound()
        } label: {
            LabeledContent {
                if playing {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text(ConclaveStrings.text("Playing"))
                    }
                }
            } label: {
                Text(ConclaveStrings.text("Play Test Sound"))
            }
        }
        .disabled(playing)
        .accessibilityValue(playing ? ConclaveStrings.text("Playing") : "")
        .accessibilityIdentifier("settings.output.testSound")
    }
}

struct SettingsLevelMeter: View {
    let segments: Int

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<MicLevelPolicy.segmentCount, id: \.self) { index in
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(index < segments ? Color(uiColor: .label) : Color(uiColor: .separator))
                    .frame(maxWidth: .infinity)
                    .frame(height: 12)
            }
        }
        .accessibilityHidden(true)
    }
}

struct SettingsMicLevelRow: View {
    let meter: MicLevelMeter

    var body: some View {
        let segments = meter.segments
        ViewThatFits(in: .horizontal) {
            LabeledContent(ConclaveStrings.text("Speak to Test")) {
                SettingsLevelMeter(segments: segments).frame(width: 120)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(ConclaveStrings.text("Speak to Test"))
                SettingsLevelMeter(segments: segments)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ConclaveStrings.text("Speak to Test"))
        .accessibilityValue(SettingsCopy.levelValue(segments))
        .accessibilityAddTraits(.updatesFrequently)
        .accessibilityIdentifier("settings.mic.level")
    }
}

struct SettingsRoutePicker: UIViewRepresentable {
    let onDismiss: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onDismiss: onDismiss)
    }

    func makeUIView(context: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.prioritizesVideoDevices = false
        view.tintColor = UIColor(HostingTheme.coralText)
        view.activeTintColor = UIColor(HostingTheme.coralText)
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {
        context.coordinator.onDismiss = onDismiss
    }

    final class Coordinator: NSObject, AVRoutePickerViewDelegate {
        var onDismiss: () -> Void

        init(onDismiss: @escaping () -> Void) {
            self.onDismiss = onDismiss
        }

        func routePickerViewDidEndPresentingRoutes(_ routePickerView: AVRoutePickerView) {
            onDismiss()
        }
    }
}

struct SettingsNameRow: View {
    let settings: SettingsPresenter
    let editor: DisplayNameEditor
    let canEdit: Bool
    @Environment(\.panelPromoteToLargeDetent) private var promoteToLarge
    @FocusState private var isFocused: Bool

    var body: some View {
        LabeledContent(SettingsCopy.rowTitle(.name)) {
            TextField(SettingsCopy.rowTitle(.name),
                      text: Binding(get: { editor.draft }, set: { settings.editDisplayName($0) }),
                      prompt: Text(ConclaveStrings.text("Your Name")))
                .multilineTextAlignment(.trailing)
                .textContentType(.name)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .focused($isFocused)
                .onSubmit { settings.flushDisplayName() }
                .disabled(!canEdit)
        }
        .onChange(of: isFocused) { _, focused in
            if focused { promoteToLarge() }
        }
        .accessibilityIdentifier("settings.row.name")
    }
}

struct SettingsNameStatus: View {
    let settings: SettingsPresenter
    let editor: DisplayNameEditor
    let account: SettingsAccount

    var body: some View {
        let phase = SettingsNamePolicy.status(isSaving: editor.isSaving, refusal: editor.refusal, draft: editor.draft,
                                              saved: account.savedDisplayName, hasEdited: settings.hasEditedName)
        let count = editor.draft.count
        VStack(alignment: .leading, spacing: 4) {
            if let status = SettingsCopy.nameStatus(phase, refusal: editor.refusal) {
                if phase == NameSavePhase.failed {
                    Label(status, systemImage: ConclaveSymbols.exclamationmarkOctagonFill)
                        .foregroundStyle(Color(uiColor: .systemRed))
                        .accessibilityIdentifier("settings.name.refusal")
                } else if phase == NameSavePhase.saving {
                    HStack(spacing: 6) {
                        ProgressView()
                        Text(status)
                    }
                    .accessibilityIdentifier("settings.name.saving")
                } else {
                    Text(status).accessibilityIdentifier("settings.name.saved")
                }
            }
            if DisplayNamePolicy.isCounterVisible(count: count) {
                Text(ConclaveStrings.format("%lld of %lld characters", count, DisplayNamePolicy.limit))
                    .monospacedDigit()
                    .accessibilityIdentifier("settings.name.counter")
            }
            if let reason = SettingsCopy.nameReason(account.nameReason) {
                Text(reason)
            }
        }
    }
}

struct SettingsIdentityRow: View {
    let account: SettingsAccount

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(account.accountName.isEmpty ? account.accountEmail : account.accountName)
            if !account.accountEmail.isEmpty && !account.accountName.isEmpty {
                Text(account.accountEmail)
                    .font(.footnote)
                    .foregroundStyle(HostingTheme.secondaryText)
            }
            if let provider = SettingsCopy.providerLine(account.accountProvider) {
                Text(provider)
                    .font(.footnote)
                    .foregroundStyle(HostingTheme.secondaryText)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("settings.row.identity")
    }
}
#endif
