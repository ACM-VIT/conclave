#if os(iOS) && !SKIP
import AVFoundation
import SwiftUI

struct SettingsMicrophonePage: View {
    let settings: SettingsPresenter

    var body: some View {
        let audio = settings.audio
        let route = settings.routeOwner.route
        Form {
            if !route.inputs.isEmpty {
                Section {
                    Picker(ConclaveStrings.text("Microphone"),
                           selection: Binding(get: { route.currentInputId }, set: { settings.requestInput(id: $0) })) {
                        ForEach(route.inputs) { input in
                            Text(input.name).tag(input.id)
                        }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                    .accessibilityIdentifier("settings.mic.inputs")
                }
            }
            Section {
                Toggle(SettingsCopy.rowTitle(.noiseSuppression),
                       isOn: Binding(get: { audio.noiseSuppressionOn }, set: { settings.setNoiseSuppression($0) }))
                    .disabled(audio.noiseSuppression == SettingsCapability.unavailable)
                    .accessibilityIdentifier("settings.row.noiseSuppression")
                if route.canShowMicModes {
                    Button(ConclaveStrings.text("Mic Mode…")) {
                        AVCaptureDevice.showSystemUserInterface(.microphoneModes)
                    }
                    .accessibilityIdentifier("settings.mic.modes")
                }
            } footer: {
                SettingsRowNotes(rows: [SettingsRowID.noiseSuppression], settings: settings)
            }
            Section {
                if audio.micPhase == .recording {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(ConclaveStrings.format("Keep speaking, %lld s left", audio.recordingSecondsLeft))
                            .monospacedDigit()
                        SettingsMicLevelRow(meter: settings.micLevel)
                    }
                } else if audio.micPhase == .unavailable {
                    Text(audio.micTestReason == .permissionDenied
                         ? ConclaveStrings.text("Microphone access is off.")
                         : ConclaveStrings.text("Microphone unavailable"))
                } else if audio.isMuted {
                    Text(ConclaveStrings.text("Unmute to Test"))
                        .foregroundStyle(HostingTheme.secondaryText)
                        .accessibilityIdentifier("settings.mic.unmuteToTest")
                } else if audio.micPhase == MicTestPhase.starting {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text(SettingsCopy.micPhase(MicTestPhase.starting) ?? "")
                    }
                    .accessibilityIdentifier("settings.mic.starting")
                } else {
                    SettingsMicLevelRow(meter: settings.micLevel)
                }
                if audio.canRecordMicTest {
                    SettingsRecordReplayRow(settings: settings, phase: audio.micPhase)
                }
            } footer: {
                if audio.micPhase == .recording {
                    Text(ConclaveStrings.text("Your microphone is paused in the meeting while you record."))
                }
            }
        }
        .formStyle(.grouped)
        .task {
            await settings.runMicTest()
        }
        .onDisappear { settings.stopMicTest() }
        .accessibilityIdentifier("settings.page.microphone")
    }
}

struct SettingsSpeakerPage: View {
    let settings: SettingsPresenter

    var body: some View {
        Form {
            Section {
                SettingsRouteOutputRow(owner: settings.routeOwner)
                SettingsTestSoundRow(settings: settings, phase: settings.audio.speakerTest)
            }
        }
        .formStyle(.grouped)
        .accessibilityIdentifier("settings.page.output")
    }
}

private struct SettingsRecordReplayRow: View {
    let settings: SettingsPresenter
    let phase: MicTestPhase

    var body: some View {
        Button {
            if phase == MicTestPhase.replaying || phase == MicTestPhase.recording {
                settings.micSampleFinished()
            } else {
                settings.recordMicSample()
            }
        } label: {
            LabeledContent {
                if phase == MicTestPhase.recording || phase == MicTestPhase.replaying {
                    Text(SettingsCopy.micPhase(phase) ?? "")
                }
            } label: {
                Text(phase == .unavailable ? ConclaveStrings.text("Retry")
                     : phase == .recording ? ConclaveStrings.text("Stop")
                     : ConclaveStrings.text("Record and Replay"))
            }
        }
        .accessibilityIdentifier("settings.mic.recordReplay")
    }
}
#endif
