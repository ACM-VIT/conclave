#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct S1HomeJoinTests {
    private static let now: Double = 1793102400000.0
    private static let hour: Double = 60.0 * 60.0 * 1000.0
    private static let day: Double = 24.0 * 60.0 * 60.0 * 1000.0

    private func record(_ roomId: String, title: String, daysAgo: Double) -> RecentMeetingRecord {
        RecentMeetingRecord(id: RecentMeetingsPolicy.recordId(roomId: roomId, joinMode: .meeting), roomId: roomId, title: title,
                            joinMode: JoinMode.meeting.rawValue, role: RecentRole.participant.rawValue,
                            lastJoinedAtMillis: Self.now - daysAgo * Self.day - Self.hour,
                            endedAtMillis: Self.now - daysAgo * Self.day, end: RecentEnd.left.rawValue)
    }

    private func presenter() -> PremeetingPresenter {
        let presenter = PremeetingPresenter()
        let now = Self.now
        presenter.nowMillis = { now }
        return presenter
    }

    @Test func recentRowsShowTheirNameAndWhenTheyHappened() {
        let presenter = presenter()
        presenter.bootstrap(user: nil, recents: [
            record("lily-zoro-iris", title: "lily-zoro-iris", daysAgo: 1.0),
            record("maple-goku-tulip", title: "Design Review", daysAgo: 2.0)
        ])
        let rows = presenter.home.recents
        #expect(presenter.home.rejoin == nil)
        #expect(rows.map { $0.title } == ["lily-zoro-iris", "Design Review"])
        #expect(rows[1].relativeTime == PremeetingTimeFormatting.relative(millis: Self.now - 2.0 * Self.day - Self.hour,
                                                                          nowMillis: Self.now))
    }

    @Test func theWebinarFixtureKeepsItsOwnRouteOnHome() {
        let presenter = presenter()
        presenter.bootstrap(user: nil, recents: PremeetingFixtureScript.recents(for: .home, nowMillis: Self.now))
        let rows = presenter.home.recents
        #expect(rows.count == 3)
        #expect(rows.last?.title == WebinarLandingFixtureScript.title)
        #expect(rows.last?.routeKind == .webinarLanding)
    }
}
#endif
