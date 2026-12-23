import { useEffect, useRef, useState } from "react";

type SaveState = "saving" | { failure: string };

interface SaveOptions<Answer> {
  onSaved?: (answer: Answer) => void | Promise<boolean>;
  failure?: string;
}

export function useSettingSaves<Setting extends string>() {
  const [states, setStates] = useState<ReadonlyMap<Setting, SaveState>>(new Map());
  const inFlightRef = useRef(new Set<Setting>());
  const isOpenRef = useRef(false);

  useEffect(() => {
    isOpenRef.current = true;
    return () => {
      isOpenRef.current = false;
    };
  }, []);

  const save = async <Answer>(
    setting: Setting,
    request: () => Promise<Answer | null> | undefined,
    { onSaved, failure = "That didn't save. Try again." }: SaveOptions<Answer> = {},
  ): Promise<void> => {
    if (inFlightRef.current.has(setting)) return;
    inFlightRef.current.add(setting);
    setStates((now) => new Map(now).set(setting, "saving"));
    let isSaved = false;
    try {
      const answer = await request();
      if (isOpenRef.current && answer) isSaved = (await onSaved?.(answer)) !== false;
    } catch (error) {
      console.error("Host control change failed:", error);
    }
    inFlightRef.current.delete(setting);
    setStates((now) => {
      const next = new Map(now);
      if (isSaved) next.delete(setting);
      else next.set(setting, { failure });
      return next;
    });
  };

  const forgetFailures = (settings: readonly Setting[] = [...states.keys()]) =>
    setStates((now) => {
      const next = new Map(now);
      for (const setting of settings) if (now.get(setting) !== "saving") next.delete(setting);
      return next;
    });

  const isSaving = (setting: Setting): boolean => states.get(setting) === "saving";

  const failureOf = (...settings: Setting[]): string | null => {
    for (const setting of settings) {
      const state = states.get(setting);
      if (state && state !== "saving") return state.failure;
    }
    return null;
  };

  return { save, isSaving, failureOf, forgetFailures };
}

export type SettingSaves<Setting extends string> = ReturnType<typeof useSettingSaves<Setting>>;
