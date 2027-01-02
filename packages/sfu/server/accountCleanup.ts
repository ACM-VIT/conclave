import { Logger } from "../utilities/loggers.js";
import { CALENDAR_TASK_RETRY_DELAYS_MS } from "./controlPlane/calendarTaskCommands.js";
import { done, fail, type DeletionTask } from "./controlPlane/model.js";
import type { Tx } from "./controlPlane/tx.js";
import { endGoogleAccess } from "./googleCalendar.js";
import { sendBookingCancellation } from "./schedulingEmails.js";
import type { SfuState } from "./state.js";

const LEASE_MS = 120_000;

const perform = async (
  state: SfuState,
  task: DeletionTask,
  onProgress: (action: DeletionTask["action"]) => Promise<void>,
) => {
  const { action } = task;
  switch (action.kind) {
    case "ownership":
      return state.roomRecovery.forgetOwner(action.email, action.tenants);
    case "cancellation":
      return sendBookingCancellation(action);
    case "calendars":
      return endGoogleAccess(state, action.calendars, {
        lastAttempt: retryDelay(task) === null,
        onProgress: (calendars) => onProgress({ ...action, calendars }),
      });
  }
};

const LAST_RETRY_DELAY_MS = 21_600_000;

const retryDelay = ({ action, attempts }: DeletionTask): number | null =>
  CALENDAR_TASK_RETRY_DELAYS_MS[attempts] ?? (action.kind === "ownership" ? LAST_RETRY_DELAY_MS : null);

const isTakenBack = (tx: Tx, { action }: DeletionTask): boolean => {
  const meeting = action.kind === "cancellation" ? tx.get("meeting", action.meetingId)?.value : undefined;
  return meeting !== undefined && meeting.status !== "cancelled";
};

const runTask = async (state: SfuState, id: string, retry: boolean): Promise<boolean> => {
  const store = state.controlPlane;
  const result = await store.commit<DeletionTask | null>((tx) => {
    const current = tx.get("deletionTask", id)?.value;
    if (!current) return done(null);
    if (current.nextAttemptAt > tx.now && (current.lease || !retry)) return fail("conflict");
    if (isTakenBack(tx, current)) {
      tx.remove("deletionTask", id);
      return done(null);
    }
    const task = { ...current, lease: tx.entropy.uuid(), nextAttemptAt: tx.now + LEASE_MS };
    tx.put("deletionTask", task);
    return done(task);
  });
  if (!result.ok) return false;
  const task = result.value;
  if (!task) return true;
  const keepLease = async (action: DeletionTask["action"]) => {
    const renewed = await store.commit((tx) => {
      const current = tx.get("deletionTask", id)?.value;
      if (!current || current.lease !== task.lease) return fail("conflict");
      tx.put("deletionTask", { ...current, action, nextAttemptAt: tx.now + LEASE_MS });
      return done(null);
    });
    if (!renewed.ok) throw new Error("Another worker took over this account cleanup");
  };
  const failure: unknown = await perform(state, task, keepLease).then(() => null, (error: unknown) => error);
  const delay = failure === null ? null : retryDelay(task);
  const settled = await store.commit((tx) => {
    const current = tx.get("deletionTask", id)?.value;
    if (!current || current.lease !== task.lease) return fail("conflict");
    if (delay === null) tx.remove("deletionTask", id);
    else tx.put("deletionTask", { ...current, lease: null, attempts: current.attempts + 1, nextAttemptAt: tx.now + delay });
    return done(null);
  });
  if (failure !== null) {
    Logger.warn(`Account cleanup (${task.action.kind}) failed${delay === null ? " for the last time" : ""}`, failure);
  }
  return failure === null && settled.ok;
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
