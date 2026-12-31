import Foundation

@MainActor
final class CallEntryTiming {
    static let shared = CallEntryTiming()

    private var tappedAt: Date? = nil
    private var sendRouteOpen = false
    private var published = ""
    private var reportsCall = false
    private var reportsMedia = false

    func tapped() {
        tappedAt = Date()
        sendRouteOpen = false
        published = ""
        reportsCall = true
        reportsMedia = true
        PerformanceDiagnostics.event("entry_tap")
    }

    func callShown() {
        guard reportsCall, let tappedAt else { return }
        reportsCall = false
        PerformanceDiagnostics.timing("entry_call_shown", startedAt: tappedAt)
    }

    func sendRouteOpened() {
        guard reportsMedia, !sendRouteOpen else { return }
        sendRouteOpen = true
        reportMediaIfFlowing()
    }

    func ownMediaPublished(microphone: Bool, camera: Bool) {
        guard reportsMedia, microphone || camera else { return }
        published = (microphone ? "microphone" : "") + (camera ? "camera" : "")
        reportMediaIfFlowing()
    }

    private func reportMediaIfFlowing() {
        guard sendRouteOpen, !published.isEmpty, let tappedAt else { return }
        reportsMedia = false
        PerformanceDiagnostics.timing("entry_own_media", startedAt: tappedAt, details: published)
    }
}
