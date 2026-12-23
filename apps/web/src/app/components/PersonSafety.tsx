"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { ReportAck, ReportRequest } from "@conclave/meeting-core/report";
import type { HiddenSendersController } from "../hooks/useHiddenSenders";
import { isHiddenSender } from "../lib/hidden-senders";
import { isAssistantSubject, type ReportSubject } from "../lib/report";
import ReportDialog from "./ReportDialog";

interface PersonSafety {
  report: (subject: ReportSubject) => void;
  areMessagesHidden: (userId: string) => boolean;
  hideMessages: (userId: string) => void;
  showMessages: (userId: string) => void;
}

const PersonSafetyContext = createContext<PersonSafety | null>(null);

export const usePersonSafety = (): PersonSafety | null =>
  useContext(PersonSafetyContext);

interface PersonSafetyProviderProps {
  senders: HiddenSendersController;
  submitReport: (request: ReportRequest) => Promise<ReportAck>;
  children: ReactNode;
}

export default function PersonSafetyProvider({
  senders,
  submitReport,
  children,
}: PersonSafetyProviderProps) {
  const { hiddenSenders, hideMessages, showMessages } = senders;
  const [subject, setSubject] = useState<ReportSubject | null>(null);
  const closeReport = useCallback(() => setSubject(null), []);

  const value = useMemo<PersonSafety>(
    () => ({
      report: setSubject,
      areMessagesHidden: (userId) => isHiddenSender(hiddenSenders, userId),
      hideMessages,
      showMessages,
    }),
    [hiddenSenders, hideMessages, showMessages],
  );

  const canHide =
    subject !== null &&
    !isAssistantSubject(subject) &&
    !isHiddenSender(hiddenSenders, subject.userId);

  return (
    <PersonSafetyContext.Provider value={value}>
      {children}
      {subject ? (
        <ReportDialog
          subject={subject}
          onSubmit={submitReport}
          onHideMessages={
            canHide ? () => hideMessages(subject.userId) : undefined
          }
          onClose={closeReport}
        />
      ) : null}
    </PersonSafetyContext.Provider>
  );
}
