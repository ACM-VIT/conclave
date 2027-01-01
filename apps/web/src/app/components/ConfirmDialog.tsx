"use client";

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
  onClose: () => void;
  onAccept: () => void;
};

export default function ConfirmDialog({
  title,
  description,
  decline,
  accept,
  onClose,
  onAccept,
}: ConfirmDialogProps) {
  return (
    <MeetingDialog
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={dialogSecondaryButtonClass}>
            {decline}
          </button>
          <button type="button" onClick={onAccept} className={dialogPrimaryButtonClass}>
            {accept}
          </button>
        </>
      }
    />
  );
}
