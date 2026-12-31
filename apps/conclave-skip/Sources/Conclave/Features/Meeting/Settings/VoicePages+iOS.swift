#if os(iOS) && !SKIP
import SwiftUI

struct SettingsVoicePage<Route: Hashable>: View {
    let context: SettingsContext<Route>
    @State private var confirmDelete = false

    var body: some View {
        let settings = context.settings
        let chat = settings.chat
        Form {
            Section {
                Toggle(ConclaveStrings.text("Play Automatically"),
                       isOn: Binding(get: { chat.playsVoiceMessages }, set: { settings.setPlaysVoiceMessages($0) }))
                    .accessibilityIdentifier("settings.voice.playsAutomatically")
                Picker(ConclaveStrings.text("Voice"),
                       selection: Binding(get: { chat.standardVoiceId }, set: { settings.setStandardVoice($0) })) {
                    Text(ConclaveStrings.text("Automatic")).tag("")
                    ForEach(chat.standardVoices) { voice in
                        Text(SettingsCopy.voiceOption(voice)).tag(voice.id)
                    }
                }
                .pickerStyle(.navigationLink)
                .accessibilityIdentifier("settings.voice.standard")
                if chat.canPreviewStandardVoice {
                    Button(chat.standardPreview == SpeakerTestPhase.playing ? ConclaveStrings.text("Stop Preview")
                           : ConclaveStrings.text("Preview")) {
                        settings.toggleStandardVoicePreview(sentence: SettingsCopy.previewSentence())
                    }
                    .accessibilityIdentifier("settings.voice.preview")
                }
            }
            if chat.canUsePersonalVoice {
                Section {
                    Picker(ConclaveStrings.text("Your Messages"),
                           selection: Binding(get: { chat.effectiveVoiceKind }, set: { settings.setVoiceKind($0) })) {
                        Text(SettingsCopy.voiceKind(.system)).tag(VoiceKind.system)
                        Text(SettingsCopy.voiceKind(.personal)).tag(VoiceKind.personal)
                            .disabled(chat.personalVoice != PersonalVoicePhase.ready)
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                    .accessibilityIdentifier("settings.voice.kind")
                    SettingsPersonalVoiceRows(settings: settings, chat: chat, link: context.link, confirmDelete: $confirmDelete)
                } header: {
                    Text(ConclaveStrings.text("Your Messages"))
                } footer: {
                    if chat.personalVoice == PersonalVoicePhase.failed, let failure = SettingsCopy.personalVoicePhase(.failed) {
                        Text(failure).foregroundStyle(Color(uiColor: .systemRed))
                    }
                }
            }
        }
        .formStyle(.grouped)
        .task {
            let voices = await TtsSpeaker.loadStandardVoiceOptions()
            if !Task.isCancelled { settings.setStandardVoices(voices) }
        }
        .confirmationDialog(ConclaveStrings.text("Delete Your Voice?"), isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(ConclaveStrings.text("Delete"), role: .destructive) { settings.deletePersonalVoice() }
            Button(ConclaveStrings.text("Cancel"), role: .cancel) {}
        } message: {
            Text(ConclaveStrings.text("Voice messages will use the system voice."))
        }
        .accessibilityIdentifier("settings.page.voice")
    }
}

private struct SettingsPersonalVoiceRows<Route: Hashable>: View {
    let settings: SettingsPresenter
    let chat: SettingsChat
    let link: (SettingsRoute) -> Route
    @Binding var confirmDelete: Bool

    var body: some View {
        switch chat.personalVoice {
        case .ready:
            LabeledContent(ConclaveStrings.text("Your Voice"), value: SettingsCopy.personalVoicePhase(.ready) ?? "")
            Button(ConclaveStrings.text("Hear My Voice")) { settings.hearPersonalVoice() }
                .accessibilityIdentifier("settings.voice.hear")
            Button(ConclaveStrings.text("Delete My Voice…"), role: .destructive) { confirmDelete = true }
                .accessibilityIdentifier("settings.voice.delete")
        case .creating, .deleting:
            HStack(spacing: 8) {
                ProgressView()
                Text(SettingsCopy.personalVoicePhase(chat.personalVoice) ?? "")
            }
        case .unavailable:
            EmptyView()
        case .none, .recording, .review, .failed:
            NavigationLink(value: link(SettingsRoute.voiceRecord)) {
                Text(ConclaveStrings.text("Create Your Voice"))
            }
            .accessibilityIdentifier("settings.voice.create")
        }
    }
}
#endif
