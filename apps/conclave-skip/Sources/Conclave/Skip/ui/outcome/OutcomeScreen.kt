package conclave.module

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

@Composable
internal fun OutcomeScreen(premeeting: PremeetingPresenter) {
    val outcome = premeeting.outcome ?: return
    val bodyName = OutcomeUi.bodyName(outcome)
    val message = when {
        OutcomeUi.hasBody(outcome.variant) -> if (bodyName.isEmpty()) outcome.serverDetail else conclaveString(bodyName)
        outcome.variant == OutcomeVariant.removed && outcome.serverDetail.isNotEmpty() -> OutcomeUi.quoted(outcome.serverDetail)
        else -> ""
    }
    ConclaveFullScreenStatus(
        title = conclaveString(OutcomeUi.titleName(outcome.variant)),
        message = message,
        titleIdentifier = "outcome.title",
        messageIdentifier = "outcome.detail",
        modifier = Modifier.testTag("outcome." + outcome.variant.rawValue),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (outcome.primary != OutcomeAction.none) {
                ConclaveButton(conclaveString(OutcomeUi.actionName(outcome.primary)), ConclaveButtonRole.Primary, "outcome.primary",
                    onClick = { premeeting.performOutcomeAction(outcome.primary) })
            }
            if (outcome.secondary != OutcomeAction.none) {
                ConclaveButton(conclaveString(OutcomeUi.actionName(outcome.secondary)), ConclaveButtonRole.Tonal, "outcome.secondary",
                    onClick = { premeeting.performOutcomeAction(outcome.secondary) })
            }
            val agreement = LegalLinks.agreement(outcomeAction = outcome.primary)
            if (agreement != null) LegalAgreementLine(agreement)
        }
    }
}

internal object OutcomeUi {
    fun titleName(variant: OutcomeVariant): String = when (variant) {
        OutcomeVariant.removed -> "pm_removed_title"
        OutcomeVariant.denied -> "pm_denied_title"
        OutcomeVariant.connectionLost -> "pm_lost_title"
        OutcomeVariant.serverDisconnected -> "pm_disconnected_title"
        OutcomeVariant.rejoinFailed -> "pm_couldnt_rejoin"
    }

    fun hasBody(variant: OutcomeVariant): Boolean = when (variant) {
        OutcomeVariant.removed, OutcomeVariant.denied -> false
        OutcomeVariant.connectionLost, OutcomeVariant.serverDisconnected, OutcomeVariant.rejoinFailed -> true
    }

    fun bodyName(outcome: OutcomeModel): String = when (outcome.variant) {
        OutcomeVariant.removed, OutcomeVariant.denied -> ""
        OutcomeVariant.connectionLost -> "pm_lost_body"
        OutcomeVariant.serverDisconnected -> "pm_disconnected_body"
        OutcomeVariant.rejoinFailed ->
            if (outcome.failure == LobbyIssue.failedServerText && outcome.serverDetail.isNotEmpty()) ""
            else entryFailureBodyName(outcome.failure)
    }

    fun actionName(action: OutcomeAction): String = when (action) {
        OutcomeAction.rejoin -> "pm_rejoin"
        OutcomeAction.tryAgain -> "ds_try_again"
        OutcomeAction.backHome, OutcomeAction.none -> "pm_back_home"
    }

    fun quoted(detail: String): String = "“" + detail + "”"
}
