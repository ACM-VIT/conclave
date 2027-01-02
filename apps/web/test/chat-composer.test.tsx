// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ChatPanel from "../src/app/components/ChatPanel";

let root: Root;
let container: HTMLDivElement;

const PEOPLE = [
  { userId: "omar#web", displayName: "Omar" },
  { userId: "omar#phone", displayName: "Omar" },
  { userId: "tara#web", displayName: "Tara" },
  { userId: "alex1#web", displayName: "Alex" },
  { userId: "alex2#web", displayName: "Alex" },
];

function Chat() {
  const [text, setText] = useState("");
  return (
    <ChatPanel
      messages={[]}
      chatInput={text}
      currentUserId="omar#web"
      people={PEOPLE}
      onInputChange={setText}
      onSend={() => {}}
      onSendGif={() => {}}
      onSendImage={async () => "sent"}
      onClose={() => {}}
    />
  );
}

const write = (text: string) =>
  act(async () => {
    const field = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const send = () => act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click());

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Chat />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("says a message is private before it is sent", async () => {
  await write("@tara can you hear me?");
  expect(container.textContent).toContain("Private to Tara");
  await send();
  await write("Can everyone hear me?");
  expect(container.textContent).not.toContain("Private to Tara");
});

it("promises no privacy when the server would refuse the message", async () => {
  for (const text of ["@alex hi", "@omar hi"]) {
    await write(text);
    expect(container.textContent).not.toContain("Private to");
  }
  await write("/dm alex2 hi");
  expect(container.textContent).toContain("Private to Alex");
});

it("drops the complaint about a file once the next message is sent", async () => {
  const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(picker, "files", { value: [new File(["minutes"], "minutes.pdf", { type: "application/pdf" })] });
  await act(async () => void picker.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
  await write("I will mail it instead");
  await send();
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
