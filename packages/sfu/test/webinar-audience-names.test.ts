import { afterEach, expect, it, vi } from "vitest";
import { closeRecordedCalls } from "./support/recordedCall.js";
import { guestNamed, watch, watchAs, webinar } from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

afterEach(closeRecordedCalls);

it("calls a viewer without a name a guest, and never by their internal id", async () => {
  const { sfu, host, slug } = await webinar({ publicAccess: true });
  await host.ask("webinar:updateConfig", { qaEnabled: true });
  const ben = await watch(sfu, slug, "Ben");
  const { seat } = await watchAs(sfu, slug, { ...guestNamed(""), sessionId: "tab-nameless" });

  await seat.ask("webinar:setHandRaised", { raised: true });
  const { id } = await seat.ask("webinar:qa:submit", { question: "When does it start?" });
  await host.ask("webinar:qa:moderate", { id, action: "answering" });

  expect((await host.heard("webinar:handQueueChanged")).queue).toMatchObject([{ displayName: "Guest" }]);
  expect(await ben.seat.heard("webinar:qaChanged")).toMatchObject({ entry: { displayName: "Guest" } });
});
