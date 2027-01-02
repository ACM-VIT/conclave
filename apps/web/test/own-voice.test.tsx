// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import { useAiConsent } from "../src/app/hooks/useAiConsent";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import { CLONED_VOICE_STORAGE_KEY, useMeetTts } from "../src/app/hooks/useMeetTts";
import { useOwnVoice } from "../src/app/hooks/useOwnVoice";

const agreed = { token: "new-token", name: "Hana", agreedCompanies: ["elevenlabs"] };
const send = vi.fn();
const connect = (emit: (event: string, message: object) => void) =>
  ({ connected: true, on: () => {}, off: () => {}, timeout: () => ({ emit }), emit }) as unknown as Socket;
const socketRef = { current: connect(send) };

let container: HTMLDivElement;
let root: Root;
let chat!: ReturnType<typeof useMeetChat>;
let voice!: ReturnType<typeof useOwnVoice>;
let tts!: ReturnType<typeof useMeetTts>;
const agree = vi.fn<(body: object) => Response | Promise<Response>>();

function Call({ inMeeting = true }: { inMeeting?: boolean }) {
  const consent = useAiConsent(inMeeting, async () => null);
  tts = useMeetTts();
  voice = useOwnVoice({ voice: tts.clonedVoice, saveVoice: tts.saveClonedVoice, ...consent });
  chat = useMeetChat({
    socketRef,
    roomId: "room",
    isInMeeting: true,
    getOutgoingVoiceToken: voice.getOutgoingVoiceToken,
    ...consent,
  });
  return <AiConsentDialog request={consent.request} answer={consent.answer} />;
}
const open = async (stored: object) => {
  window.localStorage.setItem(CLONED_VOICE_STORAGE_KEY, JSON.stringify(stored));
  await act(async () => root.render(<Call />));
};
const sheet = () => container.querySelector('[role="dialog"]');
const press = (label: string) =>
  act(async () =>
    [...sheet()!.querySelectorAll("button")].find((button) => button.textContent === label)!.click(),
  );
const say = (text: string) => act(async () => void chat.sendChat(text));
const sent = () =>
  send.mock.calls.filter(([event]) => event === "sendChat").map(([, { sendId: _sendId, ...message }]) => message);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  send.mockReset();
  socketRef.current = connect(send);
  agree.mockReset().mockImplementation(() => Response.json(agreed));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("/api/tts/voices/agree");
    const stopped = new Promise<never>((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    });
    return Promise.race([agree(JSON.parse(String(init.body))), stopped]);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a message read with the person's own voice", () => {
  it("goes out at once with a voice whose owner agreed", async () => {
    await open({ ...agreed, token: "token" });
    await say("/tts hello");
    expect(sheet()).toBeNull();
    expect(sent()).toEqual([{ content: "/tts hello", ttsVoiceToken: "token" }]);
  });

  it("waits for the owner of an older voice to agree, once", async () => {
    await open({ token: "old-token", name: "Hana" });
    await say("/tts hello");
    expect(sheet()?.textContent).toContain(
      "ElevenLabs gets your text and reads it aloud with your voice.",
    );
    expect(sent()).toEqual([]);
    await press("Continue");
    expect(agree).toHaveBeenCalledExactlyOnceWith({
      token: "old-token",
      agreedCompanies: ["elevenlabs"],
    });
    expect(sent()).toEqual([{ content: "/tts hello", ttsVoiceToken: "new-token" }]);

    await say("/tts again");
    expect(sheet()).toBeNull();
    expect(sent()[1]).toEqual({ content: "/tts again", ttsVoiceToken: "new-token" });
  });

  it("goes out without the voice after a no, and does not ask again until the owner wants it", async () => {
    await open({ token: "old-token", name: "Hana" });
    await say("/tts hello");
    await press("Standard Voice");
    await say("/tts again");
    expect(sheet()).toBeNull();
    expect(sent()).toEqual([{ content: "/tts hello" }, { content: "/tts again" }]);
    expect(agree).not.toHaveBeenCalled();

    await act(async () => void voice.allowOwnVoice());
    await press("Continue");
    await say("/tts mine");
    expect(sent()[2]).toEqual({ content: "/tts mine", ttsVoiceToken: "new-token" });
  });

  it("asks again in the next meeting when the first one ended before an answer", async () => {
    await open({ token: "old-token", name: "Hana" });
    await say("/tts hello");
    await act(async () => root.render(<Call inMeeting={false} />));
    expect(sheet()).toBeNull();
    await act(async () => root.render(<Call />));
    await say("/tts again");
    expect(sheet()).not.toBeNull();
  });

  it("still goes out, with the standard voice, when the yes cannot be saved", async () => {
    agree.mockImplementation(() => Response.json({ error: "down" }, { status: 500 }));
    await open({ token: "old-token", name: "Hana" });
    await say("/tts hello");
    await press("Continue");
    expect(sent()).toEqual([{ content: "/tts hello" }]);

    agree.mockImplementation(() => Response.json(agreed));
    await say("/tts again");
    expect(sheet()).toBeNull();
    expect(sent()[1]).toEqual({ content: "/tts again", ttsVoiceToken: "new-token" });
  });

  it("goes out with the standard voice when the server does not answer in time", async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    agree.mockReturnValue(new Promise(() => {}));
    await open({ token: "old-token", name: "Hana" });
    await say("/tts hello");
    await press("Continue");
    expect(sent()).toEqual([]);

    await act(async () => deadline.abort());
    expect(sent()).toEqual([{ content: "/tts hello" }]);
  });

  it("does not bring back a voice that was deleted while its yes was being saved", async () => {
    let answer!: (response: Response) => void;
    agree.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open({ token: "old-token", name: "Hana" });
    await act(async () => void voice.allowOwnVoice());
    await press("Continue");
    await act(async () => tts.clearClonedVoice());
    await act(async () => answer(Response.json(agreed)));

    expect(tts.clonedVoice).toBeNull();
    expect(window.localStorage.getItem(CLONED_VOICE_STORAGE_KEY)).toBeNull();
  });

  it("goes out on the new connection when the meeting reconnected during the question", async () => {
    await open({ token: "old-token", name: "Hana" });
    await say("/tts hello");
    const sendAgain = vi.fn();
    socketRef.current = connect(sendAgain);
    await press("Continue");
    expect(sent()).toEqual([]);
    expect(sendAgain).toHaveBeenCalledWith(
      "sendChat",
      expect.objectContaining({ content: "/tts hello", ttsVoiceToken: "new-token" }),
      expect.any(Function),
    );
  });

  it("asks nothing for an ordinary message", async () => {
    await open({ token: "old-token", name: "Hana" });
    await say("hello");
    expect(sheet()).toBeNull();
    expect(sent()).toEqual([{ content: "hello" }]);
  });
});
