package conclave.module

import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.AnimatedContentTransitionScope.SlideDirection
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import androidx.navigation3.ui.LocalNavAnimatedContentScope
import androidx.navigation3.ui.NavDisplay

internal enum class PageTravel { Sideways, Upward }

internal object PageMotion {
    private const val MILLIS = 340
    private const val BACKGROUND_SCALE = 0.93f
    private const val PARALLAX = 4
    private val settle = CubicBezierEasing(0.2f, 0f, 0f, 1f)

    fun <T> spec(): FiniteAnimationSpec<T> = tween(MILLIS, easing = settle)

    fun travel(key: PremeetingKey): PageTravel = when (key) {
        is PremeetingKey.LobbyKey, is PremeetingKey.WebinarLandingKey -> PageTravel.Upward
        is PremeetingKey.HomeKey, is PremeetingKey.AccountKey, is PremeetingKey.LegalKey, is PremeetingKey.SettingsKey -> PageTravel.Sideways
    }

    fun metadata(key: PremeetingKey, reduceMotion: Boolean): Map<String, Any> {
        val travel = travel(key)
        return NavDisplay.transitionSpec { open(travel, reduceMotion) } +
            NavDisplay.popTransitionSpec { close(travel, reduceMotion) } +
            NavDisplay.predictivePopTransitionSpec { close(travel, reduceMotion) }
    }

    private fun AnimatedContentTransitionScope<*>.open(travel: PageTravel, reduceMotion: Boolean): ContentTransform = when {
        reduceMotion -> crossFade()
        travel == PageTravel.Upward -> slideIntoContainer(SlideDirection.Up, spec()) togetherWith scaleOut(spec(), BACKGROUND_SCALE)
        else -> slideIntoContainer(SlideDirection.Start, spec()) togetherWith
            slideOutOfContainer(SlideDirection.Start, spec()) { it / PARALLAX }
    }

    private fun AnimatedContentTransitionScope<*>.close(travel: PageTravel, reduceMotion: Boolean): ContentTransform = when {
        reduceMotion -> crossFade()
        travel == PageTravel.Upward -> scaleIn(spec(), BACKGROUND_SCALE) togetherWith slideOutOfContainer(SlideDirection.Down, spec())
        else -> slideIntoContainer(SlideDirection.End, spec()) { it / PARALLAX } togetherWith
            slideOutOfContainer(SlideDirection.End, spec())
    }

    fun openCall(): ContentTransform = slideInVertically(spec()) { it } togetherWith scaleOut(spec(), BACKGROUND_SCALE)

    fun closeCall(): ContentTransform = ContentTransform(
        targetContentEnter = scaleIn(spec(), BACKGROUND_SCALE),
        initialContentExit = slideOutVertically(spec()) { it },
        targetContentZIndex = -1f,
    )

    fun crossFade(): ContentTransform = fadeIn(ConclaveMotion.crossFade()) togetherWith fadeOut(ConclaveMotion.crossFade())
}

@Composable
internal fun MovingPage(content: @Composable () -> Unit) {
    val lift by LocalNavAnimatedContentScope.current.transition.animateFloat({ PageMotion.spec() }, label = "page.lift") { state ->
        if (state == EnterExitState.Visible) 0f else 1f
    }
    val edge = MaterialTheme.colorScheme.outlineVariant
    Box(
        Modifier.fillMaxSize()
            .graphicsLayer {
                if (lift > 0f) {
                    clip = true
                    shape = RoundedCornerShape(CORNER * lift)
                }
            }
            .drawWithContent {
                drawContent()
                if (lift > 0f) {
                    val line = 1.dp.toPx()
                    drawRoundRect(edge, Offset(line / 2f, line / 2f), Size(size.width - line, size.height - line),
                        CornerRadius((CORNER * lift).toPx()), style = Stroke(line), alpha = lift.coerceAtMost(1f))
                }
            },
    ) {
        content()
    }
}

private val CORNER = 28.dp
