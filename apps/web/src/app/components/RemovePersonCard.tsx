"use client";

import { useId, useState } from "react";
import { Avatar } from "@conclave/ui-tokens/web";
import type { PersonInCall } from "../lib/remove-person";
import { formatDisplayName } from "../lib/utils";

interface RemovePersonCardProps {
  people: PersonInCall[];
  isRemoving: boolean;
  onRemove: (userId: string) => void;
  onCancel: () => void;
}

function PersonLabel({ person }: { person: PersonInCall }) {
  return (
    <>
      <Avatar
        name={formatDisplayName(person.name)}
        id={person.userId}
        size={32}
      />
      <span
        className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#fafafa]"
        title={person.name}
      >
        {person.name}
      </span>
      {person.isHost ? (
        <span className="shrink-0 rounded-md bg-[#F95F4A]/12 px-1.5 py-0.5 text-[11px] font-medium text-[#F95F4A]">
          Host
        </span>
      ) : null}
    </>
  );
}

export default function RemovePersonCard({
  people,
  isRemoving,
  onRemove,
  onCancel,
}: RemovePersonCardProps) {
  const group = useId();
  const [pickedId, setPickedId] = useState(
    people.length === 1 ? people[0].userId : null,
  );

  return (
    <div className="w-64 max-w-full overflow-hidden rounded-xl border border-white/10 bg-black/25">
      {people.length === 1 ? (
        <div className="flex items-center gap-2.5 px-3.5 py-3">
          <PersonLabel person={people[0]} />
        </div>
      ) : (
        <fieldset
          disabled={isRemoving}
          className="max-h-56 min-w-0 overflow-y-auto py-1.5"
        >
          <legend className="float-left w-full px-3.5 pb-1 pt-1.5 text-[12px] font-semibold text-[#fafafa]">
            Which one?
          </legend>
          {people.map((person) => (
            <label
              key={person.userId}
              className="clear-both flex cursor-pointer items-center gap-2.5 px-3.5 py-1.5 transition-colors hover:bg-white/[0.04] has-[:checked]:bg-white/[0.06]"
            >
              <PersonLabel person={person} />
              <input
                type="radio"
                name={group}
                checked={pickedId === person.userId}
                onChange={() => setPickedId(person.userId)}
                className="size-3.5 shrink-0 accent-[#F95F4A]"
              />
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] px-3.5 py-2.5">
        <button
          type="button"
          disabled={isRemoving}
          onClick={onCancel}
          className="inline-flex h-8 items-center rounded-full px-3.5 text-[12px] font-medium text-[#a1a1aa] transition-colors duration-[120ms] hover:bg-white/[0.06] hover:text-[#fafafa] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={isRemoving || !pickedId}
          onClick={() => {
            if (pickedId) onRemove(pickedId);
          }}
          className="inline-flex h-8 items-center rounded-full bg-[#F95F4A] px-4 text-[12px] font-semibold text-white transition-[filter] duration-[120ms] hover:brightness-105 disabled:cursor-not-allowed disabled:bg-[#232327] disabled:text-[#fafafa]/40"
        >
          {isRemoving ? "Removing…" : "Remove"}
        </button>
      </div>
    </div>
  );
}
