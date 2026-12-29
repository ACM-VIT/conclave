// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import ChatPanel from "../src/app/components/ChatPanel";
import { useAiConsent } from "../src/app/hooks/useAiConsent";
import { useMeetChat } from "../src/app/hooks/useMeetChat";

const refusal = { code: "ai_consent_required", companies: ["openai"] };
const attachment = {
  id: "image",
  url: "https://sfu.test/chat-images/image",
  fileName: "cat.gif",
  mimeType: "image/gif",
  size: 6,
};
const authorize = vi.fn<(data: { agreedCompanies: string[] }) => object>();
const upload = vi.fn<() => { status: number; response: object }>();
const post = vi.fn();
const connect = () => {
  let isOpen = true;
  return {
    connected: true,
    on: () => {},
    off: () => {},
    disconnect: () => {
      isOpen = false;
    },
    emit: (event: string, data: never, reply: (answer: object) => void) => {
      if (isOpen && event === "chat:imageUploadAuthorize") reply(authorize(data));
    },
    timeout: () => ({
      emit: (_event: string, data: object, reply: (error: null, answer: object) => void) => {
        post(data);
        reply(null, { success: true, message: { id: "sent", userId: "alice", ...data } });
      },
    }),
  } as unknown as Socket;
};
const socketRef = { current: connect() };

class Upload extends EventTarget {
  upload = new EventTarget();
  status = 0;
  response: object | null = null;
  open() {}
  setRequestHeader() {}
  send() {
    Object.assign(this, upload());
    this.dispatchEvent(new Event("load"));
  }
}

let container: HTMLDivElement;
let root: Root;

function Meeting() {
  const consent = useAiConsent(true, async () => null);
  const chat = useMeetChat({
    socketRef,
    roomId: "room",
    isInMeeting: true,
    getOutgoingVoiceToken: async () => undefined,
    ...consent,
  });
  return (
    <>
      <ChatPanel
        messages={chat.chatMessages}
        chatInput={chat.chatInput}
        currentUserId="alice"
        onInputChange={chat.setChatInput}
        onSend={() => {}}
        onSendGif={() => {}}
        onSendImage={chat.sendChatImage}
        onClose={() => {}}
      />
      <AiConsentDialog {...consent} />
    </>
  );
}

const sheet = () => container.querySelector('[role="dialog"]');
const preview = () => container.querySelector('img[alt="Selected attachment preview"]');
const press = (label: string) =>
  act(async () =>
    [...sheet()!.querySelectorAll("button")].find((button) => button.textContent === label)!.click(),
  );
const send = () =>
  act(async () =>
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
const pickImage = async () => {
  await act(async () => root.render(<Meeting />));
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(["GIF89a"], "cat.gif", { type: "image/gif" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() => expect(preview()).not.toBeNull());
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("XMLHttpRequest", Upload);
  window.localStorage.clear();
  const grant = { token: "token", uploadUrl: "https://sfu.test/chat-images", maxBytes: 1000 };
  authorize
    .mockReset()
    .mockImplementation(({ agreedCompanies }) => (agreedCompanies.includes("openai") ? grant : refusal));
  upload.mockReset().mockReturnValue({ status: 201, response: { image: attachment } });
  post.mockReset();
  socketRef.current = connect();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("an image that OpenAI checks", () => {
  it("is sent after its sender agreed, who is not asked for the next one", async () => {
    await pickImage();
    await send();
    expect(sheet()?.textContent).toContain("Send this image?");
    expect(sheet()?.textContent).toContain("OpenAI checks it for safety first.");
    expect(container.textContent).not.toContain("Uploading");
    expect(upload).not.toHaveBeenCalled();
    await press("Send");
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ image: { id: "image" } }));
    expect(preview()).toBeNull();

    await pickImage();
    await send();
    expect(sheet()).toBeNull();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("stays in the composer, without an error, after Cancel", async () => {
    await pickImage();
    await send();
    await press("Cancel");
    expect(preview()).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("Ready to send");
    expect(upload).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("is sent on the new connection when the meeting reconnected during the question", async () => {
    await pickImage();
    await send();
    socketRef.current.disconnect();
    socketRef.current = connect();
    await press("Send");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("is asked about when the check was switched on while it was sent", async () => {
    authorize.mockReturnValue({ token: "token", uploadUrl: "https://sfu.test/chat-images", maxBytes: 1000 });
    upload.mockReturnValueOnce({ status: 403, response: refusal });
    await pickImage();
    await send();
    await press("Send");
    expect(post).toHaveBeenCalledTimes(1);
  });
});

it("asks nothing when no check is on", async () => {
  authorize.mockReturnValue({ token: "token", uploadUrl: "https://sfu.test/chat-images", maxBytes: 1000 });
  await pickImage();
  await send();
  expect(sheet()).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it("still tells the sender when an image could not be sent", async () => {
  authorize.mockReturnValue({ error: "Image attachments are disabled by the host." });
  await pickImage();
  await send();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Try again");
  expect(preview()).not.toBeNull();
});
