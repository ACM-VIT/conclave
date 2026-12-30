// @vitest-environment happy-dom
import type { SharedBrowserPage as PageState } from "@conclave/meeting-core/shared-browser";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SharedBrowserLink } from "../src/app/lib/shared-browser/page-link";
import type { PagePictureOptions } from "../src/app/lib/shared-browser/page-picture";
import SharedBrowserStage from "../src/app/components/SharedBrowserStage";

const pictures = vi.hoisted(() => ({ opened: [] as PagePictureOptions[] }));

vi.mock("../src/app/lib/shared-browser/page-picture", () => ({
  showPagePicture: (options: PagePictureOptions) => {
    pictures.opened.push(options);
    return () => undefined;
  },
}));

const ADDRESS = "https://en.wikipedia.org/wiki/Kite";
const LIVE: PageState = {
  status: "live",
  title: "Kite - Wikipedia",
  loading: false,
  canGoBack: true,
  canGoForward: false,
  access: "everyone",
  renderer: "a".repeat(64),
};

let container: HTMLDivElement;
let root: Root;
let resizeStage: () => void;
let link: { [Key in keyof SharedBrowserLink]: ReturnType<typeof vi.fn<SharedBrowserLink[Key]>> };
let onClose: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const observers = new Set<() => void>();
  resizeStage = () => observers.forEach((notify) => notify());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly notify: () => void) {}
      observe() {
        observers.add(this.notify);
        this.notify();
      }
      disconnect() {
        observers.delete(this.notify);
      }
      unobserve() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
  vi.stubGlobal("devicePixelRatio", 2);
  pictures.opened = [];
  link = {
    assetsUrl: vi.fn(() => "http://sfu.example"),
    watch: vi.fn(() => () => undefined),
    watchCursors: vi.fn(() => () => undefined),
    send: vi.fn(),
    resize: vi.fn(),
    copy: vi.fn(async () => ""),
    navigate: vi.fn(async () => ({ success: true as const })),
    control: vi.fn(async () => ({ success: true as const })),
    setAccess: vi.fn(async () => ({ success: true as const })),
  };
  onClose = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type StageProps = ComponentProps<typeof SharedBrowserStage>;

const render = ({ page, ...props }: Partial<Omit<StageProps, "page">> & { page?: Partial<PageState> } = {}) =>
  act(() => {
    root.render(
      <SharedBrowserStage
        address={ADDRESS}
        page={{ ...LIVE, ...page }}
        sharer={{ id: "maya#1", name: "Maya", isYou: false }}
        canUse
        isHost={false}
        youId="you#1"
        nameOf={(userId) => userId}
        link={link}
        onClose={onClose}
        {...props}
      />,
    );
  });

const text = () => container.textContent ?? "";
const named = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const button = (label: string) =>
  Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.getAttribute("aria-label") === label || candidate.textContent === label,
  );
const click = (label: string) =>
  act(async () => {
    const target = button(label);
    if (!target) throw new Error(`There is no "${label}" button`);
    target.click();
  });
const showPicture = () => act(() => pictures.opened.at(-1)?.onSize({ width: 1500, height: 750 }));
const addressBox = () => container.querySelector<HTMLInputElement>('input[aria-label="Address"]');
const typeAddress = async (address: string) => {
  await click(`Address: ${ADDRESS}`);
  const box = addressBox();
  if (!box) throw new Error("The address cannot be edited");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(box, address);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    box.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
};

describe("what the stage shows", () => {
  it("says the page is opening until there is a picture", () => {
    render({ page: { status: "starting", renderer: null } });
    expect(text()).toContain("Opening page");
    expect(pictures.opened).toHaveLength(0);

    render();
    expect(text()).toContain("Opening page");
    showPicture();
    expect(text()).not.toContain("Opening page");
  });

  it("does not mention a break that is over within a second", () => {
    render();
    showPicture();
    render({ page: { status: "reconnecting" } });
    act(() => vi.advanceTimersByTime(900));
    render();
    act(() => vi.advanceTimersByTime(1_000));
    expect(text()).not.toContain("Reconnecting");

    render({ page: { status: "reconnecting" } });
    act(() => vi.advanceTimersByTime(1_000));
    expect(text()).toContain("Reconnecting");
  });

  it("lets the people who may use the page try again when it cannot be reached", async () => {
    render({ page: { status: "failed" }, canUse: false });
    expect(text()).toContain("Couldn't reach the page");
    expect(button("Try again")).toBeUndefined();

    render({ page: { status: "failed" } });
    await click("Try again");
    expect(link.control).toHaveBeenCalledWith("reload");
  });

  it("draws the page again when someone's own picture broke", async () => {
    render({ canUse: false });
    showPicture();
    act(() => pictures.opened.at(-1)?.onFailed());
    expect(text()).toContain("Couldn't show the page");

    await click("Try again");
    expect(pictures.opened).toHaveLength(2);
    expect(text()).toContain("Opening page");
    showPicture();
    expect(text()).not.toContain("Opening page");
  });
});

describe("the size of the page", () => {
  it("follows the stage of the person who shares, once it stops changing", () => {
    render({ sharer: { id: "maya#1", name: "Maya", isYou: true } });
    act(() => vi.advanceTimersByTime(0));
    expect(link.resize).toHaveBeenCalledExactlyOnceWith({ width: 1500, height: 750 });

    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    resizeStage();
    act(() => vi.advanceTimersByTime(200));
    resizeStage();
    act(() => vi.advanceTimersByTime(200));
    expect(link.resize).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(50));
    expect(link.resize).toHaveBeenCalledTimes(2);
    expect(link.resize).toHaveBeenLastCalledWith({ width: 1500, height: 900 });
  });

  it("is not changed by anyone else's stage", () => {
    render();
    act(() => vi.advanceTimersByTime(1_000));
    expect(link.resize).not.toHaveBeenCalled();
  });
});

describe("the bar", () => {
  it("shows the site, the title and who is sharing", () => {
    render();
    expect(text()).toContain("en.wikipedia.org");
    expect(text()).toContain("Kite - Wikipedia");
    expect(text()).toContain("Maya is sharing");

    render({ sharer: { id: "maya#1", name: "Maya", isYou: true } });
    expect(text()).toContain("You're sharing");
  });

  it("moves through the page's history", async () => {
    render();
    expect(button("Forward")?.disabled).toBe(true);
    await click("Back");
    await click("Reload");
    expect(link.control.mock.calls).toEqual([["back"], ["reload"]]);
  });

  it("leaves out everything a person who only watches cannot do", () => {
    render({ canUse: false });
    expect(container.querySelectorAll("button, input, textarea")).toHaveLength(0);
    expect(text()).toContain("en.wikipedia.org");
    expect(text()).toContain("Maya is sharing");
  });

  it("opens a typed site and shows it before the page answers", async () => {
    render();
    await typeAddress("www.example.com/a");
    expect(link.navigate).toHaveBeenCalledWith("https://www.example.com/a");
    expect(addressBox()).toBeNull();
    expect(text()).toContain("example.com");
    expect(text()).not.toContain("Kite - Wikipedia");

    render({ address: "https://www.example.com/a", page: { title: "Example" } });
    expect(text()).toContain("Example");
  });

  it("goes back to the page that is open when an address is refused", async () => {
    link.navigate.mockResolvedValue({ error: "That address can't be opened here." });
    render();
    await typeAddress("10.0.0.1");
    expect(text()).toContain("en.wikipedia.org");
    expect(text()).toContain("Kite - Wikipedia");
  });

  it("keeps a mistyped address open and says what is wrong", async () => {
    render();
    await typeAddress("not a site");
    expect(link.navigate).not.toHaveBeenCalled();
    expect(addressBox()?.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("URLs cannot contain spaces.");
  });

  it("leaves the address alone on Escape and keeps the key from the meeting", async () => {
    const meetingKeys = vi.fn();
    window.addEventListener("keydown", meetingKeys);
    render();
    await click(`Address: ${ADDRESS}`);
    await act(async () => {
      addressBox()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    window.removeEventListener("keydown", meetingKeys);
    expect(addressBox()).toBeNull();
    expect(link.navigate).not.toHaveBeenCalled();
    expect(meetingKeys).not.toHaveBeenCalled();
  });
});

describe("the host's menu", () => {
  it("is only there for hosts", () => {
    render();
    expect(named("Shared browser options")).toBeNull();
    render({ isHost: true });
    expect(named("Shared browser options")).not.toBeNull();
  });

  it("keeps the page to the person who shares it", async () => {
    render({ isHost: true });
    await click("Shared browser options");
    expect(button("Everyone")?.getAttribute("aria-checked")).toBe("true");
    await click("Only Maya");
    expect(link.setAccess).toHaveBeenCalledExactlyOnceWith("sharer");

    render({ isHost: true, sharer: { id: "maya#1", name: "Maya", isYou: true }, page: { access: "sharer" } });
    await click("Shared browser options");
    expect(button("Only me")?.getAttribute("aria-checked")).toBe("true");
  });

  it("closes the shared browser", async () => {
    render({ isHost: true });
    await click("Shared browser options");
    await click("Close");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
