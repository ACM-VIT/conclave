#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct SettingsCameraQualityPage<Route: Hashable>: View {
    let context: SettingsContext<Route>

    var body: some View {
        let settings = context.settings
        let video = settings.video
        Form {
            Section {
                Picker(SettingsCopy.rowTitle(.cameraQuality),
                       selection: Binding(get: { video.cameraPreset }, set: { settings.setCameraPreset($0) })) {
                    ForEach(video.presets, id: \.self) { preset in
                        SettingsOptionLabel(title: SettingsCopy.cameraPreset(preset), detail: SettingsCopy.cameraPresetDetail(preset, custom: video.custom))
                            .tag(preset)
                    }
                }
                .pickerStyle(.inline)
                .labelsHidden()
                .disabled(video.dataSaverOn)
                .accessibilityIdentifier("settings.quality.presets")
            } footer: {
                if let note = SettingsCopy.cameraQualityNote(video) {
                    Text(note).accessibilityIdentifier("settings.quality.footer")
                }
            }
            if video.cameraPreset == NativeCameraQualityPreset.custom.rawValue {
                Section {
                    NavigationLink(value: context.link(SettingsRoute.cameraAdvanced)) {
                        Text(ConclaveStrings.text("Advanced"))
                    }
                    .disabled(video.dataSaverOn)
                    .accessibilityIdentifier("settings.quality.advanced")
                }
            }
        }
        .formStyle(.grouped)
        .accessibilityIdentifier("settings.page.cameraQuality")
    }
}

struct SettingsShareQualityPage<Route: Hashable>: View {
    let context: SettingsContext<Route>

    var body: some View {
        let settings = context.settings
        let video = settings.video
        Form {
            Section {
                Picker(SettingsCopy.rowTitle(.screenSharing),
                       selection: Binding(get: { video.screenSharePreset }, set: { settings.setScreenSharePreset($0) })) {
                    ForEach(video.screenSharePresets, id: \.self) { preset in
                        SettingsOptionLabel(title: SettingsCopy.screenSharePreset(preset),
                                            detail: SettingsCopy.screenSharePresetDetail(preset, custom: video.screenShareCustom))
                            .tag(preset)
                    }
                }
                .pickerStyle(.inline)
                .labelsHidden()
                .accessibilityIdentifier("settings.share.presets")
            }
            if video.canShareDeviceAudio {
                Section {
                    Toggle(ConclaveStrings.text("Share Device Audio"),
                           isOn: Binding(get: { video.shareDeviceAudioOn }, set: { settings.setShareDeviceAudio($0) }))
                        .accessibilityIdentifier("settings.share.deviceAudio")
                }
            }
            if video.screenSharePreset == NativeScreenShareQualityPreset.custom.rawValue {
                Section {
                    NavigationLink(value: context.link(SettingsRoute.screenShareAdvanced)) {
                        Text(ConclaveStrings.text("Advanced"))
                    }
                    .accessibilityIdentifier("settings.share.advanced")
                }
            }
        }
        .formStyle(.grouped)
        .accessibilityIdentifier("settings.page.screenShareQuality")
    }
}

private struct SettingsOptionLabel: View {
    let title: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
            Text(detail)
                .font(.footnote)
                .foregroundStyle(HostingTheme.secondaryText)
        }
    }
}

struct SettingsAdvancedPage: View {
    let settings: SettingsPresenter
    let isScreenShare: Bool

    var body: some View {
        let video = settings.video
        let limits = isScreenShare ? video.screenShareCustom : video.custom
        Form {
            Section {
                Picker(isScreenShare ? ConclaveStrings.text("Maximum Size") : ConclaveStrings.text("Resolution"),
                       selection: Binding(get: { limits.resolution }, set: { value in
                           if isScreenShare { settings.setScreenShareResolution(value) } else { settings.setCameraResolution(value) }
                       })) {
                    ForEach(limits.resolutions, id: \.self) { option in
                        Text(SettingsCopy.resolution(option)).tag(option)
                    }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("settings.advanced.resolution")
                Picker(ConclaveStrings.text("Frame Rate"),
                       selection: Binding(get: { limits.frameRate }, set: { value in
                           if isScreenShare { settings.setScreenShareFrameRate(value) } else { settings.setCameraFrameRate(value) }
                       })) {
                    ForEach(limits.frameRates, id: \.self) { option in
                        Text(SettingsCopy.frameRate(option)).tag(option)
                    }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("settings.advanced.frameRate")
                Picker(ConclaveStrings.text("Optimize For"),
                       selection: Binding(get: { limits.optimizeFor }, set: { value in
                           if isScreenShare { settings.setScreenShareOptimizeFor(value) } else { settings.setCameraOptimizeFor(value) }
                       })) {
                    ForEach(limits.optimizeOptions, id: \.self) { option in
                        Text(isScreenShare ? SettingsCopy.screenShareOptimize(option) : SettingsCopy.cameraOptimize(option)).tag(option)
                    }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("settings.advanced.optimize")
                Picker(ConclaveStrings.text("Under Pressure"),
                       selection: Binding(get: { limits.underPressure }, set: { value in
                           if isScreenShare { settings.setScreenShareUnderPressure(value) } else { settings.setCameraUnderPressure(value) }
                       })) {
                    ForEach(limits.pressureOptions, id: \.self) { option in
                        Text(SettingsCopy.underPressure(option, isScreenShare: isScreenShare)).tag(option)
                    }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("settings.advanced.pressure")
            }
            Section {
                SettingsBitrateRow(settings: settings, limits: limits, isScreenShare: isScreenShare)
            }
            Section {
                Button(ConclaveStrings.text("Reset")) {
                    if isScreenShare { settings.restoreRecommendedScreenShare() } else { settings.restoreRecommendedQuality() }
                }
                .accessibilityIdentifier("settings.advanced.reset")
            }
        }
        .formStyle(.grouped)
        .accessibilityIdentifier(isScreenShare ? "settings.page.screenShareAdvanced" : "settings.page.cameraAdvanced")
    }
}

private struct SettingsBitrateRow: View {
    let settings: SettingsPresenter
    let limits: CameraLimitsModel
    let isScreenShare: Bool
    @State private var draft: Double = 0
    @State private var hasDraft = false

    var body: some View {
        let shown = hasDraft ? Int(draft) : limits.bitrateKbps
        VStack(alignment: .leading, spacing: 8) {
            LabeledContent(ConclaveStrings.text("Full-Quality Bitrate"), value: SettingsCopy.bitrate(shown))
                .monospacedDigit()
            Slider(value: Binding(get: { hasDraft ? draft : Double(limits.bitrateKbps) },
                                  set: { value in
                                      draft = value
                                      hasDraft = true
                                  }),
                   in: Double(limits.minBitrateKbps)...Double(limits.maxBitrateKbps),
                   step: Double(limits.bitrateStepKbps))
                .accessibilityLabel(ConclaveStrings.text("Full-Quality Bitrate"))
                .accessibilityValue(SettingsCopy.bitrate(shown))
        }
        .accessibilityIdentifier("settings.advanced.bitrate")
        .task(id: hasDraft ? Int(draft) : -1) {
            guard hasDraft else { return }
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled else { return }
            let value = Int(draft)
            if isScreenShare { settings.setScreenShareBitrate(value) } else { settings.setCameraBitrate(value) }
            hasDraft = false
        }
    }
}

struct SettingsConnectionPage: View {
    let settings: SettingsPresenter

    var body: some View {
        let general = settings.general
        let video = settings.video
        Form {
            Section {
                LabeledContent {
                    HStack(spacing: 6) {
                        Image(systemName: SettingsConnectionGlyph.symbol(general.connection))
                            .foregroundStyle(SettingsConnectionGlyph.tint(general.connection))
                            .accessibilityHidden(true)
                        Text(general.isRecovering ? ConclaveStrings.text("Reconnecting") : SettingsCopy.connectionValue(general.connection))
                    }
                } label: {
                    Text(ConclaveStrings.text("Quality"))
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("settings.connection.quality")
                Toggle(SettingsCopy.rowTitle(.dataSaver),
                       isOn: Binding(get: { video.dataSaverOn }, set: { settings.setDataSaver($0) }))
                    .disabled(video.systemDataSaverOn)
                    .accessibilityIdentifier("settings.row.dataSaver")
            } footer: {
                SettingsRowNotes(rows: [SettingsRowID.dataSaver], settings: settings)
            }
            SettingsConnectionDetails(stats: settings.stats)
        }
        .formStyle(.grouped)
        .task {
            await settings.stats.observe()
        }
        .accessibilityIdentifier("settings.page.connection")
    }
}

private struct SettingsConnectionDetails: View {
    let stats: ConnectionStatsModel

    var body: some View {
        let values = stats.values
        if values != ConnectionStatsValues.empty {
            Section {
                SettingsStatRow(title: ConclaveStrings.text("Latency"),
                                value: values.latencyMillis.map { SettingsCopy.milliseconds($0) }, identifier: "latency")
                SettingsStatRow(title: ConclaveStrings.text("Packet Loss"),
                                value: values.packetLossPercent.map { SettingsCopy.packetLoss($0) }, identifier: "packetLoss")
                SettingsStatRow(title: ConclaveStrings.text("Jitter"),
                                value: values.jitterMillis.map { SettingsCopy.milliseconds($0) }, identifier: "jitter")
                SettingsStatRow(title: ConclaveStrings.text("Video Bitrate"),
                                value: values.videoBitrateKbps.map { SettingsCopy.bitrate($0) }, identifier: "videoBitrate")
                SettingsStatRow(title: ConclaveStrings.text("Video Codec"),
                                value: values.videoCodec.isEmpty ? nil : values.videoCodec, identifier: "videoCodec")
                SettingsStatRow(title: ConclaveStrings.text("Audio Bitrate"),
                                value: values.audioBitrateKbps.map { SettingsCopy.bitrate($0) }, identifier: "audioBitrate")
                SettingsStatRow(title: ConclaveStrings.text("Upload"),
                                value: values.uploadKbps.map { SettingsCopy.bitrate($0) }, identifier: "upload")
                SettingsStatRow(title: ConclaveStrings.text("Download"),
                                value: values.downloadKbps.map { SettingsCopy.bitrate($0) }, identifier: "download")
            } header: {
                Text(ConclaveStrings.text("Details"))
            }
        }
    }
}

private struct SettingsStatRow: View {
    let title: String
    let value: String?
    let identifier: String

    var body: some View {
        if let value {
            LabeledContent(title, value: value)
                .monospacedDigit()
                .accessibilityIdentifier("settings.connection." + identifier)
        }
    }
}

enum SettingsConnectionGlyph {
    static func symbol(_ label: ConnectionQualityLabel) -> String {
        switch label {
        case .good: return ConclaveSymbols.checkmark
        case .fair: return ConclaveSymbols.exclamationmarkTriangleFill
        case .poor, .veryPoor: return ConclaveSymbols.wifiExclamationmark
        case .measuring: return ConclaveSymbols.waveform
        case .unavailable: return ConclaveSymbols.infoCircle
        }
    }

    static func tint(_ label: ConnectionQualityLabel) -> Color {
        switch label {
        case .good: return HostingTheme.statusSuccess
        case .fair: return HostingTheme.statusWarning
        case .poor, .veryPoor: return Color(uiColor: .systemRed)
        case .measuring, .unavailable: return HostingTheme.secondaryText
        }
    }
}
#endif
