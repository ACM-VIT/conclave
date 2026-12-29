"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  REPORT_CONTACT_EMAIL,
  REPORT_DETAILS_MAX_LENGTH,
  REPORT_REASONS,
  REPORT_REASON_LABELS,
  type ReportAck,
  type ReportReason,
  type ReportRequest,
} from "@conclave/meeting-core/report";
import {
  reportDisclosure,
  reportRequest,
  reportTitle,
  type ReportSubject,
} from "../lib/report";
import MeetingDialog, {
  dialogPrimaryButtonClass,
  dialogSecondaryButtonClass,
} from "./MeetingDialog";

type Step = "form" | "sending" | "sent";
type Failure = Extract<ReportAck, { error: string }>;

const waitText = (retryAfterMs: number): string => {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60_000));
  return minutes === 1 ? "a minute" : `${minutes} minutes`;
};

interface ReportDialogProps {
  subject: ReportSubject;
  onSubmit: (request: ReportRequest) => Promise<ReportAck>;
  onHideMessages?: () => void;
  onClose: () => void;
}

export default function ReportDialog({
  subject,
  onSubmit,
  onHideMessages,
  onClose,
}: ReportDialogProps) {
  const [step, setStep] = useState<Step>("form");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const formId = useId();
  const detailsId = useId();
  const doneRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(true);

  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (step === "sent") doneRef.current?.focus();
  }, [step]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason || step === "sending") return;
    setStep("sending");
    setFailure(null);
    const answer = await onSubmit(reportRequest(subject, reason, details));
    if (!openRef.current) return;
    if ("ok" in answer) {
      setStep("sent");
      return;
    }
    setFailure(answer);
    setStep("form");
  };

  if (step === "sent") {
    return (
      <MeetingDialog
        title={reportTitle(subject)}
        description={<p role="status">Report sent.</p>}
        onClose={onClose}
        footer={
          <>
            {onHideMessages ? (
              <button
                type="button"
                className={`col-span-2 ${dialogSecondaryButtonClass}`}
                onClick={() => {
                  onHideMessages();
                  onClose();
                }}
              >
                <span className="min-w-0 truncate">
                  Hide Messages from {subject.name}
                </span>
              </button>
            ) : null}
            <button
              ref={doneRef}
              type="button"
              className={`col-span-2 ${dialogPrimaryButtonClass}`}
              onClick={onClose}
            >
              Done
            </button>
          </>
        }
      />
    );
  }

  const isSending = step === "sending";
  return (
    <MeetingDialog
      title={reportTitle(subject)}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={dialogSecondaryButtonClass}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={!reason || isSending}
            className={dialogPrimaryButtonClass}
          >
            {isSending ? (
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            ) : null}
            Send Report
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={(event) => void send(event)}>
        <fieldset disabled={isSending} className="m-0 border-0 p-0">
          <legend className="sr-only">Reason</legend>
          {REPORT_REASONS.map((option) => (
            <label
              key={option}
              className="-mx-2 flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-[14px] text-[#fafafa] hover:bg-white/[0.04]"
            >
              <input
                type="radio"
                name="report-reason"
                value={option}
                checked={reason === option}
                onChange={() => setReason(option)}
                className="h-4 w-4 shrink-0 accent-[#F95F4A]"
              />
              {REPORT_REASON_LABELS[option]}
            </label>
          ))}
        </fieldset>
        <label
          htmlFor={detailsId}
          className="mt-3 block text-[13px] font-medium text-[#fafafa]"
        >
          Add details{" "}
          <span className="font-normal text-[#a1a1aa]">(optional)</span>
        </label>
        <textarea
          id={detailsId}
          value={details}
          onChange={(event) => setDetails(event.target.value)}
          disabled={isSending}
          maxLength={REPORT_DETAILS_MAX_LENGTH}
          rows={3}
          aria-describedby={`${detailsId}-note`}
          className="mt-1.5 block w-full resize-none rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-[16px] leading-relaxed text-[#fafafa] outline-none focus:border-white/35 sm:text-[14px]"
        />
        <div className="mt-2 grid text-[12.5px] leading-relaxed text-[#a1a1aa] *:[grid-area:1/1]">
          <p
            id={`${detailsId}-note`}
            className={`[overflow-wrap:anywhere] ${failure ? "invisible" : ""}`}
          >
            {reportDisclosure(subject)}
          </p>
          <div role="alert" className="text-[#fca5a5]">
            {failure ? (
              <p>
                {failure.retryAfterMs === undefined
                  ? "Couldn't send the report. Email "
                  : `Too many reports right now. Try again in ${waitText(failure.retryAfterMs)}, or email `}
                <a
                  href={`mailto:${REPORT_CONTACT_EMAIL}`}
                  className="font-medium text-[#fafafa] underline underline-offset-2"
                >
                  {REPORT_CONTACT_EMAIL}
                </a>
                {failure.retryAfterMs === undefined ? " instead." : "."}
              </p>
            ) : null}
          </div>
        </div>
      </form>
    </MeetingDialog>
  );
}
