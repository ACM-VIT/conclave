// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ChatPanel from "../src/app/components/ChatPanel";

let root: Root;
let container: HTMLDivElement;

function Chat() {
  const [text, setText] = useState("");
  return (
    <ChatPanel
      messages={[]}
      chatInput={text}
      currentUserId="omar"
      mentionableParticipants={[{ userId: "tara", displayName: "Tara", mentionToken: "tara" }]}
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
