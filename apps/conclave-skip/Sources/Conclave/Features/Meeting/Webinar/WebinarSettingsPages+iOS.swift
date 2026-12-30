#if os(iOS) && !SKIP
import SwiftUI
import UIKit

struct WebinarSettingsPage<Route: Hashable>: View {
    let people: PeoplePresenter
    let link: (PeopleRoute) -> Route
    @State private var didAppear = false
    @State private var capacityText = ""
    @State private var showsCapacityError = false
    @State private var copiedToken = 0
    @State private var showsCopied = false
    @State private var copyFeedback = 0
    @FocusState private var capacityFocused: Bool

    var body: some View {
        let host = people.host
        let snapshot = host.snapshot
        let webinar = snapshot.webinar
        let blocked = snapshot.blockedReason != MeetingBlockedReason.none.rawValue
        Form {
            if snapshot.isConfigLoading {
                Section {
                    HStack(spacing: 12) {
                        ProgressView()
                        Text(ConclaveStrings.text("Loading Settings"))
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("webinar.loading")
                }
            }
            Section {
                HostPolicyToggleRow(people: people, policy: HostPolicyID.webinarMode)
                if webinar.enabled {
                    HostPolicyToggleRow(people: people, policy: HostPolicyID.webinarPublic)
                    HostPolicyToggleRow(people: people, policy: HostPolicyID.webinarLocked)
                    HostPolicyToggleRow(people: people, policy: HostPolicyID.webinarQa)
                    maxAttendeesRow(pending: snapshot.isFieldPending(HostFieldID.capacity), blocked: blocked)
                }
            }
            if webinar.enabled {
                linkSection(webinar: webinar, blocked: blocked)
                Section {
                    NavigationLink(value: link(PeopleRoute.attendeeCode)) {
                        LabeledContent(ConclaveStrings.text("Attendee Code"),
                                       value: HostText.onOff(webinar.requiresCode))
                    }
                    .accessibilityIdentifier("webinar.attendeeCode")
                }
            }
        }
        .formStyle(.grouped)
        .tint(HostingTheme.coralText)
        .navigationTitle(ConclaveStrings.text("Webinar"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {

            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button(ConclaveStrings.text("Done")) { commitCapacity() }
                    .accessibilityIdentifier("webinar.capacity.done")
            }
        }
        .onAppear {
            guard !didAppear else { return }
            didAppear = true

            if !host.drafts.seededFromServer {
                host.drafts.capacity = String(webinar.maxAttendees)
                host.drafts.seededFromServer = true
            }
            capacityText = host.drafts.capacity
            host.refreshWebinarConfig()
        }
        .onChange(of: capacityText) { _, value in
            host.drafts.capacity = value
            if showsCapacityError && !WebinarSettingsPolicy.showsCapacityError(value) { showsCapacityError = false }
        }
        .onChange(of: capacityFocused) { _, focused in
            if !focused { commitCapacity() }
        }
        .onChange(of: snapshot.savedSerial) { _, _ in
            if host.snapshot.savedField == HostFieldID.capacity { capacityText = host.drafts.capacity }
        }
        .onChange(of: snapshot.rotatedLinkSerial) { _, _ in

            let fresh = host.snapshot.webinar.linkURL
            guard !fresh.isEmpty else { return }
            UIPasteboard.general.string = fresh
            copyFeedback += 1
            AccessibilityNotification.Announcement(ConclaveStrings.text("New link copied.")).post()
        }
        .task(id: copiedToken) {
            guard copiedToken > 0 else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { showsCopied = false }
        }
        .accessibilityIdentifier("host.page.webinar")
    }

    private func linkSection(webinar: WebinarSettingsModel, blocked: Bool) -> some View {
        Section {
            if let url = URL(string: webinar.linkURL), !webinar.linkURL.isEmpty {
                ShareLink(item: url) { Text(ConclaveStrings.text("Share Link")) }
                .accessibilityIdentifier("webinar.share")
                Button(showsCopied ? ConclaveStrings.text("Copied") : ConclaveStrings.text("Copy Link")) { copyLink() }
                .conclaveGestureFeedback(.linkCopied, trigger: copyFeedback)
                .accessibilityIdentifier("webinar.copy")
                NavigationLink(value: link(PeopleRoute.customLink)) {
                    LabeledContent(ConclaveStrings.text("Link Ending"), value: webinar.linkSlug)
                }
                .accessibilityIdentifier("webinar.customLink")
                replaceRow(webinar: webinar, blocked: blocked)
            } else {
                getLinkRow(webinar: webinar, blocked: blocked)
            }
        } header: {
            Text(ConclaveStrings.text("Attendee Link"))
        }
    }

    private func getLinkRow(webinar: WebinarSettingsModel, blocked: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                Task { _ = await people.host.ensureWebinarLink() }
            } label: {
                HStack(spacing: 8) {
                    Text(ConclaveStrings.text("Get Link"))
                    Spacer(minLength: 0)
                    if webinar.linkPhase == WebinarLinkPhase.generating { ProgressView().accessibilityHidden(true) }
                }
            }
            .disabled(blocked || webinar.linkPhase == WebinarLinkPhase.generating)
            .accessibilityIdentifier("webinar.share.generate")
            if webinar.linkPhase == WebinarLinkPhase.failed {
                Text(ConclaveStrings.text("That didn\u{2019}t work. Try again."))
                    .font(.footnote)
                    .foregroundStyle(Color(uiColor: .systemRed))
                    .accessibilityIdentifier("webinar.link.failed")
            }
        }
    }

    private func replaceRow(webinar: WebinarSettingsModel, blocked: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Button(role: .destructive) {
                people.host.requestRotateLink()
            } label: {
                HStack(spacing: 8) {
                    Text(ConclaveStrings.text("Replace Link\u{2026}")).foregroundStyle(Color(uiColor: .systemRed))
                    Spacer(minLength: 0)
                    if webinar.linkPhase == WebinarLinkPhase.rotating { ProgressView().accessibilityHidden(true) }
                }
            }
            .disabled(blocked || webinar.linkPhase == WebinarLinkPhase.rotating)
            .modifier(HostRowConfirmation(people: people, kinds: [PeopleConfirmationKind.rotateWebinarLink]))
            .accessibilityIdentifier("webinar.rotate")
            HostInlineFailureLine(people: people, sourceKey: HostFieldID.customLink)
        }
    }

    private func maxAttendeesRow(pending: Bool, blocked: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Stepper(onIncrement: { stepCapacity(by: 10) }, onDecrement: { stepCapacity(by: -10) }) {
                LabeledContent {
                    HStack(spacing: 8) {
                        if pending { ProgressView().accessibilityHidden(true) }
                        TextField(ConclaveStrings.text("Max Attendees"), text: $capacityText)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .monospacedDigit()
                            .frame(maxWidth: 80)
                            .focused($capacityFocused)
                            .accessibilityLabel(ConclaveStrings.text("Max Attendees"))
                            .accessibilityIdentifier("webinar.capacity.field")
                    }
                } label: {
                    Text(ConclaveStrings.text("Max Attendees"))
                    WebinarHereNow(host: people.host)
                }
            }
            .disabled(blocked || pending)
            .accessibilityIdentifier("webinar.capacity")
            if showsCapacityError {
                Text(ConclaveStrings.text("Enter a number from 1 to 5,000."))
                    .font(.footnote)
                    .foregroundStyle(Color(uiColor: .systemRed))
                    .accessibilityIdentifier("webinar.capacity.error")
            }
            HostInlineFailureLine(people: people, sourceKey: HostFieldID.capacity)
        }
    }

    private func stepCapacity(by delta: Int) {
        let current = HostControlsPolicy.capacity(capacityText) ?? people.host.snapshot.webinar.maxAttendees
        let next = min(HostControlsPolicy.capacityMax, max(HostControlsPolicy.capacityMin, current + delta))
        capacityText = String(next)
        commitCapacity()
    }

    private func commitCapacity() {
        capacityFocused = false
        if WebinarSettingsPolicy.showsCapacityError(capacityText) {
            showsCapacityError = true
            return
        }
        showsCapacityError = false
        guard let value = WebinarSettingsPolicy.capacityToCommit(capacityText,
                                                                  current: people.host.snapshot.webinar.maxAttendees) else { return }
        people.host.setMaxAttendees(value)
    }

    private func copyLink() {
        let host = people.host
        Task {
            guard let value = await host.ensureWebinarLink(), !value.isEmpty else { return }
            UIPasteboard.general.string = value
            copyFeedback += 1
            showsCopied = true
            copiedToken += 1
            AccessibilityNotification.Announcement(ConclaveStrings.text("Copied")).post()
        }
    }
}

private struct WebinarHereNow: View {
    let host: HostControlsPresenter

    var body: some View {
        Text(ConclaveStrings.format("%lld here now", host.attendeeCount))
            .monospacedDigit()
            .accessibilityIdentifier("webinar.watching")
    }
}

struct AttendeeCodePage: View {
    let people: PeoplePresenter
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let host = people.host
        let snapshot = host.snapshot
        let known = host.knownAttendeeCode
        let link = snapshot.webinar.linkURL
        HostCodePage(
            people: people,
            model: HostCodePageModel(
                tag: "webinar.attendeeCode", pageTag: "host.page.attendeeCode", title: ConclaveStrings.text("Attendee Code"),
                requiresCode: snapshot.webinar.requiresCode, knownCode: known,
                saving: snapshot.isFieldPending(HostFieldID.attendeeCode), fieldID: HostFieldID.attendeeCode,
                consequence: ConclaveStrings.text("Attendees can\u{2019}t watch without this code."),
                confirmation: PeopleConfirmationKind.clearAttendeeCode,
                shareText: link.isEmpty ? ConclaveStrings.format("Conclave attendee code: %@", known)
                    : ConclaveStrings.format("Watch my Conclave webinar: %@\nAttendee code: %@", link, known)),
            savedToken: snapshot.savedField == HostFieldID.attendeeCode ? snapshot.savedSerial : 0,
            draft: { host.drafts.attendeeCode },
            setDraft: { host.drafts.attendeeCode = $0 },
            onSave: { host.setAttendeeCode($0) },
            onClear: { host.requestClearAttendeeCode() })
        .onChange(of: host.isWebinarSettingsReachable) { _, reachable in
            if !reachable { dismiss() }
        }
    }
}

struct CustomLinkPage: View {
    let people: PeoplePresenter
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @State private var didSeed = false

    var body: some View {
        let host = people.host
        let snapshot = host.snapshot
        let saving = snapshot.isFieldPending(HostFieldID.customLink)
        let blocked = snapshot.blockedReason != MeetingBlockedReason.none.rawValue
        Form {
            Section {
                TextField(ConclaveStrings.text("Link Ending"), text: $draft)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.asciiCapable)
                    .submitLabel(.done)
                    .onSubmit { save() }
                    .disabled(saving || blocked)
                    .accessibilityLabel(ConclaveStrings.text("Link Ending"))
                    .accessibilityIdentifier("webinar.customLink.field")
                HostInlineFailureLine(people: people, sourceKey: HostFieldID.customLink)
            } footer: {
                switch WebinarSettingsPolicy.slugNote(draft, current: snapshot.webinar.linkSlug) {
                case .none: EmptyView()
                case .endsCurrentLink: Text(ConclaveStrings.text("The current link will stop working."))
                case .tooShort: Text(ConclaveStrings.text("Use 3 or more letters, numbers or hyphens."))
                }
            }
            Section {
                Button {
                    save()
                } label: {
                    HStack(spacing: 8) {
                        Text(ConclaveStrings.text("Save"))
                        Spacer(minLength: 0)
                        if saving { ProgressView().accessibilityHidden(true) }
                    }
                }
                .disabled(!WebinarSettingsPolicy.canSaveSlug(draft, current: snapshot.webinar.linkSlug, isPending: saving, isBlocked: blocked))
                .accessibilityIdentifier("webinar.customLink.save")
            }
        }
        .formStyle(.grouped)
        .navigationTitle(ConclaveStrings.text("Link Ending"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if !didSeed {
                didSeed = true
                draft = snapshot.webinar.linkSlug
            }
        }
        .onChange(of: draft) { _, value in
            let sanitized = WebinarSettingsPolicy.sanitizedSlug(value)
            if sanitized != value {
                draft = sanitized
                return
            }
            host.drafts.slug = sanitized
        }
        .onChange(of: snapshot.savedSerial) { _, _ in
            guard host.snapshot.savedField == HostFieldID.customLink else { return }
            draft = host.drafts.slug
        }
        .onChange(of: host.isWebinarSettingsReachable) { _, reachable in
            if !reachable { dismiss() }
        }
        .accessibilityIdentifier("host.page.customLink")
    }

    private func save() {
        people.host.setLinkSlug(draft)
    }
}
#endif
