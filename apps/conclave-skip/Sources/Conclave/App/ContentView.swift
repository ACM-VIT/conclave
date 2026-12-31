import SwiftUI
import Observation

#if SKIP

private func acmM3(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1.0) -> androidx.compose.ui.graphics.Color {
    androidx.compose.ui.graphics.Color(
        red: Float(r / 255.0),
        green: Float(g / 255.0),
        blue: Float(b / 255.0),
        alpha: Float(a)
    )
}
#endif

struct ContentView: View {
    @Bindable var appState: AppState

    @State private var meetingViewModel = MeetingViewModel.shared
    @State private var pendingJoinPromptRequestID: Int?
    @State private var acceptedPendingJoinURLString: String?

    private var nativeRoutes: Bool {
        NativeRouteFlags.shared.routesPremeetingNatively
    }

    var body: some View {
        let _ = PerformanceDiagnostics.render("ContentView") {
            "state=\(meetingViewModel.state.connectionState)"
        }
        Group {
            switch meetingViewModel.state.connectionState {
            case .disconnected, .connecting, .connected, .waiting, .error:
                if nativeRoutes {
                    nativeInterimBackdrop
                } else {
                    JoinView(viewModel: meetingViewModel, appState: appState)
                        .transition(.opacity)
                }

            case .joining, .joined, .reconnecting:
                MeetingView(viewModel: meetingViewModel)
                    .transition(.opacity)
            }
        }
        .overlay {
            pendingJoinPromptOverlay
        }
        .onAppear {
            continueAcceptedPendingJoinIfReady()
            handlePendingJoinURLIfNeeded()
        }
        .onChange(of: appState.pendingJoinRequestID) {
            handlePendingJoinURLIfNeeded()
        }
        .onChange(of: meetingViewModel.state.connectionState) {
            continueAcceptedPendingJoinIfReady()
            handlePendingJoinURLIfNeeded()
        }
        .preferredColorScheme(.dark)
        .tint(ACMColors.primaryOrange)
        #if SKIP
        .material3ColorScheme { scheme, _ in
            scheme.copy(
                primary: acmM3(249, 95, 74),
                onPrimary: acmM3(255, 255, 255),
                primaryContainer: acmM3(249, 95, 74),
                onPrimaryContainer: acmM3(255, 255, 255),
                secondary: acmM3(255, 0, 122),
                onSecondary: acmM3(255, 255, 255),
                background: acmM3(10, 10, 11),
                onBackground: acmM3(250, 250, 250),
                surface: acmM3(24, 24, 27),
                onSurface: acmM3(250, 250, 250),
                surfaceVariant: acmM3(35, 35, 39),
                onSurfaceVariant: acmM3(250, 250, 250, 0.74),
                error: acmM3(234, 67, 53),
                onError: acmM3(255, 255, 255),
                outline: acmM3(250, 250, 250, 0.24),
                outlineVariant: acmM3(250, 250, 250, 0.14),
                surfaceContainerLowest: acmM3(10, 10, 11),
                surfaceContainerLow: acmM3(19, 19, 22),
                surfaceContainer: acmM3(24, 24, 27),
                surfaceContainerHigh: acmM3(35, 35, 39),
                surfaceContainerHighest: acmM3(46, 46, 51),
                scrim: acmM3(0, 0, 0)
            )
        }
        #endif
    }

    private var nativeInterimBackdrop: some View {
        ACMColors.dark
            .ignoresSafeArea()
    }

    @ViewBuilder
    private var pendingJoinPromptOverlay: some View {
        if !nativeRoutes,
           pendingJoinPromptRequestID != nil,
           appState.pendingJoinURLString != nil,
           isInMeetingSession {
            ZStack {
                Color.black.opacity(0.74)
                    .ignoresSafeArea()

                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Join new meeting?")
                            .font(ACMFont.trial(18, weight: .bold))
                            .foregroundStyle(ACMColors.text)

                        Text("You are currently in \(currentRoomLabel). Leave it and join \(pendingJoinRoomLabel)?")
                            .font(ACMFont.trial(13))
                            .foregroundStyle(ACMColors.textMuted)
                    }

                    HStack(spacing: 10) {
                        Spacer()

                        Button {
                            dismissPendingJoinPrompt()
                        } label: {
                            Text("Stay")
                                .font(ACMFont.trial(12, weight: .semibold))
                                .textCase(.uppercase)
                                .foregroundStyle(ACMColors.textMuted)
                                .padding(.horizontal, 14)
                                .frame(height: 38)
                                .overlay {
                                    RoundedRectangle(cornerRadius: ACMRadius.sm)
                                        .strokeBorder(ACMColors.border, lineWidth: 1.0)
                                }
                        }
                        .buttonStyle(.plain)

                        Button {
                            acceptPendingJoinPrompt()
                        } label: {
                            Text("Leave & Join")
                                .font(ACMFont.trial(12, weight: .semibold))
                                .textCase(.uppercase)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 14)
                                .frame(height: 38)
                                .acmColorBackground(ACMColors.primaryOrange)
                                .clipShape(RoundedRectangle(cornerRadius: ACMRadius.sm))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(20)
                .frame(maxWidth: 360)
                .acmGlassRoundedRect(cornerRadius: ACMRadius.lg)
                .padding(.horizontal, 24)
            }
            .transition(.opacity)
        }
    }

    private var isInMeetingSession: Bool {
        switch meetingViewModel.state.connectionState {
        case .joining, .joined, .reconnecting, .waiting:
            return true
        case .disconnected, .connecting, .connected, .error:
            return false
        }
    }

    private var currentRoomLabel: String {
        let roomId = meetingViewModel.state.roomId.trimmingCharacters(in: .whitespacesAndNewlines)
        return roomId.isEmpty ? "your current meeting" : roomId
    }

    private var pendingJoinRoomLabel: String {
        guard let link = appState.pendingJoinURLString else {
            return "another meeting"
        }
        let target = NativeJoinLinkParser.parse(link)
        guard !target.roomId.isEmpty else { return "another meeting" }
        return target.roomId
    }

    private func handlePendingJoinURLIfNeeded() {
        guard !nativeRoutes else {
            pendingJoinPromptRequestID = nil
            return
        }
        guard let pendingURL = appState.pendingJoinURLString else {
            pendingJoinPromptRequestID = nil
            return
        }

        let pendingTarget = NativeJoinLinkParser.parse(pendingURL)
        guard !pendingTarget.roomId.isEmpty else {
            _ = appState.consumePendingJoinURLString()
            pendingJoinPromptRequestID = nil
            return
        }

        if meetingViewModel.state.connectionState == .error {
            pendingJoinPromptRequestID = nil
            meetingViewModel.resetError()
            return
        }

        guard isInMeetingSession else {
            pendingJoinPromptRequestID = nil
            return
        }

        if meetingViewModel.isCurrentRoomDeepLinkTarget(pendingTarget.roomId),
           pendingTarget.joinMode == currentJoinMode {
            _ = appState.consumePendingJoinURLString()
            pendingJoinPromptRequestID = nil
            return
        }

        pendingJoinPromptRequestID = appState.pendingJoinRequestID
    }

    private var currentJoinMode: JoinMode {
        meetingViewModel.state.isWebinarAttendee ? .webinarAttendee : .meeting
    }

    private func dismissPendingJoinPrompt() {
        _ = appState.consumePendingJoinURLString()
        pendingJoinPromptRequestID = nil
    }

    private func acceptPendingJoinPrompt() {
        guard let pendingURL = appState.consumePendingJoinURLString() else {
            pendingJoinPromptRequestID = nil
            return
        }
        acceptedPendingJoinURLString = pendingURL
        pendingJoinPromptRequestID = nil
        meetingViewModel.leaveRoom()
    }

    private func continueAcceptedPendingJoinIfReady() {
        guard let acceptedURL = acceptedPendingJoinURLString,
              !isInMeetingSession else { return }
        acceptedPendingJoinURLString = nil
        appState.openJoinURLString(acceptedURL)
    }
}

#Preview {
    ContentView(appState: AppState(defaults: IsolatedDefaults.make()))
}
