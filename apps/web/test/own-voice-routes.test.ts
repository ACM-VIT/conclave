import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVoiceToken, verifyVoiceToken, voiceOwnerId } from "../src/lib/tts-voice";

const owner = { id: "user-1", name: "Hana", email: "hana@example.com" };
const signedIn = vi.hoisted(() => ({ user: null as null | object }));
vi.mock("@/lib/sfu-user-auth", () => ({
  requireSfuSessionUser: async () =>
    signedIn.user
      ? { ok: true, user: signedIn.user }
      : { ok: false, status: 401, error: "Sign in" },
}));
vi.mock("@/lib/tts-voice", () => import("../src/lib/tts-voice"));
vi.mock("@/lib/room-ai-access", () => import("../src/lib/room-ai-access"));

const { POST: agree } = await import("../src/app/api/tts/voices/agree/route");
const { POST: speech } = await import("../src/app/api/tts/speech/route");

const post = (body: unknown) =>
  new Request("https://conclave.example/api/tts", { method: "POST", body: JSON.stringify(body) });
const voiceToken = (agreedCompanies: "elevenlabs"[] = []) =>
  createVoiceToken({
    voiceId: "voice-1",
    voiceName: "Hana · Conclave",
    ownerId: voiceOwnerId(owner.email),
    agreedCompanies,
  });
const refusal = { code: "ai_consent_required", companies: ["elevenlabs"] };
const elevenLabs = vi.fn(async (..._call: unknown[]) => new Response(new Uint8Array([1, 2, 3])));

beforeEach(() => {
  signedIn.user = owner;
  elevenLabs.mockClear();
  vi.stubGlobal("fetch", elevenLabs);
  vi.stubEnv("TTS_VOICE_TOKEN_SECRET", "fixture-speech-secret-with-enough-entropy");
  vi.stubEnv("ELEVENLABS_API_KEY", "fixture");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("reading a message aloud with a copied voice", () => {
  it("sends ElevenLabs nothing until the owner of the voice agreed", async () => {
    const refused = await speech(post({ token: await voiceToken(), text: "Hello" }));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(refusal);
    expect(elevenLabs).not.toHaveBeenCalled();

    const read = await speech(post({ token: await voiceToken(["elevenlabs"]), text: "Hello" }));
    expect(read.status).toBe(200);
    expect(elevenLabs).toHaveBeenCalledTimes(1);
  });
});

describe("agreeing to a voice made earlier", () => {
  it("gives the owner a token for the same voice that can be read aloud", async () => {
    const response = await agree(
      post({ token: await voiceToken(), agreedCompanies: ["elevenlabs"] }),
    );
    expect(response.status).toBe(200);
    const { token, ...rest } = await response.json();
    expect(rest).toEqual({ name: "Hana · Conclave", agreedCompanies: ["elevenlabs"] });
    expect(await verifyVoiceToken(token)).toMatchObject({
      voiceId: "voice-1",
      ownerId: voiceOwnerId(owner.email),
      agreedCompanies: ["elevenlabs"],
    });
    expect(elevenLabs).not.toHaveBeenCalled();
  });

  it.each([undefined, [], ["openai"]])("refuses a list of %j", async (agreedCompanies) => {
    const response = await agree(post({ token: await voiceToken(), agreedCompanies }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(refusal);
  });

  it("refuses everybody but the owner, and a token that is not ours", async () => {
    const token = await voiceToken();
    signedIn.user = { ...owner, id: "user-2", email: "sam@example.com" };
    expect((await agree(post({ token, agreedCompanies: ["elevenlabs"] }))).status).toBe(403);
    signedIn.user = null;
    expect((await agree(post({ token, agreedCompanies: ["elevenlabs"] }))).status).toBe(401);
    signedIn.user = owner;
    expect((await agree(post({ token: "nonsense", agreedCompanies: ["elevenlabs"] }))).status).toBe(400);
  });
});
