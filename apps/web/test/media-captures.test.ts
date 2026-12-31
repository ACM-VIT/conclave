import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureDisplayMedia,
  captureGeneration,
  captureUserMedia,
  isCaptureReleased,
  isCardWaitingForCaptures,
  onCapturesReleased,
  onCapturesReturned,
  releaseAllCaptures,
  returnCaptures,
} from "../src/app/lib/media-captures";
import { getUserMediaWithTimeout } from "../src/app/lib/media-capture-timeout";

type FakeTrack = { id: string; readyState: MediaStreamTrackState; onended: null; stop: () => void };

const created: FakeTrack[] = [];
let grants: Array<() => void> = [];
let hold = false;

const grant = (source: string) =>
  new Promise<MediaStream>((resolve) => {
    const give = () => {
      const track: FakeTrack = {
        id: `${source}-${created.length + 1}`,
        readyState: "live",
        onended: null,
        stop() {
          track.readyState = "ended";
        },
      };
      created.push(track);
      resolve({ getTracks: () => [track] } as unknown as MediaStream);
    };
    if (hold) grants.push(give);
    else give();
  });

const live = () => created.filter((track) => track.readyState === "live").map((track) => track.id);

beforeEach(() => {
  created.length = 0;
  grants = [];
  hold = false;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => grant("camera"),
      getDisplayMedia: () => grant("screen"),
    },
  });
  vi.stubGlobal("window", { setTimeout, clearTimeout });
});

afterEach(() => {
  releaseAllCaptures();
  vi.unstubAllGlobals();
});

describe("the capture ledger", () => {
  it("stops every camera, microphone and screen capture it handed out", async () => {
    await captureUserMedia({ video: true });
    await captureDisplayMedia({ video: true });
    await getUserMediaWithTimeout({ audio: true }, { label: "Microphone", timeoutMs: 60000 });
    expect(live()).toHaveLength(3);

    releaseAllCaptures();

    expect(live()).toEqual([]);
  });

  it("stops a capture granted after the release and tells its caller the call ended", async () => {
    hold = true;
    const camera = captureUserMedia({ video: true });
    const screen = captureDisplayMedia({ video: true });
    const meeting = getUserMediaWithTimeout({ audio: true }, { label: "Microphone", timeoutMs: 60000 });

    releaseAllCaptures();
    grants.forEach((give) => give());

    for (const request of [camera, screen, meeting]) {
      await expect(request).rejects.toMatchObject({ name: "AbortError" });
    }
    expect(created).toHaveLength(3);
    expect(live()).toEqual([]);
  });

  it("refuses a capture asked for under an ended generation without calling the browser", async () => {
    const getUserMedia = vi.fn(() => grant("camera"));
    const getDisplayMedia = vi.fn(() => grant("screen"));
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia, getDisplayMedia } });
    const generation = captureGeneration();

    releaseAllCaptures();

    await expect(captureUserMedia({ audio: true }, generation)).rejects.toSatisfy(isCaptureReleased);
    await expect(captureDisplayMedia({ video: true }, generation)).rejects.toSatisfy(isCaptureReleased);
    await expect(
      getUserMediaWithTimeout({ audio: true }, { label: "Microphone", timeoutMs: 60000, generation }),
    ).rejects.toSatisfy(isCaptureReleased);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(getDisplayMedia).not.toHaveBeenCalled();

    await captureUserMedia({ audio: true });
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it("serves captures asked for after a release, and releases them at the next ending", async () => {
    releaseAllCaptures();
    await captureUserMedia({ video: true });
    expect(live()).toHaveLength(1);

    releaseAllCaptures();

    expect(live()).toEqual([]);
  });

  it("tells every capture owner, and still stops every track when one owner fails", async () => {
    const owners = [vi.fn(), vi.fn(() => { throw new Error("owner failed"); }), vi.fn()];
    const unsubscribe = owners.map((owner) => onCapturesReleased(owner));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await captureUserMedia({ video: true });

    releaseAllCaptures();

    owners.forEach((owner) => expect(owner).toHaveBeenCalledOnce());
    expect(live()).toEqual([]);
    expect(consoleError).toHaveBeenCalledOnce();
    unsubscribe.forEach((stop) => stop());
    releaseAllCaptures();
    owners.forEach((owner) => expect(owner).toHaveBeenCalledOnce());
    consoleError.mockRestore();
  });
});

describe("handing captures back to the join card", () => {
  const cameraTrack = async () => (await captureUserMedia({ video: true })).getTracks()[0];

  it("keeps only the returned track live, stops the rest, and still owns it afterwards", async () => {
    const taken: MediaStreamTrack[][] = [];
    const stop = onCapturesReturned((tracks) => taken.push(tracks));
    const kept = await cameraTrack();
    await captureDisplayMedia({ video: true });

    returnCaptures([kept]);

    expect(taken).toEqual([[kept]]);
    expect(live()).toEqual([kept.id]);
    releaseAllCaptures();
    expect(live()).toEqual([]);
    stop();
  });

  it("still ends a capture that was waiting for permission", async () => {
    const stop = onCapturesReturned(() => {});
    hold = true;
    const pending = captureUserMedia({ video: true });

    returnCaptures([]);
    grants.forEach((give) => give());

    await expect(pending).rejects.toSatisfy(isCaptureReleased);
    expect(live()).toEqual([]);
    stop();
  });

  it("stops the track when no card is there to take it", async () => {
    const stop = onCapturesReturned(() => {});
    stop();
    expect(isCardWaitingForCaptures()).toBe(false);
    const track = await cameraTrack();

    returnCaptures([track]);

    expect(live()).toEqual([]);
  });

  it("gives the track to one card only, the newest", async () => {
    const [older, newer] = [vi.fn(), vi.fn()];
    const stops = [onCapturesReturned(older), onCapturesReturned(newer)];
    const track = await cameraTrack();

    returnCaptures([track]);

    expect(older).not.toHaveBeenCalled();
    expect(newer).toHaveBeenCalledExactlyOnceWith([track]);
    stops.forEach((stop) => stop());
  });
});
