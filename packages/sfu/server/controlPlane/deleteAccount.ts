import { deploymentTenants, isInTenants, resolveDefaultClientId } from "../clientIds.js";
import { CALENDAR_TASK_LEASE_MS } from "./calendarTaskCommands.js";
import { updateMeeting } from "./meetingCommands.js";
import { done, fail, type CalendarEventToDelete, type CalendarToEnd, type DeletionAction } from "./model.js";
import type { Command } from "./tx.js";

const REQUEST_RUNS_IT_FOR_MS = 60_000;

export const deleteAccount = (email: string): Command<string> => (tx) => {
  const clientId = resolveDefaultClientId();
  const tenants = deploymentTenants();
  const local = (stored: string) => isInTenants(tenants, stored);
  const enqueue = (action: DeletionAction, nextAttemptAt = tx.now): string => {
    const id = tx.entropy.uuid();
    tx.put("deletionTask", { id, action, lease: null, attempts: 0, nextAttemptAt });
    return id;
  };
  const pending = tx.all("deletionTask").map(({ value }) => value)
    .find(({ action }) => action.kind === "ownership" && action.email === email &&
      action.tenants.join() === tenants.join());
  const ownershipId = pending?.id ?? enqueue({ kind: "ownership", email, tenants }, tx.now + REQUEST_RUNS_IT_FOR_MS);

  const profiles = tx.all("profile").map(({ value }) => value)
    .filter((profile) => local(profile.clientId) && profile.email.toLowerCase() === email);
  const profileIds = new Set(profiles.map(({ id }) => id));
  const pages = tx.all("eventType").map(({ value }) => value).filter((page) => profileIds.has(page.profileId));
  const pageIds = new Set(pages.map(({ id }) => id));
  for (const { value: meeting } of tx.all("meeting")) {
    if (!local(meeting.clientId)) continue;
    const booking = meeting.source === "booking_link";
    const host = meeting.hostEmail.toLowerCase() === email ||
      (booking && meeting.eventTypeId && pageIds.has(meeting.eventTypeId));
    if (!host && !(booking && meeting.attendeeEmail?.toLowerCase() === email)) continue;
    if (booking && meeting.status === "scheduled" && meeting.scheduledStartAt > tx.now) {
      const cancelled = updateMeeting(meeting.id, { status: "cancelled" }, {
        email: meeting.hostEmail, clientId, isAdmin: false,
      })(tx);
      if (!cancelled.ok) return cancelled;
      const recipient = host ? meeting.attendeeEmail : meeting.hostEmail;
      if (recipient && recipient.toLowerCase() !== email) {
        enqueue({
          kind: "cancellation", meetingId: meeting.id, recipient,
          startAt: meeting.scheduledStartAt, timeZone: host ? meeting.attendeeTimeZone || "UTC" : "UTC",
        });
      }
    }
    tx.remove("meeting", meeting.id);
  }
  for (const { value: webinar } of tx.all("webinar")) {
    if (local(webinar.clientId) && webinar.hostEmail.toLowerCase() === email) tx.remove("webinar", webinar.id);
  }
  const tasks = tx.all("calendarTask").map(({ value }) => value);
  const calendars: CalendarToEnd[] = [];
  for (const profile of profiles) {
    const connection = tx.get("calendar", profile.id)?.value;
    const events: CalendarEventToDelete[] = [];
    for (const task of tasks) {
      if (task.profileId !== profile.id) continue;
      const insert = task.action === "create" && task.state === "open" && task.attempts > 0;
      if (insert && tx.now < Math.min(task.nextAttemptAt, task.updatedAt + CALENDAR_TASK_LEASE_MS)) {
        return fail("conflict", "A booking is syncing. Try again in a minute.");
      }
      if (connection && task.grantId === connection.grantId && (task.action === "delete" || insert)) {
        events.push({ id: task.eventId, awaitingCreate: insert || task.awaitingCreate === true });
      }
      tx.remove("calendarTask", task.id);
    }
    if (connection) {
      calendars.push({ connection, events });
      tx.remove("calendar", profile.id);
    }
    tx.remove("hours", profile.id);
    tx.remove("profile", profile.id);
  }
  if (calendars.length) enqueue({ kind: "calendars", calendars });
  for (const page of pages) tx.remove("eventType", page.id);
  return done(ownershipId);
};
