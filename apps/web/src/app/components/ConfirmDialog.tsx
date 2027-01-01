"use client";

import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import MeetingDialog, {
  dialogPrimaryButtonClass,
  dialogSecondaryButtonClass,
} from "./MeetingDialog";

type ConfirmDialogProps = {
  title: string;
  description?: ReactNode;
  decline: string;
  accept: string;
  working?: boolean;
  error?: string | null;
  onClose: () => void;
  onAccept: () => void;
};

export default function ConfirmDialog({
  title,
  description,
  decline,
  accept,
  working = false,
  error = null,
  onClose,
  onAccept,
}: ConfirmDialogProps) {
  return (
    <MeetingDialog
      title={title}
      description={error ? <p role="alert" className="text-[#fca5a5]">{error}</p> : description}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={dialogSecondaryButtonClass}>
            {decline}
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={working}
            className={dialogPrimaryButtonClass}
          >
            {working ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
            {accept}
          </button>
        </>
      }
    />
  );
}
