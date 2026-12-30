#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct ReportSheetHost: ViewModifier {
    let report: ReportPresenter
    let host: ReportHost

    func body(content: Content) -> some View {
        content.sheet(isPresented: Binding(get: { report.isPresented(on: host) }, set: { shown in
            if !shown && report.isPresented(on: host) { report.dismiss() }
        })) {
            ReportSheet(report: report)
        }
    }
}

private struct ReportSheet: View {
    let report: ReportPresenter

    var body: some View {
        NavigationStack {
            if let target = report.target {
                if report.phase == ReportPhase.sent {
                    ReportSentPage(report: report, target: target)
                } else {
                    ReportForm(report: report, target: target)
                }
            }
        }
        .presentationDetents(report.phase == ReportPhase.sent ? [.medium] : [.large])
        .presentationBackground(Color(uiColor: .systemGroupedBackground))
        .presentationDragIndicator(report.canDismiss ? .visible : .hidden)
        .interactiveDismissDisabled(!report.canDismiss)
        .accessibilityIdentifier("report.sheet")
    }
}

private struct ReportForm: View {
    let report: ReportPresenter
    let target: ReportTarget
    @State private var draft = ""
    @FocusState private var isWriting: Bool

    var body: some View {
        let sending = report.phase == ReportPhase.sending
        ScrollViewReader { reader in
            form(sending: sending)
                .onChange(of: report.phase) { _, phase in
                    if phase == ReportPhase.sending { isWriting = false }
                    if phase == ReportPhase.failed {
                        Task {
                            await Task.yield()
                            withAnimation { reader.scrollTo(ReportFailureLine.anchor, anchor: .bottom) }
                        }
                        AccessibilityNotification.Announcement(ReportCopy.failure(waitMinutes: report.waitMinutes)).post()
                    }
                }
        }
        .navigationTitle(ReportCopy.title(target))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(ConclaveStrings.text("Cancel"), role: .cancel) { report.dismiss() }
                    .disabled(!report.canDismiss)
                    .accessibilityIdentifier("report.cancel")
            }
        }
    }

    private func form(sending: Bool) -> some View {
        Form {
            Section {
                ForEach(ReportReason.allCases) { reason in
                    ReportReasonRow(title: ReportCopy.reason(reason), isSelected: report.reason == reason,
                                    identifier: "report.reason." + reason.rawValue) { report.choose(reason) }
                }
            }
            .disabled(sending)
            Section {
                TextField(ConclaveStrings.text("Add details"), text: $draft, axis: .vertical)
                    .lineLimit(3...8)
                    .focused($isWriting)
                    .allowsHitTesting(!sending)
                    .accessibilityIdentifier("report.details")
            } footer: {
                Text(ReportCopy.footnote(target))
                    .accessibilityIdentifier("report.footnote")
            }
            Section {
                ReportSendRow(report: report)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                if report.phase == ReportPhase.failed {
                    ReportFailureLine(waitMinutes: report.waitMinutes)
                        .padding(.horizontal, CGFloat(DesignTokens.space8))
                        .padding(.bottom, CGFloat(DesignTokens.space16))
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                        .id(ReportFailureLine.anchor)
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: draft) { _, value in
            report.setDetails(value)
            if report.details != value { draft = report.details }
        }
    }
}

private struct ReportReasonRow: View {
    let title: String
    let isSelected: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: CGFloat(DesignTokens.space8)) {
                Text(title)
                    .foregroundStyle(Color.primary)
                Spacer(minLength: 0)
                if isSelected {
                    Image(systemName: ConclaveSymbols.checkmark)
                        .fontWeight(.semibold)
                        .foregroundStyle(HostingTheme.coralText)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
        .accessibilityIdentifier(identifier)
    }
}

private struct ReportSendRow: View {
    let report: ReportPresenter

    var body: some View {
        ConclaveFloatingActionButton(title: ConclaveStrings.text("Send Report"),
                                     isEnabled: report.canSend || report.phase == ReportPhase.sending,
                                     isPending: report.phase == ReportPhase.sending, identifier: "report.send") {
            report.send()
        }
        .frame(maxWidth: .infinity)
    }
}

private struct ReportFailureLine: View {
    static let anchor = "report.failureLine"

    let waitMinutes: Int

    var body: some View {
        Text(line)
            .font(.footnote)
            .foregroundStyle(Color(uiColor: .systemRed))
            .tint(HostingTheme.coralText)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .environment(\.openURL, OpenURLAction { url in
                UIApplication.shared.open(url)
                return .handled
            })
            .contextMenu {
                Button(ConclaveStrings.text("Copy"), systemImage: ChatSymbols.copy) {
                    UIPasteboard.general.string = ReportContact.email
                }
            }
            .accessibilityIdentifier("report.failure")
    }

    private var line: AttributedString {
        var text = AttributedString(ReportCopy.failure(waitMinutes: waitMinutes))
        if let range = text.range(of: ReportContact.email) {
            text[range].link = URL(string: ReportContact.mailURL)
            text[range].underlineStyle = .single
        }
        return text
    }
}

private struct ReportSentPage: View {
    let report: ReportPresenter
    let target: ReportTarget
    @AccessibilityFocusState private var isTitleFocused: Bool

    var body: some View {
        ScrollView {
            VStack(spacing: CGFloat(DesignTokens.space16)) {
                Image(systemName: ConclaveSymbols.checkmarkCircleFill)
                    .font(.largeTitle)
                    .foregroundStyle(Color(uiColor: .systemGreen))
                    .accessibilityHidden(true)
                Text(ConclaveStrings.text("Report sent."))
                    .font(.title3.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .accessibilityFocused($isTitleFocused)
                    .accessibilityIdentifier("report.sent")
                if report.offersHide {
                    Button { report.hideTargetMessages() } label: {
                        Text(ConclaveStrings.format("Hide Messages from %@", target.name))
                            .multilineTextAlignment(.center)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .tint(HostingTheme.coralText)
                    .accessibilityIdentifier("report.hide")
                }
            }
            .frame(maxWidth: .infinity)
            .padding(CGFloat(DesignTokens.space24))
        }
        .scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(.center)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(ConclaveStrings.text("Done")) { report.dismiss() }
                    .accessibilityIdentifier("report.done")
            }
        }
        .task { isTitleFocused = true }
    }
}
#endif
