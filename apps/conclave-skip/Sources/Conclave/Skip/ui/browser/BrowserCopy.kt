package conclave.module

import androidx.compose.runtime.Composable

internal val browserStringResources: List<String> = listOf(
    "br_title", "br_shared_by", "br_you_sharing", "br_live", "br_website", "br_go", "br_navigating", "br_keyboard",
    "br_mute_audio", "br_unmute_audio", "br_session_info", "br_more_actions", "br_starting", "br_load_failed",
    "br_reconnecting", "br_region", "br_viewer_hint", "br_play_audio", "br_err_empty", "br_err_spaces", "br_err_scheme",
    "br_err_invalid", "br_fail_page", "br_provider_chromium", "br_provider_cloud", "act_close_browser",
    "act_close_browser_title", "act_close_message", "act_close_confirm", "act_two_facts", "ds_try_again", "ds_cancel",
    "ds_close", "stg_show_video", "ds_back", "br_forward", "br_reload", "br_hide_keyboard", "br_address", "br_copy", "pm_paste",
    "br_who_can_use", "br_everyone", "br_only_me", "br_only", "br_opening", "br_unreachable", "br_undrawable", "br_copied",
    "br_nothing_selected", "br_zoom_in", "br_zoom_out", "br_scroll_up", "br_scroll_down",
)

internal fun browserStateResource(model: BrowserStageModel): String? {
    if (model.navigatePending) return "br_navigating"
    return when (model.load) {
        BrowserLoadState.starting -> "br_starting"
        BrowserLoadState.loading, BrowserLoadState.live -> "br_live"
        BrowserLoadState.reconnecting -> "br_reconnecting"
        BrowserLoadState.failed -> null
    }
}

internal fun browserSharerResource(model: BrowserStageModel): String? {
    if (!model.isActive) return null
    if (model.isYouSharing) return "br_you_sharing"
    if (model.sharedByName.isEmpty()) return null
    return "br_shared_by"
}

@Composable
internal fun browserHeaderStatus(model: BrowserStageModel): String {
    if (!model.isActive) return ""
    val stateName = browserStateResource(model)
    val state = if (stateName != null) conclaveString(stateName) else ""
    if (model.hostLabel.isEmpty()) return state
    if (state.isEmpty()) return model.hostLabel
    return conclaveString("act_two_facts", model.hostLabel, state)
}

@Composable
internal fun browserSharer(model: BrowserStageModel): String? {
    val name = browserSharerResource(model) ?: return null
    return if (name == "br_shared_by") conclaveString(name, model.sharedByName) else conclaveString(name)
}

@Composable
internal fun browserRegionLabel(model: BrowserStageModel): String {
    val sharer = browserSharer(model) ?: ""
    val site = if (model.hostLabel.isEmpty()) sharer else model.hostLabel
    if (site.isEmpty()) return conclaveString("br_title")
    return conclaveString("br_region", site)
}

@Composable
internal fun browserInlineMessage(model: BrowserStageModel): String? {
    val name = activitiesValidationResource(model.validation) ?: activitiesFailureResource(model.commandFailure) ?: return null
    return conclaveString(name)
}

@Composable
internal fun browserSessionInfo(model: BrowserStageModel): String = activitiesProviderTitle(model.provider)

@Composable
internal fun browserPageSharer(model: BrowserPageModel): String {
    if (model.isYouSharing) return conclaveString("br_you_sharing")
    return if (model.sharerName.isEmpty()) "" else conclaveString("br_shared_by", model.sharerName)
}

@Composable
internal fun browserPageOnlySharer(model: BrowserPageModel): String =
    if (model.isYouSharing) conclaveString("br_only_me") else conclaveString("br_only", model.sharerName)

internal fun browserPageNoticeResource(notice: BrowserPageNotice): String? = when (notice) {
    BrowserPageNotice.none -> null
    BrowserPageNotice.opening -> "br_opening"
    BrowserPageNotice.reconnecting -> "br_reconnecting"
    BrowserPageNotice.unreachable -> "br_unreachable"
    BrowserPageNotice.undrawable -> "br_undrawable"
}

@Composable
internal fun browserPageNotice(notice: BrowserPageNotice): String? = browserPageNoticeResource(notice)?.let { conclaveString(it) }

internal fun browserPageChipResource(model: BrowserPageModel, note: BrowserPageNote): String? {
    activitiesValidationResource(model.problem)?.let { return it }
    if (model.didNotOpen) return activitiesFailureResource(BrowserFailure.navigateFailed)
    if (model.notice == BrowserPageNotice.reconnecting && model.hasPicture) return "br_reconnecting"
    return when (note) {
        BrowserPageNote.none -> null
        BrowserPageNote.copied -> "br_copied"
        BrowserPageNote.nothingSelected -> "br_nothing_selected"
    }
}

@Composable
internal fun browserPageChip(page: BrowserPagePresenter, model: BrowserPageModel): String? =
    browserPageChipResource(model, page.note)?.let { conclaveString(it) }
