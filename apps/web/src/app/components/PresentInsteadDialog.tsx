"use client";

import MeetingDialog, {
  dialogPrimaryButtonClass,
  dialogSecondaryButtonClass,
} from "./MeetingDialog";

interface PresentInsteadDialogProps {
  presenterName: string;
  answer: (presentInstead: boolean) => void;
}

export default function PresentInsteadDialog({ presenterName, answer }: PresentInsteadDialogProps) {
  return (
    <MeetingDialog
      title="Present instead?"
      description={`${presenterName} is presenting.`}
      onClose={() => answer(false)}
      footer={
        <>
          <button type="button" onClick={() => answer(false)} className={dialogSecondaryButtonClass}>
            Cancel
          </button>
          <button type="button" onClick={() => answer(true)} className={dialogPrimaryButtonClass}>
            Present
          </button>
        </>
      }
    />
  );
}
