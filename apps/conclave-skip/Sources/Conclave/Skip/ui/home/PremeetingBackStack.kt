package conclave.module

internal sealed interface PremeetingKey {

    object HomeKey : PremeetingKey {
        override fun toString(): String = "HomeKey"
    }

    data class LobbyKey(val routeId: Int, val roomId: String) : PremeetingKey
    data class WebinarLandingKey(val routeId: Int, val roomId: String) : PremeetingKey
    data class AccountKey(val routeId: Int) : PremeetingKey
    data class LegalKey(val routeId: Int, val page: LegalPage) : PremeetingKey
    data class SettingsKey(val routeId: Int) : PremeetingKey
}

internal object PremeetingBackStack {

    fun from(path: List<PremeetingRoute>): List<PremeetingKey> = listOf(PremeetingKey.HomeKey) + path.map { key(it) }

    fun key(route: PremeetingRoute): PremeetingKey = when (route.kind) {
        PremeetingRouteKind.lobby -> PremeetingKey.LobbyKey(route.id, route.roomId)
        PremeetingRouteKind.webinarLanding -> PremeetingKey.WebinarLandingKey(route.id, route.roomId)
        PremeetingRouteKind.account -> PremeetingKey.AccountKey(route.id)
        PremeetingRouteKind.terms -> PremeetingKey.LegalKey(route.id, LegalPage.terms)
        PremeetingRouteKind.privacy -> PremeetingKey.LegalKey(route.id, LegalPage.privacy)
        PremeetingRouteKind.support -> PremeetingKey.LegalKey(route.id, LegalPage.support)
        PremeetingRouteKind.settings -> PremeetingKey.SettingsKey(route.id)
    }

    fun popped(path: List<PremeetingRoute>): List<PremeetingRoute> = if (path.isEmpty()) path else path.dropLast(1)
}
