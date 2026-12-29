import { describe, expect, it } from "vitest";
import {
  createWebcamReceiverCapacityProofCache,
  parseWebcamReceiverCapacityProof,
  reduceWebcamReceiverCapacityProofCache,
  selectActiveWebcamReceiverCapacityProof,
  selectStagedWebcamReceiverCapacitySuccessor,
  selectWebcamReceiverCapacityRevocation,
} from "../src/app/lib/webcam-receiver-capacity-proof";

const qualified = {
  roomId: "room-a",
  producerId: "producer-a",
  revision: 7,
  eligible: true,
  validForMs: 5_000,
  reason: "qualified",
  basis: "simulcast-full-layer",
  maxSpatialLayer: 2,
  maxTemporalLayer: 2,
  currentSpatialLayer: 2,
  currentTemporalLayer: 2,
  score: 10,
};

const received = (payloads: unknown[]) =>
  payloads.reduce<ReturnType<typeof createWebcamReceiverCapacityProofCache>>(
    (cache, payload) => reduceWebcamReceiverCapacityProofCache(cache, payload, "room-a", 1_000),
    createWebcamReceiverCapacityProofCache("room-a"),
  );
const activeAt = (payloads: unknown[], nowMonotonicMs: number, producerId = "producer-a") =>
  selectActiveWebcamReceiverCapacityProof(received(payloads), { roomId: "room-a", producerId }, nowMonotonicMs);
const revoked = { ...qualified, revision: 8, eligible: false, validForMs: 0, reason: "receiver_count" };

describe("webcam receiver-capacity proof", () => {
  it("accepts only producer-bound, room-bound, short-lived proof", () => {
    expect(activeAt([qualified], 5_999)).toEqual({
      roomId: "room-a",
      producerId: "producer-a",
      revision: 7,
      basis: "simulcast-full-layer",
      expiresAtMonotonicMs: 6_000,
    });
    expect(activeAt([qualified], 6_000)).toBeNull();
  });

  it.each([
    [{ ...qualified, roomId: "wrong" }],
    [{ ...qualified, producerId: "wrong" }],
    [{ ...qualified, validForMs: 5_001 }],
    [{ ...qualified, validForMs: 0 }],
    [{ ...qualified, currentSpatialLayer: 1 }],
    [{ ...qualified, revision: 1.5 }],
  ])("rejects malformed or unbound grants", (payload) => {
    expect(activeAt([payload], 1_000)).toBeNull();
  });

  it("ignores stale revisions and applies a newer revoke", () => {
    expect(activeAt([qualified, { ...qualified, revision: 6, basis: "single-layer-transition" }], 2_000)?.revision).toBe(7);
    expect(activeAt([qualified, revoked], 2_000)).toBeNull();
    expect(activeAt([qualified, revoked, qualified], 2_000)).toBeNull();
    expect(activeAt([qualified, revoked, { ...qualified, revision: 9 }], 2_000)?.revision).toBe(9);
    expect(activeAt([qualified, revoked, { ...qualified, producerId: "producer-b", revision: 1 }], 2_000, "producer-b")?.revision).toBe(1);
  });

  it("lets a proof from another room hide nothing of this one", () => {
    expect(activeAt([{ ...qualified, roomId: "room-b", revision: 9 }, qualified], 2_000)?.revision).toBe(7);
  });

  it("rejects oversized identifiers and inconsistent eligibility", () => {
    expect(
      parseWebcamReceiverCapacityProof({
        ...qualified,
        roomId: "x".repeat(257),
      }),
    ).toBeNull();
    expect(
      parseWebcamReceiverCapacityProof({
        ...qualified,
        eligible: false,
      }),
    ).toBeNull();
  });

  it("accepts a server offer and stages its successor before the producer ref changes", () => {
    const offered = {
      ...qualified,
      replacementOffer: {
        nonce: "server-nonce",
        validForMs: 4_000,
        target: "vp8-single-layer",
      },
    };
    let cache = reduceWebcamReceiverCapacityProofCache(
      createWebcamReceiverCapacityProofCache("room-a"),
      offered,
      "room-a",
      1_000,
    );
    const source = selectActiveWebcamReceiverCapacityProof(
      cache,
      { roomId: "room-a", producerId: "producer-a" },
      1_100,
    );
    expect(source?.replacementOffer).toEqual({
      nonce: "server-nonce",
      target: "vp8-single-layer",
      expiresAtMonotonicMs: 5_000,
    });

    cache = reduceWebcamReceiverCapacityProofCache(
      cache,
      {
        roomId: "room-a",
        producerId: "producer-b",
        revision: 1,
        eligible: true,
        validForMs: 5_000,
        reason: "qualified",
        basis: "single-layer-transition",
        replacesProducerId: "producer-a",
        transitionNonce: "server-nonce",
      },
      "room-a",
      1_200,
    );

    expect(
      selectStagedWebcamReceiverCapacitySuccessor(cache, {
        roomId: "room-a",
        replacesProducerId: "producer-a",
        transitionNonce: "server-nonce",
        nowMonotonicMs: 1_300,
      }),
    ).toEqual(
      expect.objectContaining({
        producerId: "producer-b",
        basis: "single-layer-transition",
      }),
    );
  });

  it("does not treat a revoke or a malformed client-shaped offer as authority", () => {
    let cache = reduceWebcamReceiverCapacityProofCache(
      createWebcamReceiverCapacityProofCache("room-a"),
      qualified,
      "room-a",
      1_000,
    );
    cache = reduceWebcamReceiverCapacityProofCache(
      cache,
      {
        ...qualified,
        revision: 8,
        eligible: false,
        validForMs: 0,
        reason: "receiver_count",
      },
      "room-a",
      1_100,
    );
    expect(
      selectActiveWebcamReceiverCapacityProof(
        cache,
        { roomId: "room-a", producerId: "producer-a" },
        1_200,
      ),
    ).toBeNull();
    expect(
      selectWebcamReceiverCapacityRevocation(
        cache,
        "room-a",
        "producer-a",
      )?.reason,
    ).toBe("receiver_count");
    expect(
      parseWebcamReceiverCapacityProof({
        ...qualified,
        replacementOffer: {
          nonce: "client-nonce",
          validForMs: 5_001,
          target: "vp8-single-layer",
        },
      }),
    ).toBeNull();
  });
});
