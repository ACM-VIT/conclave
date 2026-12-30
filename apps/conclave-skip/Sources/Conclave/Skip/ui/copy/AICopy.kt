package conclave.module

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.vector.ImageVector

internal object AICopy {
    fun useName(use: RoomAIUse): String = when (use) {
        RoomAIUse.assistant -> "ai_use_assistant"
        RoomAIUse.notes -> "ai_use_notes"
        RoomAIUse.voice -> "ai_use_voice"
        RoomAIUse.games -> "ai_use_games"
    }

    fun useIcon(use: RoomAIUse): ImageVector = when (use) {
        RoomAIUse.assistant -> ConclaveIcons.AutoAwesomeFill1
        RoomAIUse.notes -> ConclaveIcons.DescriptionFill1
        RoomAIUse.voice -> ConclaveIcons.GraphicEqFill0
        RoomAIUse.games -> ConclaveIcons.SportsEsportsFill1
    }

    fun statusName(status: RoomAIUseStatus): String = when (status) {
        RoomAIUseStatus.on -> "stg_on"
        RoomAIUseStatus.off -> "stg_off"
        RoomAIUseStatus.needsKey -> "ai_needs_key"
    }

    fun keyName(status: RoomAIKeyStatus): String = when (status) {
        RoomAIKeyStatus.missing -> "ai_key_add"
        RoomAIKeyStatus.included -> "ai_key_included"
        RoomAIKeyStatus.mine -> "ai_key_mine"
        RoomAIKeyStatus.added -> "ai_key_added"
    }

    fun keyOf(context: Context, status: RoomAIKeyStatus, owner: String?): String =
        if (owner != null) conclaveStringOf(context, "ai_key_added_by", owner) else conclaveStringOf(context, keyName(status))

    fun purposeName(provider: RoomAIProvider): String = when (provider) {
        RoomAIProvider.openai -> "ai_for_openai"
        RoomAIProvider.anthropic -> "ai_for_anthropic"
        RoomAIProvider.sarvam -> "ai_for_sarvam"
        RoomAIProvider.cloudflare, RoomAIProvider.typesafe -> "ai_for_judging"
    }

    fun needOf(context: Context, use: RoomAIUse, choices: List<RoomAIProvider>): String {
        if (use != RoomAIUse.notes) return conclaveStringOf(context, "ai_needs_key")
        val listens = choices.contains(RoomAIProvider.sarvam)
        return conclaveStringOf(context, if (listens) "ai_listens_with_names" else "ai_writes_with_names", namesOf(context, choices))
    }

    fun problemOf(context: Context, editor: RoomAIKeyEditor): String? {
        val choices = editor.choices.toList()
        return when (editor.problem) {
            RoomAIKeyProblem.none -> null
            RoomAIKeyProblem.notAKey -> if (choices.size > 1) conclaveStringOf(context, "ai_problem_choices", namesOf(context, choices))
                else conclaveStringOf(context, "ai_problem_not_a_key", editor.provider.label)
            RoomAIKeyProblem.account -> conclaveStringOf(context, "ai_problem_account")
            RoomAIKeyProblem.otherCompany -> RoomAIKeyPolicy.recognize(editor.key)?.let { conclaveStringOf(context, "ai_problem_other", it.label) }
            RoomAIKeyProblem.notForThis -> conclaveStringOf(context, "ai_problem_choices", namesOf(context, choices))
            RoomAIKeyProblem.refused -> editor.refusal
            RoomAIKeyProblem.notSaved -> conclaveStringOf(context, "ai_not_saved")
        }
    }

    fun namesOf(context: Context, choices: List<RoomAIProvider>): String {
        val names = choices.map { it.label }
        if (names.size == 2) return conclaveStringOf(context, "ai_either", names[0], names[1])
        return names.joinToString(", ")
    }
}

@Composable
internal fun aiConnectedNames(state: RoomAIState): String = RoomAIPolicy.connected(state).ifEmpty { conclaveString("ai_not_set_up") }
