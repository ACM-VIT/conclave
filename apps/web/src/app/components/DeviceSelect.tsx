"use client";

import { ChevronDown, type LucideIcon } from "lucide-react";
import { useId, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from "react";
import type { InputDeviceList } from "../hooks/useInputDevices";

const OPENING_KEYS = new Set([" ", "Enter", "ArrowDown", "ArrowUp", "F4"]);

interface DeviceSelectProps {
  icon: LucideIcon;
  label: string;
  emptyLabel: string;
  isOn: boolean;
  devices: InputDeviceList;
  deviceId: string | undefined;
  onSelect: (deviceId: string) => void;
  onReveal: () => Promise<void>;
}

export default function DeviceSelect({
  icon: Icon,
  label,
  emptyLabel,
  isOn,
  devices,
  deviceId,
  onSelect,
  onReveal,
}: DeviceSelectProps) {
  const stateId = useId();
  const isHidden = devices === null;
  const isEmpty = devices?.length === 0;
  const selected = devices?.find((device) => device.deviceId === deviceId) ?? devices?.[0];
  const shownName = selected?.label ?? (isEmpty ? emptyLabel : label);

  const reveal = async (event: SyntheticEvent<HTMLSelectElement>) => {
    event.preventDefault();
    const select = event.currentTarget;
    const focusedBefore = document.activeElement;
    await onReveal();
    requestAnimationFrame(() => {
      if (!select.value || document.activeElement !== focusedBefore) return;
      select.focus();
      try {
        select.showPicker();
      } catch {}
    });
  };
  const revealOnPress = (event: MouseEvent<HTMLSelectElement>) => {
    if (event.button === 0) void reveal(event);
  };
  const revealOnSimulatedClick = (event: MouseEvent<HTMLSelectElement>) => {
    if (event.detail === 0) void reveal(event);
  };
  const revealOnKey = (event: KeyboardEvent<HTMLSelectElement>) => {
    if (OPENING_KEYS.has(event.key)) void reveal(event);
  };

  return (
    <div className="group relative min-w-0">
      <Icon
        size={15}
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#fafafa]/45"
      />
      <select
        aria-label={label}
        aria-describedby={stateId}
        disabled={isEmpty}
        value={selected?.deviceId ?? ""}
        onChange={(event) => onSelect(event.target.value)}
        onMouseDown={isHidden ? revealOnPress : undefined}
        onClick={isHidden ? revealOnSimulatedClick : undefined}
        onKeyDown={isHidden ? revealOnKey : undefined}
        className="h-10 w-full cursor-pointer appearance-none rounded-xl border border-white/10 bg-white/[0.03] pl-9 pr-8 text-[13px] text-transparent transition-colors duration-150 hover:bg-white/[0.05] focus:border-[#F95F4A]/60 focus:outline-none disabled:cursor-default disabled:hover:bg-white/[0.03]"
      >
        {selected ? (
          devices?.map((device) => (
            <option
              key={device.deviceId}
              value={device.deviceId}
              className="bg-[#18181b] text-[#fafafa]"
            >
              {device.label}
            </option>
          ))
        ) : (
          <option value="" className="bg-[#18181b] text-[#fafafa]">
            {shownName}
          </option>
        )}
      </select>
      <span
        aria-hidden="true"
        className={`@container pointer-events-none absolute inset-y-0 left-9 right-8 flex items-center overflow-hidden text-[13px] ${isEmpty ? "text-[#fafafa]/40" : "text-[#fafafa]"}`}
      >
        <span
          className="max-w-full truncate peeked:max-w-none peeked:shrink-0 peeked:translate-x-[min(0px,calc(100cqw-100%))] peeked:transition-transform peeked:delay-300 peeked:duration-[1800ms] peeked:ease-in-out"
        >
          {shownName}
        </span>
      </span>
      <span id={stateId} hidden>
        {isOn ? "On" : "Off"}
      </span>
      <ChevronDown
        size={15}
        className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 ${isEmpty ? "text-[#fafafa]/20" : "text-[#fafafa]/45"}`}
      />
    </div>
  );
}
