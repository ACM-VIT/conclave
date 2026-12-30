package conclave.module

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class S1HomeJoinBridgeTests {
    private val now = 1793102400000.0
    private val hour = 3600000.0
    private val day = 86400000.0

    private fun record(roomId: String, title: String, daysAgo: Double): RecentMeetingRecord = RecentMeetingRecord(
        id = RecentMeetingsPolicy.recordId(roomId = roomId, joinMode = JoinMode.meeting), roomId = roomId, title = title,
        joinMode = JoinMode.meeting.rawValue, role = RecentRole.participant.rawValue,
        lastJoinedAtMillis = now - daysAgo * day - hour, endedAtMillis = now - daysAgo * day, end = RecentEnd.left.rawValue,
    )

    private fun presenter(): PremeetingPresenter {
        val presenter = PremeetingPresenter()
        presenter.nowMillis = { 1793102400000.0 }
        return presenter
    }

    @Test fun homeRowsKeepTheRowsThatDidNotChange() {
        val presenter = presenter()
        presenter.bootstrap(user = null, recents = skip.lib.Array(listOf(
            record("lily-zoro-iris", "lily-zoro-iris", 1.0),
            record("maple-goku-tulip", "Design Review", 2.0),
            record("rose-sora-luffy", "ROSE-SORA-LUFFY", 3.0),
        )))
        assertNull(presenter.home.rejoin)
        val cache = HomeRowsCache()
        val rows = cache.rows(presenter.home)
        assertEquals(listOf("lily-zoro-iris", "Design Review", "ROSE-SORA-LUFFY"), rows.map { it.title })
        assertEquals(PremeetingTimeFormatting.relative(millis = now - 2.0 * day - hour, nowMillis = now), rows[1].relativeTime)

        presenter.removeRecent(id = rows[2].id)
        val next = cache.rows(presenter.home)
        assertEquals(2, next.size)
        assertSame(rows[0], next[0])
        assertSame(rows[1], next[1])
    }

    @Test fun onlyTheWebinarFixtureOpensAsAWebinar() {
        val presenter = presenter()
        presenter.bootstrap(user = null, recents = PremeetingFixtureScript.recents(for_ = PremeetingFixtureState.home, nowMillis = now))
        val rows = HomeRowsCache().rows(presenter.home)
        assertEquals(listOf(false, false, true), rows.map { it.isWebinar })
        assertEquals(WebinarLandingFixtureScript.title, rows[2].title)
    }
}
