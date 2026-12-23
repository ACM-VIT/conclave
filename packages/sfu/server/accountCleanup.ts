import { done, fail, type DeletionTask } from "./controlPlane/model.js";
import { revokeGoogleCalendar } from "./googleCalendar.js";
import { sendBookingCancellation } from "./schedulingEmails.js";
import type { SfuState } from "./state.js";

const perform = async (state: SfuState, { action, email }: DeletionTask) => {
  switch (action.kind) {
    case "ownership":
      await state.roomRecovery.forgetOwner(email);
      for (const room of state.rooms.values()) {
        if (room.ownerEmail === email) room.ownerEmail = null;
      }
      return;
    case "cancellation":
      return sendBookingCancellation(action);
    case "calendar":
      return revokeGoogleCalendar(state, action.connection, action.eventIds);
  }
};

const runTask = async (state: SfuState, id: string, retry: boolean): Promise<boolean> => {
  const store = state.controlPlane;
  const result = await store.commit<DeletionTask | null>((tx) => {
    const current = tx.get("deletionTask", id)?.value;
    if (!current) return done(null);
    if (current.nextAttemptAt > tx.now && (current.lease || !retry)) return fail("conflict");
    const task = { ...current, lease: tx.entropy.uuid(), nextAttemptAt: tx.now + 120_000 };
    tx.put("deletionTask", task);
    return done(task);
  });
  if (!result.ok) return false;
  const task = result.value;
  if (!task) return true;
  let complete = false;
  try {
    await perform(state, task);
    complete = true;
  } finally {
    const settled = await store.commit((tx) => {
      if (tx.get("deletionTask", id)?.value.lease !== task.lease) return fail("conflict");
      if (complete) tx.remove("deletionTask", id);
      else tx.put("deletionTask", { ...task, lease: null, nextAttemptAt: tx.now + 60_000 });
      return done(null);
    });
    if (!settled.ok) complete = false;
  }
  return complete;
};

export const drainAccountCleanup = async (state: SfuState, requested?: string[]): Promise<void> => {
  const ids = requested ?? await state.controlPlane.read((view) =>
    view.all("deletionTask").filter(({ value }) => value.nextAttemptAt <= view.now).map(({ value }) => value.id),
  );
  const results = await Promise.allSettled(ids.map((id) => runTask(state, id, Boolean(requested))));
  if (results.some((result) => result.status === "rejected" || !result.value)) {
    throw new Error("Account cleanup is pending");
  }
};
