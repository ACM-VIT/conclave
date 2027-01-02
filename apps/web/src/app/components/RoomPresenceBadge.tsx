"use client";

import { color } from "@conclave/ui-tokens";

interface RoomPresenceBadgeProps {
  count: number;
  besidesYou?: boolean;
  className?: string;
}

export default function RoomPresenceBadge({
  count,
  besidesYou = false,
  className = "",
}: RoomPresenceBadgeProps) {
  const hasPeople = count > 0;
  const label = besidesYou
    ? count === 0
      ? "No one else here"
      : `${count} ${count === 1 ? "other" : "others"} here`
    : count === 0
      ? "No one here yet"
      : count === 1
        ? "1 person here"
        : `${count} people here`;

  return (
    <span
      role="status"
      aria-live="polite"
      className={
        "flex items-center text-[11.5px] font-medium leading-none " + className
      }
      style={{ color: hasPeople ? color.textMuted : color.textFaint }}
    >
      <span className="truncate">{label}</span>
    </span>
  );
}
