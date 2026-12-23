"use client";

import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  MessageCircleQuestion,
  MessageSquare,
  MessageSquareLock,
  Mic,
  Presentation,
  ShieldBan,
  Smile,
  Sparkles,
  Users,
  Video,
  Volume2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { color } from "@conclave/ui-tokens";
import { useClipboardCopy } from "../hooks/useClipboardCopy";
import type {
  MeetingConfigSnapshot,
  MeetingUpdateRequest,
  WebinarConfigSnapshot,
  WebinarLinkResponse,
  WebinarUpdateRequest,
} from "../lib/types";
import PanelNoticeSlot from "./PanelNoticeSlot";

const DEFAULT_WEBINAR_CAP = 500;
const MIN_WEBINAR_CAP = 1;
const MAX_WEBINAR_CAP = 5000;
const MAX_INVITE_CODE_LENGTH = 256;
const WEBINAR_LINK_CODE_PATTERN = /^[a-z0-9-]{3,32}$/;
const normalizeWebinarLinkCodeInput = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9-]+/g, "").slice(0, 32);

const parseAttendeeCap = (value: string): number | null => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(MIN_WEBINAR_CAP, Math.min(MAX_WEBINAR_CAP, parsed));
};

const ICON_SIZE = 18;
const ICON_STROKE = 1.75;
const ICON_COLOR = "rgba(250,250,250,0.55)";

const rowClass = "flex min-h-[44px] w-full items-center gap-3 px-4 py-2 text-left";
const pressableRowClass = `${rowClass} transition-colors duration-[120ms] hover:bg-[rgba(250,250,250,0.04)] active:bg-[rgba(250,250,250,0.07)] disabled:cursor-not-allowed disabled:opacity-40`;
const fieldClass =
  "rounded-[10px] border border-white/[0.14] bg-[#131316] text-[#fafafa] outline-none transition-colors duration-[120ms] placeholder:text-[rgba(250,250,250,0.5)] focus:border-[rgba(250,250,250,0.4)]";
const inputClass = `${fieldClass} w-full px-3 py-2.5 text-[14px]`;
const headerButtonClass =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#a1a1aa] transition-colors duration-[120ms] hover:bg-white/[0.06] hover:text-[#fafafa]";

interface MeetSettingsPanelProps {
  onOpenAiSettings?: () => void;
  isRoomLocked: boolean;
  onToggleLock?: () => void;
  isNoGuests: boolean;
  onToggleNoGuests?: () => void;
  isChatLocked: boolean;
  onToggleChatLock?: () => void;
  isTtsDisabled: boolean;
  onToggleTtsDisabled?: () => void;
  isDmEnabled: boolean;
  onToggleDmEnabled?: () => void;
  areImageAttachmentsEnabled: boolean;
  onToggleImageAttachments?: () => void;
  isReactionsDisabled: boolean;
  onToggleReactionsDisabled?: () => void;
  isParticipantUnmuteAllowed: boolean;
  onToggleParticipantUnmuteAllowed?: () => void;
  isParticipantVideoAllowed: boolean;
  onToggleParticipantVideoAllowed?: () => void;
  meetingRequiresInviteCode: boolean;
  onGetMeetingConfig?: () => Promise<MeetingConfigSnapshot | null>;
  onUpdateMeetingConfig?: (
    update: MeetingUpdateRequest,
  ) => Promise<MeetingConfigSnapshot | null>;
  webinarConfig?: WebinarConfigSnapshot | null;
  webinarLink?: string | null;
  onSetWebinarLink?: (link: string | null) => void;
  onGetWebinarConfig?: () => Promise<WebinarConfigSnapshot | null>;
  onUpdateWebinarConfig?: (
    update: WebinarUpdateRequest,
  ) => Promise<WebinarConfigSnapshot | null>;
  onGenerateWebinarLink?: () => Promise<WebinarLinkResponse | null>;
  onRotateWebinarLink?: () => Promise<WebinarLinkResponse | null>;
  onClose: () => void;
}

type HostPage = "controls" | "invite-code" | "webinar";

const PAGE_TITLES: Record<HostPage, string> = {
  controls: "Host controls",
  "invite-code": "Invite code",
  webinar: "Webinar",
};

function useSaving() {
  const [isSaving, setIsSaving] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const save = useCallback(async (task: () => Promise<unknown>): Promise<boolean> => {
    setIsSaving(true);
    setHasFailed(false);
    try {
      const isSaved = Boolean(await task());
      setHasFailed(!isSaved);
      return isSaved;
    } catch (error) {
      console.error("Host control change failed:", error);
      setHasFailed(true);
      return false;
    } finally {
      setIsSaving(false);
    }
  }, []);
  const clearFailure = useCallback(() => setHasFailed(false), []);
  return { isSaving, hasFailed, clearFailure, save };
}

function Group({
  label,
  value,
  children,
}: {
  label?: string;
  value?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={label ? "group" : undefined}
      aria-label={label}
      className="border-t py-1.5 first:border-t-0"
      style={{ borderColor: color.border }}
    >
      {label ? (
        <div className="flex min-h-[28px] items-center justify-between gap-3 px-4 pt-0.5">
          <h3
            className="text-[11px] font-medium uppercase"
            style={{ letterSpacing: "0.06em", color: color.textFaint }}
          >
            {label}
          </h3>
          {value ? (
            <span className="text-[12px]" style={{ color: color.textFaint }}>
              {value}
            </span>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <Icon
      aria-hidden
      size={ICON_SIZE}
      strokeWidth={ICON_STROKE}
      className="shrink-0"
      style={{ color: ICON_COLOR }}
    />
  );
}

function SwitchRow({
  icon,
  label,
  isOn,
  onToggle,
}: {
  icon: LucideIcon;
  label: string;
  isOn: boolean;
  onToggle?: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      onClick={onToggle}
      disabled={!onToggle}
      className={pressableRowClass}
    >
      <RowIcon icon={icon} />
      <span className="min-w-0 flex-1 truncate text-[14px] text-[#fafafa]">{label}</span>
      <span
        aria-hidden
        className="relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors duration-[120ms]"
        style={{ backgroundColor: isOn ? color.accent : "rgba(250,250,250,0.14)" }}
      >
        <span
          className="absolute h-[16px] w-[16px] rounded-full bg-white transition-transform duration-[120ms]"
          style={{ transform: isOn ? "translateX(19px)" : "translateX(3px)" }}
        />
      </span>
    </button>
  );
}

function LinkRow({
  icon,
  label,
  value,
  autoFocus,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  value?: string;
  autoFocus?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" autoFocus={autoFocus} onClick={onClick} className={pressableRowClass}>
      <RowIcon icon={icon} />
      <span className="min-w-0 flex-1 truncate text-[14px] text-[#fafafa]">{label}</span>
      {value ? (
        <span className="shrink-0 text-[13px]" style={{ color: color.textFaint }}>
          {value}
        </span>
      ) : null}
      <ChevronRight
        aria-hidden
        size={16}
        strokeWidth={ICON_STROKE}
        className="shrink-0"
        style={{ color: ICON_COLOR }}
      />
    </button>
  );
}

function ActionButton({
  children,
  type = "button",
  isPrimary = false,
  isWorking = false,
  disabled = false,
  onClick,
}: {
  children: ReactNode;
  type?: "button" | "submit";
  isPrimary?: boolean;
  isWorking?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || isWorking}
      className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-[background-color,border-color] duration-[120ms] disabled:cursor-not-allowed disabled:opacity-40 ${
        isPrimary
          ? "bg-[#F95F4A] text-white hover:bg-[#e8553f] active:bg-[#d34933]"
          : "border border-[rgba(250,250,250,0.14)] text-white/85 hover:border-[rgba(250,250,250,0.25)] hover:bg-[rgba(250,250,250,0.05)]"
      }`}
    >
      {isWorking ? <Loader2 aria-hidden size={14} className="animate-spin" /> : null}
      {children}
    </button>
  );
}

function ConfirmedAction({
  label,
  confirmLabel,
  isConfirming,
  isWorking,
  onConfirmingChange,
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  isConfirming: boolean;
  isWorking: boolean;
  onConfirmingChange: (isConfirming: boolean) => void;
  onConfirm: () => void;
}) {
  const textButtonClass =
    "rounded-md px-1.5 py-1 text-[13px] transition-colors duration-[120ms] hover:bg-[rgba(250,250,250,0.05)] aria-disabled:cursor-not-allowed aria-disabled:opacity-40";
  return (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        aria-disabled={isWorking}
        onClick={() => {
          if (isWorking) return;
          onConfirmingChange(!isConfirming);
          if (isConfirming) onConfirm();
        }}
        className={textButtonClass}
        style={{ color: isConfirming ? color.danger : color.textMuted }}
      >
        {isConfirming ? confirmLabel : label}
      </button>
      {isConfirming ? (
        <button
          type="button"
          onClick={() => onConfirmingChange(false)}
          className={textButtonClass}
          style={{ color: color.textMuted }}
        >
          Cancel
        </button>
      ) : null}
    </span>
  );
}

function CodeForm({
  label,
  isSet,
  note,
  onSave,
}: {
  label: string;
  isSet: boolean;
  note?: string;
  onSave: (code: string | null) => Promise<unknown>;
}) {
  const [code, setCode] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);
  const { isSaving, hasFailed, clearFailure, save } = useSaving();
  const messageId = useId();
  const message = hasFailed ? "That didn't save. Try again." : note;

  return (
    <form
      className="px-4 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save(() => onSave(code.trim())).then((isSaved) => {
          if (isSaved) setCode("");
        });
      }}
    >
      <input
        type="text"
        aria-label={label}
        aria-describedby={message ? messageId : undefined}
        value={code}
        placeholder={isSet ? "Type a new code" : "Type a code"}
        maxLength={MAX_INVITE_CODE_LENGTH}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(event) => {
          setCode(event.target.value);
          clearFailure();
        }}
        className={inputClass}
      />
      {message ? (
        <p
          id={messageId}
          role={hasFailed ? "alert" : undefined}
          className="mt-2 text-[12px]"
          style={{ color: hasFailed ? color.danger : color.textFaint }}
        >
          {message}
        </p>
      ) : null}
      <div className="mt-2 flex items-center justify-between gap-2">
        <ActionButton type="submit" isPrimary disabled={!code.trim()} isWorking={isSaving}>
          {isSet ? "Change code" : "Turn on"}
        </ActionButton>
        {isSet ? (
          <ConfirmedAction
            label="Turn off"
            confirmLabel="Yes, turn off"
            isConfirming={isConfirming}
            isWorking={isSaving}
            onConfirmingChange={setIsConfirming}
            onConfirm={() => void save(() => onSave(null))}
          />
        ) : null}
      </div>
    </form>
  );
}

function AttendeeCap({
  config,
  onSave,
}: {
  config: WebinarConfigSnapshot;
  onSave: (maxAttendees: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cap = String(config.maxAttendees ?? DEFAULT_WEBINAR_CAP);
  const parsed = draft === null ? null : parseAttendeeCap(draft);

  return (
    <form
      noValidate
      className={rowClass}
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed === null) return;
        void onSave(parsed).then((isSaved) => {
          if (isSaved) setDraft(null);
        });
      }}
    >
      <RowIcon icon={Users} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] text-[#fafafa]">Max attendees</span>
        <span className="block truncate text-[12px]" style={{ color: color.textFaint }}>
          {config.attendeeCount ?? 0} here now
        </span>
      </span>
      {draft !== null && draft !== cap ? (
        <ActionButton type="submit" isPrimary disabled={parsed === null}>
          Save
        </ActionButton>
      ) : null}
      <input
        type="number"
        aria-label="Max attendees"
        min={MIN_WEBINAR_CAP}
        max={MAX_WEBINAR_CAP}
        value={draft ?? cap}
        onChange={(event) => setDraft(event.target.value)}
        className={`${fieldClass} h-8 w-[72px] px-2 text-right text-[13px] tabular-nums`}
      />
    </form>
  );
}

function WebinarLink({
  config,
  webinarLink,
  onSetWebinarLink,
  onGetWebinarConfig,
  onUpdateWebinarConfig,
  onGenerateWebinarLink,
  onRotateWebinarLink,
}: Pick<
  MeetSettingsPanelProps,
  | "webinarLink"
  | "onSetWebinarLink"
  | "onGetWebinarConfig"
  | "onUpdateWebinarConfig"
  | "onGenerateWebinarLink"
  | "onRotateWebinarLink"
> & { config: WebinarConfigSnapshot }) {
  const [draftEnding, setDraftEnding] = useState<string | null>(null);
  const [isReplacing, setIsReplacing] = useState(false);
  const { isSaving, hasFailed, clearFailure, save } = useSaving();
  const link =
    config.linkSlug && webinarLink ? webinarLink.replace(/[^/]*$/, config.linkSlug) : "";
  const { status, copy } = useClipboardCopy(link);
  const ending = draftEnding ?? config.linkSlug ?? "";
  const isNewEnding = ending !== config.linkSlug;
  const isEndingValid = WEBINAR_LINK_CODE_PATTERN.test(ending);
  const messageId = useId();
  const message = hasFailed
    ? isNewEnding
      ? "That didn't save. Try another ending."
      : "That didn't save. Try again."
    : isReplacing || isSaving || (isNewEnding && isEndingValid)
      ? "The current link will stop working."
      : isNewEnding
        ? "Use 3 or more letters, numbers or hyphens."
        : null;

  const takeLink = async (request?: () => Promise<WebinarLinkResponse | null>) => {
    const response = await request?.();
    if (!response?.link) return false;
    onSetWebinarLink?.(response.link);
    return Boolean(await onGetWebinarConfig?.());
  };

  if (!link) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-2">
        <ActionButton
          isPrimary
          isWorking={isSaving}
          onClick={() => void save(() => takeLink(onGenerateWebinarLink))}
        >
          Get link
        </ActionButton>
        {hasFailed ? (
          <p role="alert" className="text-[12px]" style={{ color: color.danger }}>
            That didn't work. Try again.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="px-4 py-2">
      {message ? (
        <p
          id={messageId}
          role={hasFailed ? "alert" : "status"}
          className="text-[13px]"
          style={{ color: hasFailed ? color.danger : color.textMuted }}
        >
          {message}
        </p>
      ) : (
        <p className="truncate text-[13px]" style={{ color: color.textMuted }}>
          {link}
        </p>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        <ActionButton isPrimary disabled={isSaving} onClick={() => void copy()}>
          {status === "copied" ? (
            <Check aria-hidden size={15} strokeWidth={2} />
          ) : (
            <Copy aria-hidden size={15} strokeWidth={ICON_STROKE} />
          )}
          <span aria-live="polite">
            {status === "copied" ? "Copied" : status === "failed" ? "Couldn't copy" : "Copy link"}
          </span>
        </ActionButton>
        <ConfirmedAction
          label="Replace link"
          confirmLabel="Yes, replace"
          isConfirming={isReplacing}
          isWorking={isSaving}
          onConfirmingChange={setIsReplacing}
          onConfirm={() =>
            void save(() => takeLink(onRotateWebinarLink)).then((isSaved) => {
              if (isSaved) setDraftEnding(null);
            })
          }
        />
      </div>
      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isEndingValid || !isNewEnding) return;
          void save(async () => onUpdateWebinarConfig?.({ linkSlug: ending })).then((isSaved) => {
            if (isSaved) setDraftEnding(null);
          });
        }}
      >
        <input
          type="text"
          aria-label="Link ending"
          aria-invalid={isNewEnding && !isEndingValid}
          aria-describedby={message ? messageId : undefined}
          value={ending}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            setDraftEnding(normalizeWebinarLinkCodeInput(event.target.value));
            clearFailure();
          }}
          className={inputClass}
        />
        <ActionButton type="submit" disabled={!isEndingValid || !isNewEnding} isWorking={isSaving}>
          Save
        </ActionButton>
      </form>
    </div>
  );
}

function WebinarPage({
  config,
  ...host
}: MeetSettingsPanelProps & { config: WebinarConfigSnapshot }) {
  const { hasFailed, save } = useSaving();
  const { onUpdateWebinarConfig } = host;
  const update = (change: WebinarUpdateRequest) =>
    save(async () => onUpdateWebinarConfig?.(change));

  return (
    <>
      <Group>
        <SwitchRow
          icon={Presentation}
          label="Webinar mode"
          isOn={config.enabled}
          onToggle={() => void update({ enabled: !config.enabled })}
        />
        {config.enabled ? (
          <>
            <SwitchRow
              icon={Globe}
              label="Public access"
              isOn={config.publicAccess}
              onToggle={() => void update({ publicAccess: !config.publicAccess })}
            />
            <SwitchRow
              icon={Lock}
              label="Stop new attendees"
              isOn={config.locked}
              onToggle={() => void update({ locked: !config.locked })}
            />
            <SwitchRow
              icon={MessageCircleQuestion}
              label="Attendee Q&A"
              isOn={config.qaEnabled !== false}
              onToggle={() => void update({ qaEnabled: config.qaEnabled === false })}
            />
            <AttendeeCap config={config} onSave={(maxAttendees) => update({ maxAttendees })} />
          </>
        ) : null}
        {hasFailed ? (
          <p role="alert" className="px-4 py-2 text-[12px]" style={{ color: color.danger }}>
            That didn't save. Try again.
          </p>
        ) : null}
      </Group>
      {config.enabled ? (
        <>
          <Group label="Attendee link">
            <WebinarLink config={config} {...host} />
          </Group>
          <Group label="Attendee code" value={config.requiresInviteCode ? "On" : "Off"}>
            <CodeForm
              label="Attendee code"
              isSet={config.requiresInviteCode}
              onSave={async (inviteCode) => onUpdateWebinarConfig?.({ inviteCode })}
            />
          </Group>
        </>
      ) : null}
    </>
  );
}

function ControlsPage({
  returnedFrom,
  onOpen,
  ...host
}: MeetSettingsPanelProps & { returnedFrom?: HostPage; onOpen: (page: HostPage) => void }) {
  return (
    <>
      <Group label="Access">
        <SwitchRow icon={Lock} label="Lock meeting" isOn={host.isRoomLocked} onToggle={host.onToggleLock} />
        <SwitchRow icon={ShieldBan} label="Block guests" isOn={host.isNoGuests} onToggle={host.onToggleNoGuests} />
        <LinkRow
          icon={KeyRound}
          label="Invite code"
          value={host.meetingRequiresInviteCode ? "On" : "Off"}
          autoFocus={returnedFrom === "invite-code"}
          onClick={() => onOpen("invite-code")}
        />
      </Group>
      <Group label="People can">
        <SwitchRow
          icon={Mic}
          label="Unmute"
          isOn={host.isParticipantUnmuteAllowed}
          onToggle={host.onToggleParticipantUnmuteAllowed}
        />
        <SwitchRow
          icon={Video}
          label="Turn on video"
          isOn={host.isParticipantVideoAllowed}
          onToggle={host.onToggleParticipantVideoAllowed}
        />
        <SwitchRow icon={MessageSquareLock} label="Chat" isOn={!host.isChatLocked} onToggle={host.onToggleChatLock} />
        <SwitchRow icon={MessageSquare} label="Message privately" isOn={host.isDmEnabled} onToggle={host.onToggleDmEnabled} />
        <SwitchRow
          icon={ImageIcon}
          label="Send images"
          isOn={host.areImageAttachmentsEnabled}
          onToggle={host.onToggleImageAttachments}
        />
        <SwitchRow
          icon={Volume2}
          label="Have messages read aloud"
          isOn={!host.isTtsDisabled}
          onToggle={host.onToggleTtsDisabled}
        />
        <SwitchRow icon={Smile} label="React" isOn={!host.isReactionsDisabled} onToggle={host.onToggleReactionsDisabled} />
      </Group>
      {host.onOpenAiSettings || host.webinarConfig ? (
        <Group>
          {host.onOpenAiSettings ? (
            <LinkRow icon={Sparkles} label="Room AI" onClick={host.onOpenAiSettings} />
          ) : null}
          {host.webinarConfig ? (
            <LinkRow
              icon={Presentation}
              label="Webinar"
              value={host.webinarConfig.enabled ? "On" : "Off"}
              autoFocus={returnedFrom === "webinar"}
              onClick={() => onOpen("webinar")}
            />
          ) : null}
        </Group>
      ) : null}
    </>
  );
}

export default function MeetSettingsPanel(props: MeetSettingsPanelProps) {
  const { onGetMeetingConfig, onGetWebinarConfig, onUpdateMeetingConfig, webinarConfig, onClose } = props;
  const [view, setView] = useState<{ page: HostPage; returnedFrom?: HostPage }>({ page: "controls" });
  const page = view.page === "webinar" && !webinarConfig ? "controls" : view.page;

  useEffect(() => {
    void onGetMeetingConfig?.();
  }, [onGetMeetingConfig]);

  useEffect(() => {
    void onGetWebinarConfig?.();
  }, [onGetWebinarConfig]);

  return (
    <aside
      aria-label="Host controls"
      className="safe-area-pt safe-area-pb fixed right-0 top-0 bottom-0 z-40 flex w-full flex-col overflow-hidden border-l border-white/10 bg-[#18181b] animate-panel-in sm:w-[360px]"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-3">
        {page === "controls" ? null : (
          <button
            type="button"
            autoFocus
            aria-label="Back to host controls"
            onClick={() => setView({ page: "controls", returnedFrom: page })}
            className={`${headerButtonClass} -ml-2`}
          >
            <ArrowLeft aria-hidden size={18} strokeWidth={ICON_STROKE} />
          </button>
        )}
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[#fafafa]">
          {PAGE_TITLES[page]}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close host controls" className={headerButtonClass}>
          <X aria-hidden size={18} strokeWidth={ICON_STROKE} />
        </button>
      </div>
      <PanelNoticeSlot />
      <div
        key={page}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-4 [scrollbar-color:rgba(250,250,250,0.18)_transparent] [scrollbar-width:thin]"
      >
        {page === "controls" ? (
          <ControlsPage {...props} returnedFrom={view.returnedFrom} onOpen={(next) => setView({ page: next })} />
        ) : page === "invite-code" ? (
          <Group>
            <CodeForm
              label="Invite code"
              isSet={props.meetingRequiresInviteCode}
              note="New people can't join without this code."
              onSave={async (inviteCode) => onUpdateMeetingConfig?.({ inviteCode })}
            />
          </Group>
        ) : webinarConfig ? (
          <WebinarPage {...props} config={webinarConfig} />
        ) : null}
      </div>
    </aside>
  );
}
