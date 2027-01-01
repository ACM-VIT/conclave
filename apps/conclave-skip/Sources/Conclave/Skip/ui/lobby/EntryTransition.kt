package conclave.module

import androidx.compose.animation.ContentTransform
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect

internal fun entryRootTransform(entersCall: Boolean, reduceMotion: Boolean): ContentTransform = when {
    reduceMotion -> PageMotion.crossFade()
    entersCall -> PageMotion.openCall()
    else -> PageMotion.closeCall()
}

@Composable
internal fun StageEntryFinishedEffect(settled: Boolean) {
    LaunchedEffect(settled) {
        if (settled) {
            CallEntryTiming.shared.callShown()
            SystemNotifications.shared.stageEntryFinished()
        }
    }
}
