"use client";

import type { AiConsentController } from "../hooks/useAiConsent";
import { aiConsentCopy } from "../lib/ai-consent";
import MeetingDialog, {
  dialogPrimaryButtonClass,
  dialogSecondaryButtonClass,
} from "./MeetingDialog";

export default function AiConsentDialog({
  request,
  answer,
}: Pick<AiConsentController, "request" | "answer">) {
  if (!request) return null;
  const copy = aiConsentCopy(request.use, request.companies);
  return (
    <MeetingDialog
      refocusOn={request}
      title={copy.title}
      description={copy.text}
      onClose={() => answer(false)}
      footer={
        <>
          <button type="button" onClick={() => answer(false)} className={dialogSecondaryButtonClass}>
            {copy.decline ?? "Cancel"}
          </button>
          <button type="button" onClick={() => answer(true)} className={dialogPrimaryButtonClass}>
            {copy.accept}
          </button>
        </>
      }
    />
  );
}
