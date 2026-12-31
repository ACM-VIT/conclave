"use client";

import type {
  SharedBrowserAccess,
  SharedBrowserAction,
  SharedBrowserPage,
} from "@conclave/meeting-core/shared-browser";
import { color } from "@conclave/ui-tokens";
import { Avatar } from "@conclave/ui-tokens/web";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  EllipsisVertical,
  Keyboard,
  Loader2,
  RotateCw,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useRef, useState, type FormEvent, type RefObject } from "react";
import { siteOf } from "../lib/shared-browser/address";
import { normalizeBrowserUrl } from "../lib/utils";
import AnchoredPopover from "./AnchoredPopover";

const ICON_STROKE = 1.75;
const BUTTON_CLASS =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#fafafa]/74 transition-colors duration-150 hover:bg-white/[0.06] hover:text-[#fafafa] disabled:pointer-events-none disabled:text-[#fafafa]/24";
const ROW_CLASS =
  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#fafafa] transition-colors duration-[120ms] hover:bg-white/[0.06]";

export type Sharer = { id: string; name: string; isYou: boolean };

function BarButton({
  icon: Icon,
  label,
  className = "",
  disabled = false,
  isBusy = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  className?: string;
  disabled?: boolean;
  isBusy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`${BUTTON_CLASS} ${className}`}
    >
      <Icon
        aria-hidden="true"
        size={17}
        strokeWidth={ICON_STROKE}
        className={isBusy ? "animate-spin" : undefined}
      />
    </button>
  );
}

function AddressText({ address, title }: { address: string; title: string }) {
  const site = siteOf(address);
  return (
    <>
      <span dir="rtl" className="min-w-0 max-w-full shrink-0 truncate text-[#fafafa]">
        <bdi>{site}</bdi>
      </span>
      {title && title !== site ? (
        <span className="min-w-0 truncate text-[#fafafa]/50 @max-sm:hidden">{title}</span>
      ) : null}
    </>
  );
}

function AddressField({
  address,
  title,
  onOpen,
}: {
  address: string;
  title: string;
  onOpen: (address: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ from: string; to: string } | null>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  if (opening && opening.from !== address) setOpening(null);

  const stopEditing = () => {
    setDraft(null);
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const { url, error: problem } = normalizeBrowserUrl(draft ?? "");
    if (!url) {
      setError(problem ?? "Enter a valid URL.");
      return;
    }
    stopEditing();
    requestAnimationFrame(() => showRef.current?.focus());
    setOpening({ from: address, to: url });
    if (!(await onOpen(url))) setOpening(null);
  };

  if (draft === null) {
    return (
      <button
        ref={showRef}
        type="button"
        onClick={() => setDraft(address)}
        aria-label={`Address: ${address}`}
        title={address}
        className="flex h-full w-full min-w-0 cursor-text items-center gap-2 rounded-lg px-3 text-left @max-sm:px-2"
      >
        <AddressText address={opening?.to ?? address} title={opening ? "" : title} />
      </button>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex h-full w-full items-center">
      <input
        type="text"
        inputMode="url"
        autoFocus
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onFocus={(event) => event.target.select()}
        onBlur={stopEditing}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          stopEditing();
          requestAnimationFrame(() => showRef.current?.focus());
        }}
        aria-label="Address"
        aria-invalid={error !== null}
        className="h-full min-w-0 flex-1 rounded-lg bg-transparent px-3 text-[#fafafa] outline-none @max-sm:px-2"
      />
      {error ? (
        <span role="alert" className="shrink-0 pr-3 text-[12px] text-[#ea4335] @max-sm:sr-only">
          {error}
        </span>
      ) : null}
    </form>
  );
}

function HostMenu({
  access,
  sharer,
  onAccess,
  onClose,
}: {
  access: SharedBrowserAccess;
  sharer: Sharer;
  onAccess: (access: SharedBrowserAccess) => void;
  onClose: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setIsOpen(false), []);
  const choices: { access: SharedBrowserAccess; label: string }[] = [
    { access: "everyone", label: "Everyone" },
    { access: "sharer", label: sharer.isYou ? "Only me" : `Only ${sharer.name}` },
  ];

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-label="Shared browser options"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title="Options"
        className={BUTTON_CLASS}
      >
        <EllipsisVertical aria-hidden="true" size={17} strokeWidth={ICON_STROKE} />
      </button>
      <AnchoredPopover
        anchorRef={anchorRef}
        open={isOpen}
        onClose={close}
        placement="bottom"
        ariaLabel="Shared browser options"
      >
        <div
          className="w-56 rounded-xl border p-1.5"
          style={{ backgroundColor: color.surfaceRaised, borderColor: color.border }}
        >
          <div role="radiogroup" aria-labelledby="shared-browser-access">
            <p
              id="shared-browser-access"
              className="px-2.5 pb-1 pt-1 text-[11.5px] font-medium text-[#fafafa]/56"
            >
              Who can use it
            </p>
            {choices.map((choice) => (
              <button
                key={choice.access}
                type="button"
                role="radio"
                aria-checked={choice.access === access}
                onClick={() => {
                  if (choice.access !== access) onAccess(choice.access);
                  close();
                }}
                className={ROW_CLASS}
              >
                <span className="flex w-4 shrink-0 items-center justify-center">
                  {choice.access === access ? (
                    <Check aria-hidden="true" size={15} strokeWidth={2} className="text-[#F95F4A]" />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1 truncate">{choice.label}</span>
              </button>
            ))}
          </div>
          <div className="my-1.5 h-px bg-white/10" />
          <button
            type="button"
            onClick={() => {
              close();
              onClose();
            }}
            className={ROW_CLASS}
          >
            <X aria-hidden="true" size={15} strokeWidth={ICON_STROKE} className="w-4 shrink-0" />
            Close
          </button>
        </div>
      </AnchoredPopover>
    </>
  );
}

export default function SharedBrowserBar({
  address,
  page,
  sharer,
  canUse,
  keyboardRef,
  onOpen,
  onControl,
  onAccess,
  onClose,
}: {
  address: string;
  page: SharedBrowserPage;
  sharer: Sharer;
  canUse: boolean;
  keyboardRef: RefObject<HTMLTextAreaElement | null>;
  onOpen: (address: string) => Promise<boolean>;
  onControl: (action: SharedBrowserAction) => void;
  onAccess?: (access: SharedBrowserAccess) => void;
  onClose?: () => void;
}) {
  const isLoading = page.loading && page.status !== "failed";
  const sharing = `${sharer.name} is sharing`;
  return (
    <div className="@container relative z-10 shrink-0 border-b border-[#fafafa]/8 bg-[#18181b]">
      <div className="flex h-11 items-center gap-0.5 px-1.5">
        {canUse ? (
          <>
            <BarButton icon={ArrowLeft} label="Back" disabled={!page.canGoBack} onClick={() => onControl("back")} />
            <BarButton
              icon={ArrowRight}
              label="Forward"
              className="@max-sm:hidden"
              disabled={!page.canGoForward}
              onClick={() => onControl("forward")}
            />
            <BarButton
              icon={isLoading ? Loader2 : RotateCw}
              label="Reload"
              isBusy={isLoading}
              onClick={() => onControl("reload")}
            />
          </>
        ) : null}
        <div className="mx-1 h-8 min-w-0 flex-1 rounded-lg border border-[#fafafa]/14 bg-[#0a0a0b] text-[13px] leading-[30px] has-aria-invalid:border-[#ea4335]">
          {canUse ? (
            <AddressField address={address} title={page.title} onOpen={onOpen} />
          ) : (
            <div className="flex h-full min-w-0 items-center gap-2 px-3 @max-sm:px-2" title={address}>
              <AddressText address={address} title={page.title} />
            </div>
          )}
        </div>
        {canUse ? (
          <BarButton
            icon={Keyboard}
            label="Type on the page"
            className="pointer-fine:hidden"
            onClick={() => keyboardRef.current?.focus({ preventScroll: true })}
          />
        ) : null}
        {sharer.isYou ? null : (
          <>
            <span className="hidden max-w-[14rem] truncate px-2 text-[13px] text-[#fafafa]/56 @xl:block">{sharing}</span>
            <span className="flex shrink-0 px-1 @xl:hidden" role="img" aria-label={sharing} title={sharing}>
              <Avatar id={sharer.id} name={sharer.name} size={24} className="text-[10px]" />
            </span>
          </>
        )}
        {onAccess && onClose ? (
          <HostMenu access={page.access} sharer={sharer} onAccess={onAccess} onClose={onClose} />
        ) : null}
      </div>
    </div>
  );
}
