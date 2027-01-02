import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAMERA_CHECK_MS, createCameraWatch, type CameraSight, type CameraWatch } from "../src/app/lib/camera-watch";

class Camera {
  enabled = true;
  muted = false;
  readyState = "live";
  stats = { totalFrames: 0 };
  picturesLeft = Number.POSITIVE_INFINITY;
  private due = 0;
  constructor(public fps = 30) {}
  stop() {
    this.readyState = "ended";
  }
  run(ms: number) {
    if (this.readyState !== "live") return;
    this.due += (this.fps * ms) / 1000;
    const pictures = Math.min(this.picturesLeft, Math.floor(this.due));
    this.due -= Math.floor(this.due);
    this.picturesLeft -= pictures;
    this.stats.totalFrames += pictures;
  }
}

type Opening = { at: number; answer: (camera: Camera) => void; refuse: (error: Error) => void };

const startedAt = 1_000_000;
let now: number;
let onStage: Camera | null;
let isOpeningElsewhere: boolean;
let mayLook: boolean;
let openings: Opening[];
let cameras: Camera[];
let sights: [number, CameraSight][];
let letGo: number;
let onOpen: (opening: Opening) => void;
let watch: CameraWatch;

const asTrack = (camera: Camera) => camera as unknown as MediaStreamTrack;
const elapsed = () => now - startedAt;

const give = (fps = 30) => (opening: Opening) => {
  const camera = new Camera(fps);
  cameras.push(camera);
  opening.answer(camera);
};
const refuse = (opening: Opening) => opening.refuse(new DOMException("in use", "NotReadableError"));
const hang = () => {};

const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= CAMERA_CHECK_MS) {
    now += CAMERA_CHECK_MS;
    new Set([onStage, ...cameras]).forEach((camera) => camera?.run(CAMERA_CHECK_MS));
    watch.check();
    await vi.advanceTimersByTimeAsync(0);
  }
};

const openedAt = () => openings.map(({ at }) => at);

beforeEach(() => {
  vi.useFakeTimers();
  now = startedAt;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  onStage = new Camera();
  isOpeningElsewhere = false;
  mayLook = true;
  openings = [];
  cameras = [];
  sights = [];
  letGo = 0;
  onOpen = give();
  watch = createCameraWatch({
    mayLook: () => mayLook,
    camera: () => (onStage?.readyState === "live" ? asTrack(onStage) : null),
    isOpeningElsewhere: () => isOpeningElsewhere,
    letGo: (stopped) => {
      letGo += 1;
      stopped?.stop();
      onStage = null;
    },
    open: () =>
      new Promise((resolve, reject) => {
        const opening = { at: elapsed(), answer: (camera: Camera) => resolve(asTrack(camera)), refuse: reject };
        openings.push(opening);
        onOpen(opening);
      }),
    isStillWanted: () => true,
    discard: (track) => track.stop(),
    take: (track) => {
      onStage = track as unknown as Camera;
    },
    onOpenFailed: () => {},
    onSight: (sight) => sights.push([elapsed(), sight]),
  });
});

afterEach(() => {
  watch.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a camera that works", () => {
  it.each([30, 2, 0.25])("is left alone for an hour at %s pictures a second", async (fps) => {
    onStage = new Camera(fps);
    await pass(3_600_000);
    expect([sights, openings]).toEqual([[], []]);
  });

  it("is left alone while the app itself has switched it off", async () => {
    onStage!.enabled = false;
    onStage!.fps = 0;
    await pass(60_000);
    expect([sights, openings]).toEqual([[], []]);
  });

  it("is not blamed for the time the computer slept", async () => {
    await pass(5_000);
    onStage!.fps = 0;
    for (let nap = 0; nap < 5; nap += 1) {
      now += 60_000;
      watch.check();
    }
    await pass(4_000);
    expect(sights).toEqual([]);
  });
});

describe("a camera that stops", () => {
  it("is let go after five seconds without a picture and opened again at once", async () => {
    await pass(10_000);
    onStage!.fps = 0;
    await pass(5_000);
    expect([letGo, openedAt(), sights]).toEqual([1, [15_000], [[15_000, "stopped"]]]);
    await pass(500);
    expect(sights.at(-1)).toEqual([15_500, "fine"]);
    expect(onStage).toBe(cameras[0]);
  });

  it("is opened again at once when the browser says it ended", async () => {
    await pass(10_000);
    onStage!.stop();
    watch.check();
    await pass(500);
    expect([openedAt(), sights]).toEqual([[10_000], [[10_000, "stopped"], [10_500, "fine"]]]);
  });

  it("is told after five more seconds, tried six times and then left alone for good", async () => {
    onOpen = give(0);
    await pass(10_000);
    onStage!.fps = 0;
    await pass(3_600_000);
    expect(openedAt()).toEqual([15_000, 20_000, 25_000, 35_000, 55_000, 95_000]);
    expect(sights).toEqual([[15_000, "stopped"], [20_000, "told"]]);
    expect(cameras.map(({ readyState }) => readyState)).toEqual(["ended", "ended", "ended", "ended", "ended", "live"]);
  });

  it("comes back by itself when the camera left open gives pictures hours later", async () => {
    onOpen = give(0);
    onStage!.fps = 0;
    await pass(7_200_000);
    cameras.at(-1)!.fps = 30;
    await pass(500);
    expect(sights.at(-1)?.[1]).toBe("fine");
    expect(onStage).toBe(cameras.at(-1));
  });

  it("waits longer after every refused try, and tries once more each time the person is back", async () => {
    onOpen = refuse;
    onStage!.stop();
    await pass(3_600_000);
    expect(openedAt()).toEqual([500, 2_500, 7_500, 17_500, 37_500, 77_500]);
    watch.wake();
    await pass(600_000);
    expect(openings).toHaveLength(7);
    onOpen = give();
    watch.wake();
    await pass(1_000);
    expect(sights.at(-1)?.[1]).toBe("fine");
  });

  it("asks a driver that hangs only once, and takes the picture when it answers", async () => {
    onOpen = hang;
    onStage!.fps = 0;
    await pass(600_000);
    watch.wake();
    expect(openings).toHaveLength(1);
    give()(openings[0]!);
    await pass(1_000);
    expect(onStage).toBe(cameras[0]);
    expect(sights.at(-1)?.[1]).toBe("fine");
  });

  it("starts over when the person asks, quiet for five seconds, and keeps only one camera", async () => {
    onOpen = hang;
    onStage!.fps = 0;
    await pass(60_000);
    onOpen = give(0);
    watch.retry();
    await pass(500);
    expect(openings).toHaveLength(2);
    expect(sights.slice(-1)[0]?.[1]).toBe("stopped");
    give()(openings[0]!);
    await pass(5_000);
    expect(sights.at(-1)?.[1]).toBe("told");
    expect(cameras.filter(({ readyState }) => readyState === "live")).toHaveLength(1);
  });

  it("is not opened for ever when it dies again three seconds after every return", async () => {
    onOpen = (opening) => {
      give()(opening);
      cameras.at(-1)!.picturesLeft = 90;
    };
    onStage!.fps = 0;
    await pass(3_600_000);
    expect(openings).toHaveLength(6);
    expect(sights.filter(([, sight]) => sight === "fine")).toHaveLength(6);
    expect(sights.at(-1)?.[1]).toBe("told");
  });

  it("gets its first quick tries back after ten good seconds", async () => {
    onOpen = refuse;
    onStage!.stop();
    await pass(8_000);
    onOpen = give();
    await pass(30_000);
    const before = openings.length;
    const lostAt = elapsed();
    onStage!.stop();
    watch.check();
    await pass(500);
    expect(openedAt().slice(before)).toEqual([lostAt]);
  });
});

describe("a camera opened while nobody can count its pictures", () => {
  const giveUncounted = (isMuted: boolean) => (opening: Opening) => {
    const camera = new Camera();
    Object.assign(camera, { enabled: false, muted: isMuted });
    cameras.push(camera);
    opening.answer(camera);
  };

  it("is used after a second, so that a hidden page does not keep a good camera from the others", async () => {
    onOpen = giveUncounted(false);
    onStage!.stop();
    await pass(2_000);
    expect(onStage).toBe(cameras[0]);
  });

  it("is kept back while the browser says it gives nothing", async () => {
    onOpen = giveUncounted(true);
    onStage!.stop();
    await pass(4_000);
    expect(onStage?.readyState).not.toBe("live");
    expect(sights.at(-1)?.[1]).toBe("stopped");
    cameras.at(-1)!.muted = false;
    await pass(500);
    expect(onStage).toBe(cameras.at(-1));
  });
});

describe("somebody else opens a camera", () => {
  it("steps aside for the camera the person chose and stops its own", async () => {
    onOpen = give(0);
    onStage!.fps = 0;
    await pass(7_000);
    const own = cameras[0]!;
    onStage = new Camera();
    await pass(500);
    expect(own.readyState).toBe("ended");
    expect(sights.at(-1)?.[1]).toBe("fine");
  });

  it("opens nothing while the person's own press is still opening the camera", async () => {
    onStage = null;
    isOpeningElsewhere = true;
    await pass(30_000);
    expect([sights, openings]).toEqual([[], []]);
  });

  it("leaves a camera that arrives during a reconnect until the call is back", async () => {
    onOpen = hang;
    onStage!.fps = 0;
    await pass(6_000);
    mayLook = false;
    give()(openings[0]!);
    await pass(20_000);
    expect(onStage).toBeNull();
    mayLook = true;
    await pass(500);
    expect(onStage).toBe(cameras[0]);
  });

  it("stops a camera that arrives after the camera was turned off", async () => {
    onOpen = hang;
    onStage!.fps = 0;
    await pass(6_000);
    watch.close();
    give()(openings[0]!);
    await vi.advanceTimersByTimeAsync(0);
    expect(cameras[0]!.readyState).toBe("ended");
    expect(sights.at(-1)?.[1]).toBe("fine");
  });
});

describe("the sender check", () => {
  it("knows within two seconds that the source itself stopped", async () => {
    await pass(5_000);
    expect(watch.givesPictures()).toBe(true);
    onStage!.fps = 0;
    await pass(2_000);
    expect(watch.givesPictures()).toBe(false);
  });
});
