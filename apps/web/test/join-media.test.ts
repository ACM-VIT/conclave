import type { Transport } from "mediasoup-client/types";
import { describe, expect, it } from "vitest";
import {
  awaitConfirmation,
  produceConfirmed,
  reserveProducerIds,
  takeReservedProducerId,
} from "../src/app/lib/join-media";

const refusingServer = () => {
  const producers: { id: string; closed: boolean }[] = [];
  const transport = {
    async produce({ appData }: { appData?: object }) {
      const reservedId = takeReservedProducerId(transport, "audio", appData);
      const refused = Promise.reject(new Error("The server said no"));
      if (reservedId) awaitConfirmation(transport, reservedId, refused);
      else await refused;
      const producer = { id: reservedId ?? "", closed: false, close: () => (producer.closed = true) };
      producers.push(producer);
      return producer;
    },
  } as unknown as Transport;
  reserveProducerIds(transport, { audio: "reserved", video: "reserved-video" });
  return { transport, producers };
};

describe("a publication the server refuses", () => {
  it("fails for the join, which uses the reserved ID", async () => {
    const { transport, producers } = refusingServer();
    await expect(produceConfirmed(transport, {})).rejects.toThrow("The server said no");
    expect(producers).toMatchObject([{ id: "reserved", closed: true }]);
  });

  it("fails for a publication that does not know about reserved IDs", async () => {
    const { transport, producers } = refusingServer();
    await expect(transport.produce({ appData: { type: "webcam" } })).rejects.toThrow("The server said no");
    expect(producers).toEqual([]);
  });
});
