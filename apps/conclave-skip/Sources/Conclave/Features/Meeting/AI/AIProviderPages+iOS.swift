#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct AIProvidersPage<Route: Hashable>: View {
    let roomAI: RoomAIPresenter
    let link: (SettingsRoute) -> Route

    var body: some View {
        Form {
            Section {
                ForEach(RoomAIUse.allCases, id: \.self) { use in
                    let status = roomAI.status(use)
                    let label = LabeledContent {
                        Text(AICopy.status(status))
                    } label: {
                        ConclaveRowLabel(title: AICopy.use(use), symbol: AICopy.symbol(use))
                    }
                    Group {
                        if roomAI.showsSettings(use) {
                            NavigationLink(value: link(SettingsRoutePolicy.aiUseRoute(use))) { label }
                        } else {
                            Button { roomAI.openKey(for: use, on: .panel) } label: { label }.tint(.primary)
                        }
                    }
                    .accessibilityIdentifier("ai.use." + use.rawValue)
                }
            }
            Section {
                ForEach(RoomAIProvider.allCases, id: \.self) { provider in
                    let status = roomAI.keyStatus(provider)
                    Button {
                        roomAI.openKey(provider, on: .panel)
                    } label: {
                        LabeledContent {
                            Text(AICopy.key(status, owner: roomAI.keyOwnerName(provider)))
                                .foregroundStyle(status == RoomAIKeyStatus.missing ? HostingTheme.coralText : HostingTheme.secondaryText)
                        } label: {
                            HStack(spacing: 14) {
                                AICompanyLogo(provider: provider, size: 26)
                                Text(provider.label)
                            }
                        }
                    }
                    .tint(.primary)
                    .accessibilityIdentifier("ai.provider." + provider.rawValue)
                }
            } header: {
                Text(ConclaveStrings.text("Keys"))
            }
        }
        .formStyle(.grouped)
        .labeledContentStyle(ConclaveValueRowStyle())
        .accessibilityIdentifier("ai.providers")
    }
}

struct AICompanyLogo: View {
    let provider: RoomAIProvider
    let size: CGFloat

    var body: some View {
        Image(AICopy.logo(provider))
            .resizable()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.275, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct AIUsePage: View {
    let roomAI: RoomAIPresenter
    let use: RoomAIUse

    var body: some View {
        let status = roomAI.status(use)
        Form {
            if status == RoomAIUseStatus.needsKey {
                Button { roomAI.openKey(for: use, on: .panel) } label: {
                    LabeledContent(AICopy.use(use), value: AICopy.status(status))
                }
                .tint(.primary)
                .accessibilityIdentifier("ai.key")
            }
            if roomAI.showsSettings(use) {
                AIUseSettings(roomAI: roomAI, use: use, isOn: status != RoomAIUseStatus.off)
            }
        }
        .formStyle(.grouped)
        .accessibilityIdentifier("ai.page." + use.rawValue)
        .task(id: roomAI.writingKeys) { await roomAI.refreshModels() }
    }
}

private struct AIUseSettings: View {
    let roomAI: RoomAIPresenter
    let use: RoomAIUse
    let isOn: Bool

    var body: some View {
        let canChange = roomAI.canChange(use)
        let isPending = roomAI.pending == use.rawValue
        Section {
            if canChange {
                Toggle(isOn: Binding(get: { isOn }, set: { on in Task { await roomAI.setEnabled(use, on: on) } })) {
                    HStack(spacing: 8) {
                        Text(ConclaveStrings.text("On for Everyone"))
                        Spacer(minLength: 0)
                        if isPending { ProgressView().accessibilityHidden(true) }
                    }
                }
                .accessibilityIdentifier("ai.enabled")
            } else {
                LabeledContent(AICopy.use(use), value: AICopy.status(roomAI.status(use)))
                    .accessibilityIdentifier("ai.enabled")
            }
            if isOn {
                if use == RoomAIUse.notes {
                    AIModelPicker(roomAI: roomAI, use: use, title: ConclaveStrings.text("Listens With"),
                                  features: [RoomAIFeatureID.transcription])
                }
                if !use.writingFeatures.isEmpty {
                    AIModelPicker(roomAI: roomAI, use: use,
                                  title: use == RoomAIUse.notes ? ConclaveStrings.text("Writes With") : ConclaveStrings.text("Model"),
                                  features: use.writingFeatures)
                }
            }
        } footer: {
            if roomAI.failure == use.rawValue {
                AIFailureText(text: roomAI.failureText)
            }
        }
        .disabled(isPending)
    }
}

private struct AIFailureText: View {
    let text: String

    var body: some View {
        let shown = text.isEmpty ? AICopy.notSaved() : text
        Text(shown)
            .foregroundStyle(Color(uiColor: .systemRed))
            .accessibilityIdentifier("ai.failure")
            .onAppear { AccessibilityNotification.Announcement(shown).post() }
    }
}

private struct AIModelPicker: View {
    let roomAI: RoomAIPresenter
    let use: RoomAIUse
    let title: String
    let features: [RoomAIFeatureID]

    var body: some View {
        if let first = features.first {
            let current = RoomAIPolicy.model(first, in: roomAI.state)
            let models = roomAI.models(first)
            if roomAI.canChooseModel(features) {
                Picker(title, selection: Binding(get: { current }, set: { model in
                    Task { await roomAI.setModel(use, features: features, model: model) }
                })) {
                    ForEach(models) { model in
                        Text(model.label).tag(model.id)
                    }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("ai.model." + first.rawValue)
            } else {
                LabeledContent(title, value: models.first { $0.id == current }?.label ?? current)
                    .accessibilityIdentifier("ai.model." + first.rawValue)
            }
        }
    }
}

#endif
