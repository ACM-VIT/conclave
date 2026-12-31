import { Avatar } from "@conclave/ui-tokens/web";
import type { ReactNode } from "react";
import { waitingForLabel, type WaitingFor } from "../lib/join-card";
import { CARD_FIELD, CARD_LABEL } from "./CardFrame";

const Divider = ({ children }: { children: string }) => (
  <div className="flex items-center gap-3 py-1">
    <div className="h-px flex-1 bg-white/10" />
    <span className="text-[12px] text-[#fafafa]/40">{children}</span>
    <div className="h-px flex-1 bg-white/10" />
  </div>
);

export function AccountRow({
  name,
  detail,
  children,
}: {
  name: string;
  detail: string | null;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-12 items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] pl-4 pr-1.5 short-screen:h-11">
      <div className="min-w-0">
        <p className="truncate text-[13.5px] font-medium leading-5">{name}</p>
        {detail ? (
          <p className="truncate text-[12px] leading-4 text-[#fafafa]/50">{detail}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function WaitingForRow({ waitingFor }: { waitingFor: WaitingFor }) {
  const host = waitingFor.hostPresent ? waitingFor.hostName : null;
  return (
    <div className="flex h-12 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 text-[15px] short-screen:h-11">
      {host ? <Avatar id={host} name={host} size={28} /> : null}
      <span className={`min-w-0 truncate ${host ? "" : "px-1"}`}>{waitingForLabel(waitingFor)}</span>
      {host ? <span className="ml-auto pr-1 text-[13px] text-[#fafafa]/45">Host</span> : null}
    </div>
  );
}

export function GuestRows({
  nameInputId,
  name,
  placeholder = "Enter your name",
  onNameChange,
  isLocked,
  waitingFor,
  signIn,
}: {
  nameInputId?: string;
  name: string;
  placeholder?: string;
  onNameChange?: (name: string) => void;
  isLocked: boolean;
  waitingFor: WaitingFor | null;
  signIn: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={nameInputId} className={CARD_LABEL}>
        Your name
      </label>
      <input
        id={nameInputId}
        type="text"
        value={name}
        onChange={(event) => onNameChange?.(event.target.value)}
        readOnly={isLocked}
        placeholder={placeholder}
        className={`${CARD_FIELD} ${waitingFor ? "!text-[#fafafa]/70" : ""}`}
      />
      <Divider>{waitingFor ? "waiting for" : "or"}</Divider>
      {waitingFor ? <WaitingForRow waitingFor={waitingFor} /> : signIn}
    </div>
  );
}
