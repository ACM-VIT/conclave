// Profile material-rounded-24-absolute-v1; manifest SHA256 6cdf5cbc7a1ab556e0a0c5a138f3bea314caf85b67ef04cc72c2452a1310e998; generator SHA256 ae97e25307496a6e26299f7d19835cf4cb2d14157963f0f2a28b179b2e828030.
package conclave.module

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

internal object NativeConvertedIconFixtures {
    private val OppositeWindingCache = lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        ImageVector.Builder(name = "opposite_winding", defaultWidth = 24.dp, defaultHeight = 24.dp,
            viewportWidth = 960f, viewportHeight = 960f, autoMirror = false).apply {
            path(fill = SolidColor(Color.Black), pathFillType = PathFillType.NonZero) {
                moveTo(160.0f, 160.0f)
                lineTo(800.0f, 160.0f)
                lineTo(800.0f, 800.0f)
                lineTo(160.0f, 800.0f)
                close()
                moveTo(320.0f, 320.0f)
                lineTo(320.0f, 640.0f)
                lineTo(640.0f, 640.0f)
                lineTo(640.0f, 320.0f)
                close()
            }
        }.build()
    }
    internal val OppositeWinding: ImageVector get() = OppositeWindingCache.value
    private val SameWindingCache = lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        ImageVector.Builder(name = "same_winding", defaultWidth = 24.dp, defaultHeight = 24.dp,
            viewportWidth = 960f, viewportHeight = 960f, autoMirror = false).apply {
            path(fill = SolidColor(Color.Black), pathFillType = PathFillType.NonZero) {
                moveTo(160.0f, 160.0f)
                lineTo(800.0f, 160.0f)
                lineTo(800.0f, 800.0f)
                lineTo(160.0f, 800.0f)
                close()
                moveTo(320.0f, 320.0f)
                lineTo(640.0f, 320.0f)
                lineTo(640.0f, 640.0f)
                lineTo(320.0f, 640.0f)
                close()
            }
        }.build()
    }
    internal val SameWinding: ImageVector get() = SameWindingCache.value
    private val RelativeAfterCloseCache = lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        ImageVector.Builder(name = "relative_after_close", defaultWidth = 24.dp, defaultHeight = 24.dp,
            viewportWidth = 960f, viewportHeight = 960f, autoMirror = false).apply {
            path(fill = SolidColor(Color.Black), pathFillType = PathFillType.NonZero) {
                moveTo(160.0f, 160.0f)
                lineTo(320.0f, 160.0f)
                lineTo(320.0f, 320.0f)
                lineTo(160.0f, 320.0f)
                close()
                moveTo(480.0f, 480.0f)
                lineTo(640.0f, 480.0f)
                lineTo(640.0f, 640.0f)
                lineTo(480.0f, 640.0f)
                close()
            }
        }.build()
    }
    internal val RelativeAfterClose: ImageVector get() = RelativeAfterCloseCache.value
    private val SmoothQuadraticCache = lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        ImageVector.Builder(name = "smooth_quadratic", defaultWidth = 24.dp, defaultHeight = 24.dp,
            viewportWidth = 960f, viewportHeight = 960f, autoMirror = false).apply {
            path(fill = SolidColor(Color.Black), pathFillType = PathFillType.NonZero) {
                moveTo(160.0f, 480.0f)
                quadTo(320.0f, 160.0f, 480.0f, 480.0f)
                quadTo(640.0f, 800.0f, 800.0f, 480.0f)
                lineTo(800.0f, 800.0f)
                lineTo(160.0f, 800.0f)
                close()
            }
        }.build()
    }
    internal val SmoothQuadratic: ImageVector get() = SmoothQuadraticCache.value
}
