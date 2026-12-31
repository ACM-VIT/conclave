import { Window, type HTMLInputElement } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RouteJoinCardLoading from "../src/app/components/JoinCardLoading";

const route = vi.hoisted(() => ({ params: {} as { code?: string } }));
vi.mock("next/navigation", () => ({ useParams: () => route.params }));
vi.mock("@/lib/meeting-links", () => import("../src/lib/meeting-links"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/app/lib/utils", () => import("../src/app/lib/utils"));

let browser: Window;
beforeEach(() => {
  browser = new Window();
});
afterEach(() => browser.happyDOM.close());

const load = (code: string | undefined, isSignedIn: boolean) => {
  route.params = { code };
  browser.document.body.innerHTML = renderToStaticMarkup(
    <RouteJoinCardLoading isSignedIn={isSignedIn} />,
  );
  const card = browser.document.querySelector("main")!;
  return {
    heading: card.querySelector("h1")?.textContent,
    buttons: [...card.querySelectorAll("button")],
    inputs: [...card.querySelectorAll("input")] as HTMLInputElement[],
    status: browser.document.querySelector('[role="status"]')?.textContent,
  };
};
const labels = (buttons: { textContent: string }[]) => buttons.map(({ textContent }) => textContent);

it("shows a room link's own code and heading before the page is ready", () => {
  const { heading, buttons, inputs } = load("kite-moss-pale", false);
  expect(heading).toBe("Ready to join?");
  expect(inputs.map(({ value }) => value)).toEqual(["", "kite-moss-pale"]);
  expect(labels(buttons)).toEqual(["Sign in", "Join"]);
});

it("offers what home offers, without Sign in for someone who is signed in", () => {
  const { heading, buttons } = load(undefined, true);
  expect(heading).toBe("Start or join a meeting");
  expect(labels(buttons)).toEqual(["New meeting", "Join"]);
});

it("cannot be pressed or typed into yet, and says it is loading", () => {
  const { buttons, inputs, status } = load("kite-moss-pale", false);
  expect(buttons.every((button) => button.hasAttribute("disabled"))).toBe(true);
  expect(inputs.every(({ readOnly }) => readOnly)).toBe(true);
  expect(status).toBe("Loading.");
});
