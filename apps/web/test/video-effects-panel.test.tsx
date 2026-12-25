// @vitest-environment happy-dom
import { act, useState, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import VideoEffectsPanel from "../src/app/components/VideoEffectsPanel";
import BlockedMediaDialog from "../src/app/components/BlockedMediaDialog";
import {
  DEFAULT_VIDEO_EFFECTS,
  type VideoEffectsState,
} from "../src/app/lib/video-effects";

const stored = vi.hoisted(() => ({ images: [] as Array<{ id: string; name: string }>, opening: undefined as Promise<void> | undefined, saving: undefined as Promise<void> | undefined }));
vi.mock("../src/app/lib/video-effects-custom-backgrounds", async (original) => ({
  ...(await original<object>()),
  listCustomVideoBackgrounds: async () => [...stored.images],
  touchCustomVideoBackground: async (id: string) => {
    const image = stored.images.find((candidate) => candidate.id === id);
    await stored.opening;
    return image && { ...image, dataUrl: `data:image/jpeg;base64,${id}` };
  },
  saveCustomVideoBackground: async ({ name, dataUrl }: { name: string; dataUrl: string }) => {
    await stored.saving;
    const image = { id: `saved-${name}`, name, dataUrl, thumbnailDataUrl: dataUrl };
    stored.images.push(image);
    return image;
  },
  deleteCustomVideoBackground: async (id: string) => {
    stored.images = stored.images.filter((image) => image.id !== id);
  },
}));

let container: HTMLDivElement;
let root: Root;
let latest: VideoEffectsState;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

type HarnessProps = Partial<ComponentProps<typeof VideoEffectsPanel>> & { blocked?: boolean };

function Harness({ blocked = false, ...props }: HarnessProps) {
  const [effects, setEffects] = useState(DEFAULT_VIDEO_EFFECTS);
  latest = effects;
  return (
    <VideoEffectsPanel
      effects={effects}
      onEffectsChange={setEffects}
      localStream={null}
      isCameraOff
      status="off"
      error={null}
      activeCount={0}
      cameraPermissionBlocked={blocked}
      onRecenterFraming={() => {}}
      onClose={() => {}}
      initialTab="appearance"
      deferPreload
      {...props}
    />
  );
}

const render = async (props: Parameters<typeof Harness>[0] = {}) => {
  await act(async () => root.render(<Harness {...props} />));
};

const switchNamed = (name: string) =>
  Array.from(container.querySelectorAll('[role="switch"]')).find((element) =>
    element.textContent?.startsWith(name),
  ) as HTMLButtonElement | undefined;

it("keeps each appearance switch wired to its own effect", async () => {
  await render();

  const framing = switchNamed("Framing");
  expect(framing?.getAttribute("aria-checked")).toBe("false");
  await act(async () => framing?.click());

  expect(latest.framing).toBe(true);
  expect(latest.studioLighting).toBe(false);
  expect(switchNamed("Framing")?.getAttribute("aria-checked")).toBe("true");

  await act(async () => switchNamed("Studio lighting")?.click());
  expect(latest.studioLighting).toBe(true);
});

it("hides studio look when the camera is blocked", async () => {
  await render({ blocked: true });

  expect(switchNamed("Studio look")).toBeUndefined();
  expect(switchNamed("Studio lighting")).toBeDefined();
  expect(switchNamed("Framing")).toBeDefined();
});

const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

it("shows a filter as its picture, and as its icon when the picture cannot load", async () => {
  await render({ initialTab: "filters" });

  const picture = byTestId("video-effects-filter-cowboy")?.querySelector("img");
  expect(picture?.getAttribute("src")).toMatch(/^\/_\/rtcvidproc\/release\/assets\/.+\.png$/);

  await act(async () => picture?.dispatchEvent(new Event("error")));
  expect(byTestId("video-effects-filter-cowboy")?.querySelector("img")).toBeNull();
  expect(byTestId("video-effects-filter-cowboy")?.querySelector("svg")).not.toBeNull();
});

it("names what is on over the preview and takes each effect off on its own", async () => {
  await render({ initialTab: "backgrounds" });
  await act(async () => byTestId("video-effects-background-ocean-terrace")?.click());
  await act(async () => document.getElementById("video-effects-tab-filters")?.click());
  await act(async () => byTestId("video-effects-filter-cowboy")?.click());

  expect(byTestId("video-effects-filter-cowboy")?.getAttribute("aria-pressed")).toBe("true");
  await act(async () => container.querySelector<HTMLElement>('[aria-label="Remove Cowboy"]')?.click());

  expect([latest.background, latest.filter]).toEqual(["ocean-terrace", "none"]);
});

it("closes the join card dialog on Escape", async () => {
  const onClose = vi.fn();
  await render({ variant: "dialog", onClose });
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

  expect(onClose).toHaveBeenCalledTimes(1);
});

it("leaves Escape to the blocked camera help while that is open on top", async () => {
  const closePanel = vi.fn();
  const closeHelp = vi.fn();
  await act(async () =>
    root.render(
      <>
        <Harness variant="dialog" onClose={closePanel} />
        <BlockedMediaDialog devices={["camera"]} isRetrying={false} onRetry={() => {}} onClose={closeHelp} />
      </>,
    ),
  );
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

  expect(closeHelp).toHaveBeenCalledTimes(1);
  expect(closePanel).not.toHaveBeenCalled();
});

it("deletes one uploaded picture at a time, and turns the background off only with the one in use", async () => {
  stored.images = [{ id: "beach-1", name: "Beach" }, { id: "desk-1", name: "Desk" }];
  await render({ initialTab: "backgrounds" });
  const press = (label: string) =>
    act(async () => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click());
  await press("Use Beach");
  expect([latest.background, latest.customBackgroundId]).toEqual(["custom", "beach-1"]);

  await press("Delete Desk");
  expect(stored.images.map((image) => image.id)).toEqual(["beach-1"]);
  expect([latest.background, latest.customBackgroundId]).toEqual(["custom", "beach-1"]);
  expect(container.querySelector('[aria-label="Use Desk"]')).toBeNull();

  await press("Delete Beach");
  expect(stored.images).toEqual([]);
  expect([latest.background, latest.customBackgroundId, latest.customBackgroundDataUrl]).toEqual(["none", null, null]);
});

const liveCamera = () => {
  const track = { kind: "video", id: "camera", readyState: "live", enabled: true };
  return Object.assign(new MediaStream(), { getTracks: () => [track], getVideoTracks: () => [track] });
};

it.each([["off", true], ["on", false]])("lists the active effects over the preview and nowhere else while the camera is %s", async (_, isCameraOff) => {
  await render({ initialTab: "appearance", onToggleCamera: () => {}, localStream: isCameraOff ? null : liveCamera(), isCameraOff });
  const preview = container.querySelector("video")!.parentElement!;
  const choices = container.querySelector('[role="tabpanel"]')!;
  const before = choices.childElementCount;
  await act(async () => switchNamed("Framing")?.click());

  const active = container.querySelectorAll("[data-video-effects-active-stack]");
  expect(active).toHaveLength(1);
  expect(preview.contains(active[0])).toBe(true);
  expect(choices.childElementCount).toBe(before);
});

it("shows that a switch or an uploaded picture is loading, but only while the camera is on", async () => {
  stored.images = [{ id: "beach-1", name: "Beach" }];
  const busy = () =>
    Array.from(container.querySelectorAll('[aria-busy="true"]')).map(
      (element) => element.getAttribute("aria-label") ?? element.textContent?.match(/^Framing/)?.[0],
    );
  await render({ initialTab: "appearance", localStream: liveCamera(), isCameraOff: false, status: "loading" });
  await act(async () => switchNamed("Framing")?.click());
  expect(busy()).toEqual(["Framing"]);
  await act(async () => container.querySelector<HTMLElement>('[aria-label="Remove Framing"]')?.click());
  expect(busy()).toEqual([]);

  await act(async () => document.getElementById("video-effects-tab-backgrounds")?.click());
  await act(async () => container.querySelector<HTMLElement>('[aria-label="Use Beach"]')?.click());
  expect(busy()).toEqual(["Use Beach"]);

  await render({ initialTab: "appearance", status: "loading" });
  expect(busy()).toEqual([]);
});

it.each([["Delete Beach", "none"], ["Ocean terrace", "ocean-terrace"]])("forgets a picture that was still opening when the person pressed %s", async (next, background) => {
  stored.images = [{ id: "beach-1", name: "Beach" }];
  let open = () => {};
  stored.opening = new Promise((resolve) => { open = resolve; });
  await render({ initialTab: "backgrounds" });
  const press = (label: string) =>
    act(async () => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click());
  await press("Use Beach");
  await press(next);
  await act(async () => open());
  stored.opening = undefined;

  expect([latest.background, latest.customBackgroundId]).toEqual([background, null]);
});

it.each([
  ["Use Beach", "custom", "beach-1"],
  ["Ocean terrace", "ocean-terrace", null],
  [null, "custom", "saved-Desk.png"],
])("keeps the newest choice when an upload finishes after pressing %s", async (next, background, id) => {
  vi.stubGlobal("createImageBitmap", async () => ({ width: 16, height: 9, close: () => {} }));
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect: () => {}, drawImage: () => {} } as never);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,desk");
  stored.images = [{ id: "beach-1", name: "Beach" }];
  let finish = () => {};
  stored.saving = new Promise((resolve) => { finish = resolve; });
  await render({ initialTab: "backgrounds" });
  const input = byTestId("custom-background-input") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [new File(["x"], "Desk.png", { type: "image/png" })] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  if (next) await act(async () => container.querySelector<HTMLElement>(`[aria-label="${next}"]`)?.click());
  await act(async () => finish());
  stored.saving = undefined;
  context.mockRestore();
  encode.mockRestore();

  expect([latest.background, latest.customBackgroundId]).toEqual([background, id]);
  expect(container.querySelector('[aria-label="Use Desk.png"]')).not.toBeNull();
});

it("keeps focus on an effect's chip when it opens another tab", async () => {
  await render({ initialTab: "backgrounds" });
  await act(async () => byTestId("video-effects-background-ocean-terrace")?.click());
  await act(async () => document.getElementById("video-effects-tab-filters")?.click());
  const chip = container.querySelector<HTMLElement>('[title="Edit Ocean terrace"]')!;
  chip.focus();
  await act(async () => chip.click());

  expect(byTestId("video-effects-background-ocean-terrace")).not.toBeNull();
  expect(document.activeElement).toBe(chip);
});
