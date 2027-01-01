import { afterEach, describe, expect, it, vi } from "vitest";
import { closeRecordedCalls, type Seat } from "./support/recordedCall.js";
import { watch, WATCHING, webinar } from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

afterEach(closeRecordedCalls);

const NOT_LIVE = { error: "Webinar is not live." };
const turn = (host: Seat, enabled: boolean) => host.ask("webinar:updateConfig", { enabled });

describe("the link of a webinar that is turned off and on again", () => {
  it("lets in the people who already have it, until the host replaces it", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    await turn(host, false);
    expect((await watch(sfu, slug, "Ben")).answer).toEqual(NOT_LIVE);

    await turn(host, true);

    expect(await host.ask("webinar:generateLink")).toMatchObject({ slug });
    expect((await watch(sfu, slug, "Ben")).answer).toMatchObject(WATCHING);
    const replaced = await host.ask("webinar:rotateLink");
    expect((await watch(sfu, slug, "Eve")).answer).toEqual(NOT_LIVE);
    expect((await watch(sfu, replaced.slug, "Eve")).answer).toMatchObject(WATCHING);
  });
});
