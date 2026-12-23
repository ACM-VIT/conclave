import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("builds a report without evaluating code, which the site's CSP reports", async () => {
  vi.resetModules();
  const RealFunction = Function;
  const evaluated: string[] = [];
  vi.stubGlobal(
    "Function",
    new Proxy(RealFunction, {
      construct(target, args: string[]) {
        evaluated.push(args.at(-1) ?? "");
        return Reflect.construct(target, args) as object;
      },
    }),
  );
  await import("../src/instrumentation-client");
  const { buildOutboundEvent } = await import("../src/app/lib/telemetry-privacy");
  const reported = {
    token: "phc_test",
    $exception_list: [
      {
        type: "TypeError",
        value: "boom",
        mechanism: { type: "generic", handled: false },
        stacktrace: { type: "raw", frames: [{ platform: "web:javascript", function: "f", filename: "", lineno: 1 }] },
      },
    ],
  };
  const built = buildOutboundEvent(
    { uuid: "0196f0a1-0000-7000-8000-000000000000", event: "$exception", properties: reported },
    {
      token: "phc_test",
      clientVersion: "unknown",
      chunkFiles: null,
      payload: null,
      storedKeys: new Set(),
      siteOrigin: "https://conclave.example",
    },
  );
  expect(built?.properties.$exception_list).toHaveLength(1);
  expect(evaluated).toEqual([]);
});
