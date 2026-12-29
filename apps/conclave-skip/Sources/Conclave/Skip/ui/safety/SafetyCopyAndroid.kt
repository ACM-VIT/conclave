package conclave.module

import android.content.Context
import android.icu.text.ListFormatter

internal fun reportTitleOf(context: Context, target: ReportTarget): String =
    if (target.kind == ReportTargetKind.message) conclaveStringOf(context, "saf_report_message") else conclaveStringOf(context, "saf_report_person", target.name)

internal fun reportReasonNameOf(context: Context, reason: ReportReason): String = conclaveStringOf(context, when (reason) {
    ReportReason.harassment -> "saf_reason_harassment"
    ReportReason.hate -> "saf_reason_hate"
    ReportReason.sexual -> "saf_reason_sexual"
    ReportReason.violence -> "saf_reason_violence"
    ReportReason.spam -> "saf_reason_spam"
    ReportReason.other -> "saf_reason_other"
})

internal fun reportFootnoteOf(context: Context, target: ReportTarget): String {
    if (target.isAssistantMessage) return conclaveStringOf(context, "saf_report_footnote_assistant")
    val text = conclaveStringOf(context, "saf_report_footnote", target.name)
    return if (target.kind == ReportTargetKind.message) text + " " + conclaveStringOf(context, "saf_report_footnote_message") else text
}

internal fun reportFailureOf(context: Context, waitMinutes: Int): String = when (waitMinutes) {
    0 -> conclaveStringOf(context, "saf_report_failed", ReportContact.email)
    1 -> conclaveStringOf(context, "saf_report_wait_minute", ReportContact.email)
    else -> conclaveStringOf(context, "saf_report_wait_minutes", waitMinutes, ReportContact.email)
}

internal fun aiProviderNamesOf(context: Context, providers: List<String>): String =
    ListFormatter.getInstance(context.resources.configuration.locales[0]).format(providers)

internal fun aiConsentTitleOf(context: Context, kind: AIConsentKind): String =
    conclaveStringOf(context, when (kind) {
        AIConsentKind.liveNotes -> "trn_title"
        AIConsentKind.assistant -> "chat_mention_assistant"
        AIConsentKind.minutes -> "trn_tab_minutes"
        AIConsentKind.gameQuestions -> "saf_consent_questions_title"
        AIConsentKind.gameAnswers -> "saf_consent_answers_title"
        AIConsentKind.chatImages -> "saf_consent_image_title"
    })

internal fun aiConsentMessageOf(context: Context, prompt: AIConsentPrompt): String =
    conclaveStringOf(context, when (prompt.kind) {
        AIConsentKind.liveNotes -> "saf_consent_live_notes"
        AIConsentKind.assistant -> "saf_consent_assistant"
        AIConsentKind.minutes -> "saf_consent_minutes"
        AIConsentKind.gameQuestions -> "saf_consent_questions"
        AIConsentKind.gameAnswers -> "saf_consent_answers"
        AIConsentKind.chatImages -> "saf_consent_image"
    }, aiProviderNamesOf(context, prompt.providers.toList()))

internal fun aiConsentConfirmOf(context: Context, kind: AIConsentKind): String =
    conclaveStringOf(context, when (kind) {
        AIConsentKind.liveNotes -> "saf_start_live_notes"
        AIConsentKind.chatImages -> "ds_send"
        else -> "saf_continue"
    })

internal fun aiConsentDeclineOf(context: Context, kind: AIConsentKind): String =
    conclaveStringOf(context, if (kind == AIConsentKind.gameAnswers) "saf_play_without" else "ds_cancel")

internal fun liveNotesNoticeOf(context: Context, encodedProviders: String): String =
    conclaveStringOf(context, "stg_banner_live_notes", aiProviderNamesOf(context, AIProviderPolicy.decoded(encodedProviders).toList()))
