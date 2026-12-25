// @vitest-environment happy-dom
import { act, useState, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import VideoEffectsPanel from "../src/app/components/VideoEffectsPanel";
import {
  DEFAULT_VIDEO_EFFECTS,
  type VideoEffectsState,
} from "../src/app/lib/video-effects";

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
