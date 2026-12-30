import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { AI_CONSENT_COMPANIES } from "@conclave/meeting-core/ai-consent";
import type { TranscriptSegment, TranscriptSegmentDelta } from "@conclave/meeting-core/transcript-types";
import jwt from "jsonwebtoken";
import { startStandInProvider, type HeardRoom } from "./live-notes/stand-in-provider.js";
import { FRAME_MS, frameAudio, voiceOf, type Sentence, type Voice } from "./live-notes/voices.js";

type Relays = typeof import("../server/transcript/sfuTranscriptRelay.js");
type RelayRoom = ConstructorParameters<Relays["SfuTranscriptRelay"]>[0]["room"];
type LineMessage = { at: number; bytes: number; isFinal: boolean; itemId: string; userId: string; text: string; sequence: number };

const here = path.dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({
  options: {
    repo: { type: "string", default: path.resolve(here, "../../..") },
    label: { type: "string", default: "this checkout" },
    cases: { type: "string" },
    providers: { type: "string", default: "openai,sarvam" },
    out: { type: "string" },
    verbose: { type: "boolean", default: false },
  },
});
const repo = path.resolve(values.repo);
const SECRET = randomUUID();
const TAIL_MS = 4_000;
const MODELS: Record<string, string> = { openai: "gpt-live-transcribe", sarvam: "saaras:v3" };
const NAMES = ["Ada", "Bo", "Cy", "Dee", "Eli", "Fay", "Gus", "Hal", "Ivy", "Jo", "Kit"];

const talk = (id: number, sentences: Sentence[]): Voice => voiceOf(id, NAMES[id - 1], sentences);
const steady = (id: number, startMs: number, untilMs: number): Voice =>
  talk(
    id,
    Array.from({ length: Math.floor((untilMs - startMs) / 3_600) }, (_, index) => ({
      atMs: startMs + index * 3_600,
      words: 8,
    })),
  );

const CASES: Record<string, () => Voice[]> = {
  "one speaker": () => [
    talk(1, [
      { atMs: 500, words: 9 },
      { atMs: 4_500, words: 6 },
      { atMs: 7_500, words: 14 },
    ]),
  ],
  "quick turns": () =>
    [1, 2].map((id) =>
      talk(
        id,
        Array.from({ length: 4 }, (_, index) => ({ atMs: 500 + (index * 2 + id - 1) * 1_460, words: 4 })),
      ),
    ),
  "two at once": () => [steady(1, 500, 11_400), steady(2, 900, 11_800)],
  "three at once": () => [steady(1, 500, 11_400), steady(2, 900, 11_800), steady(3, 1_300, 12_200)],
  "short yes over a long talker": () => [
    talk(1, [{ atMs: 500, words: 30 }]),
    talk(
      2,
      [2_000, 4_700, 7_600].map((atMs) => ({ atMs, words: 1, wordMs: 320 })),
    ),
  ],
  "second person talks for 14 s": () => [
    talk(1, [{ atMs: 500, words: 4 }]),
    talk(2, [{ atMs: 2_500, words: 41 }]),
  ],
  "eleven at once": () => NAMES.map((_, index) => steady(index + 1, 500 + index * 100, 7_800 + index * 100)),
};

const freePort = async (): Promise<number> => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
};

const startWorker = async (provider: { openAiUrl: string; sarvamUrl: string }, state: string) => {
  const port = await freePort();
  const inspectorPort = await freePort();
  const vars = {
    TRANSCRIPT_TOKEN_SECRET: SECRET,
    OPENAI_REALTIME_URL: provider.openAiUrl,
    SARVAM_STT_WS_URL: provider.sarvamUrl,
    OPENAI_BASE_URL: provider.openAiUrl,
    OPENAI_RESPONSES_URL: provider.openAiUrl,
    CONCLAVE_AI_SETTINGS: JSON.stringify({ minutes: { enabled: false }, questions: { enabled: false } }),
  };
  const child = spawn(
    process.execPath,
    [
      path.join(repo, "node_modules/wrangler/bin/wrangler.js"),
      "dev",
      ...["--config", "wrangler.transcript.jsonc", "--ip", "127.0.0.1"],
      ...["--port", String(port), "--inspector-port", String(inspectorPort), "--persist-to", state],
      ...["--log-level", values.verbose ? "log" : "warn", "--show-interactive-dev-session=false"],
      ...Object.entries(vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]),
    ],
    {
      cwd: path.join(repo, "apps/web"),
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", CLOUDFLARE_INCLUDE_PROCESS_ENV: "false" },
      stdio: ["ignore", values.verbose ? "inherit" : "ignore", "inherit"],
    },
  );
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), sleep(5_000)]);
  };
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`The worker stopped with code ${child.exitCode}.`);
    const isUp = await fetch(url).then(
      () => true,
      () => false,
    );
    if (isUp) return { url, stop };
    await sleep(250);
  }
  await stop();
  throw new Error("The worker did not start in a minute.");
};

const tokenFor = (roomId: string, relayAudio: boolean): string =>
  jwt.sign(
    {
      userId: relayAudio ? "relay" : "host",
      displayName: relayAudio ? "Relay" : "Host",
      roomId,
      clientId: "conclave",
      channelId: `conclave:${roomId}`,
      capabilities: { start: true, takeover: true, stop: true, ask: true, relayAudio },
    },
    SECRET,
    { audience: "conclave-transcript-worker", expiresIn: "10m" },
  );

const openViewer = async (workerUrl: string, roomId: string, start: object) => {
  const socket = new WebSocket(
    `${workerUrl.replace("http", "ws")}/rooms/${roomId}/ws?token=${tokenFor(roomId, false)}`,
  );
  const lines: LineMessage[] = [];
  const errors: string[] = [];
  let live: () => void = () => {};
  const isLive = new Promise<void>((resolve) => {
    live = resolve;
  });
  socket.addEventListener("message", ({ data }) => {
    const raw = String(data);
    const message = JSON.parse(raw) as {
      type: string;
      message?: string;
      session?: { status: string; error?: string | null };
      delta?: TranscriptSegmentDelta;
      segment?: TranscriptSegment;
    };
    const seen = { at: performance.now(), bytes: raw.length };
    if (message.type === "session.state" && message.session?.status === "live") live();
    if (message.type === "error") errors.push(message.message ?? "unknown error");
    if (message.session?.error) errors.push(message.session.error);
    if (message.delta) {
      const { itemId, sequence, speaker, text } = message.delta;
      lines.push({ ...seen, isFinal: false, itemId, sequence, text, userId: speaker.userId });
    }
    if (message.segment) {
      const { itemId, sequence, speakerUserId, text } = message.segment;
      lines.push({ ...seen, isFinal: true, itemId, sequence, text, userId: speakerUserId });
    }
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", () => reject(new Error("The viewer could not connect.")));
  });
  socket.send(JSON.stringify({ type: "session.start", transportMode: "sfu", agreedCompanies: AI_CONSENT_COMPANIES, ...start }));
  await Promise.race([
    isLive,
    sleep(15_000).then(() => {
      throw new Error(`Notes did not start: ${errors.join(", ") || "no answer"}`);
    }),
  ]);
  return { lines, errors, close: () => socket.close() };
};

const RTP_HEADER = Buffer.from([0x80, 0x6f, ...Array.from({ length: 10 }, () => 0)]);

const roomWithMicrophones = (roomId: string, voices: Voice[]) => {
  const microphones = new Map(
    voices.map((voice) => {
      const consumer = Object.assign(new EventEmitter(), { observer: new EventEmitter(), close: () => {} });
      return [voice.userId, consumer];
    }),
  );
  const room = {
    id: roomId,
    router: {
      closed: false,
      rtpCapabilities: {},
      createDirectTransport: () =>
        Promise.resolve({
          closed: false,
          close: () => {},
          consume: ({ producerId }: { producerId: string }) => Promise.resolve(microphones.get(producerId)),
        }),
    },
    getTranscriptAudioProducerEntries: () =>
      voices.map(({ userId, displayName }) => ({
        producerId: userId,
        userId,
        displayName,
        type: "webcam",
        paused: false,
        producer: { closed: false },
      })),
  } as unknown as RelayRoom;
  const hear = (voice: Voice, frame: number) =>
    microphones.get(voice.userId)?.emit("rtp", Buffer.concat([RTP_HEADER, frameAudio(voice, frame)]));
  return { room, hear };
};

const speak = async (relays: Relays, workerUrl: string, roomId: string, voices: Voice[]) => {
  const { room, hear } = roomWithMicrophones(roomId, voices);
  const relay = new relays.SfuTranscriptRelay({
    room,
    workerUrl,
    workerToken: tokenFor(roomId, true),
    controllerUserId: "host",
    controllerDisplayName: "Host",
    createDecoder: () => ({ decodeTo24kMono: (pcm) => Buffer.from(pcm), close: () => {} }),
  });
  await relay.start();
  const sentAt = new Map<string, number>();
  const startedAt = performance.now();
  const frames = Math.max(...voices.map((voice) => voice.frames)) + 60;
  for (let frame = 0; frame < frames; frame += 1) {
    const due = startedAt + frame * FRAME_MS - performance.now();
    if (due > 0) await sleep(due);
    for (const voice of voices) {
      hear(voice, frame);
      for (const word of voice.words) if (word.toFrame - 1 === frame) sentAt.set(word.text, performance.now());
    }
  }
  await sleep(TAIL_MS);
  relay.close();
  return sentAt;
};

const median = (samples: number[]): number | null => quantile(samples, 0.5);
const quantile = (samples: number[], at: number): number | null => {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((left, right) => left - right);
  return Math.round(sorted[Math.max(0, Math.ceil(at * sorted.length) - 1)]);
};
const round = (value: number): number => Math.round(value * 100) / 100;

const judge = (voices: Voice[], heard: HeardRoom, lines: LineMessage[], sentAt: Map<string, number>) => {
  const tokens = (text: string) => text.split(/\s+/).filter(Boolean);
  const finals = new Map<string, LineMessage>();
  const shownAt = new Map<string, number>();
  const finalAt = new Map<string, number>();
  const places = new Map<string, Set<number>>();
  const lastText = new Map<string, string>();
  let rewrites = 0;
  for (const line of lines) {
    places.set(line.itemId, (places.get(line.itemId) ?? new Set()).add(line.sequence));
    const before = lastText.get(line.itemId) ?? "";
    if (!line.text.startsWith(before)) rewrites += 1;
    lastText.set(line.itemId, line.text);
    if (line.isFinal) finals.set(line.itemId, line);
    for (const token of tokens(line.text)) {
      if (!shownAt.has(token)) shownAt.set(token, line.at);
      if (line.isFinal && !finalAt.has(token)) finalAt.set(token, line.at);
    }
  }
  const shown = Array.from(finals.values());
  const linesWith = (words: string[]) =>
    shown.filter(({ text }) => tokens(text).some((token) => words.includes(token.replace(/~$/, ""))));
  const sentences = voices.flatMap((voice) => voice.sentences.map((words) => ({ voice, words: words.map(({ text }) => text) })));
  const fragments = sentences.map(({ words }) => linesWith(words).length);
  const wrongName = shown.reduce(
    (count, { text, userId }) =>
      count +
      tokens(text).filter((token) => {
        const owner = voices.find(({ displayName }) => token.startsWith(displayName.toLowerCase()) && /^\d/.test(token.slice(displayName.length)));
        return owner !== undefined && owner.userId !== userId;
      }).length,
    0,
  );
  const allWords = voices.flatMap(({ words }) => words.map(({ text }) => text));
  const finalTokens = shown.flatMap(({ text }) => tokens(text));
  const heardFrames = heard.items.flatMap(({ frames }) => frames.map(({ voice, frame }) => `${voice}:${frame}`));
  const heardOnce = new Set(heardFrames);
  const spokenFrames = voices.flatMap((voice) =>
    voice.words.flatMap(({ fromFrame, toFrame }) =>
      Array.from({ length: toFrame - fromFrame }, (_, index) => `${voice.id}:${fromFrame + index}`),
    ),
  );
  const delay = (at: Map<string, number>, word: string) => {
    const shownTime = at.get(word) ?? at.get(`${word}~`);
    const saidTime = sentAt.get(word);
    return shownTime === undefined || saidTime === undefined ? [] : [shownTime - saidTime];
  };
  const firstWords = sentences.map(({ words }) => words[0]);
  const lastWords = sentences.flatMap(({ words }) => words.slice(-1));
  return {
    sentences: sentences.length,
    linesPerSentence: round(fragments.reduce((sum, count) => sum + count, 0) / fragments.length),
    mostLinesForOneSentence: Math.max(...fragments),
    wordsSpoken: allWords.length,
    wordsCutInTwo: new Set(finalTokens.filter((token) => token.endsWith("~")).map((token) => token.slice(0, -1))).size,
    wordsMissing: allWords.filter((word) => !finalTokens.some((token) => token.replace(/~$/, "") === word)).length,
    wordsShownTwice: allWords.filter((word) => finalTokens.filter((token) => token === word).length > 1).length,
    wordsUnderWrongName: wrongName,
    itemsWithTwoVoices: heard.items.filter(({ frames }) => new Set(frames.map(({ voice }) => voice)).size > 1).length,
    speechMsLost: spokenFrames.filter((frame) => !heardOnce.has(frame)).length * FRAME_MS,
    speechMsHeardTwice: (heardFrames.length - heardOnce.size) * FRAME_MS,
    firstWordMsMedian: median(firstWords.flatMap((word) => delay(shownAt, word))),
    firstWordMsWorst: quantile(firstWords.flatMap((word) => delay(shownAt, word)), 1),
    wordMsMedian: median(allWords.flatMap((word) => delay(shownAt, word))),
    wordMsP95: quantile(allWords.flatMap((word) => delay(shownAt, word)), 0.95),
    finalLineMsMedian: median(lastWords.flatMap((word) => delay(finalAt, word))),
    finalLineMsWorst: quantile(lastWords.flatMap((word) => delay(finalAt, word)), 1),
    linesThatMoved: Array.from(places.values()).filter((seen) => seen.size > 1).length,
    linesRewritten: rewrites,
    messagesToEachViewer: lines.length,
    kilobytesToEachViewer: round(lines.reduce((sum, { bytes }) => sum + bytes, 0) / 1_024),
    socketsOpened: heard.sockets,
    mostSocketsAtOnce: heard.mostSockets,
    providerErrors: heard.errors.length,
  };
};

const provider = await startStandInProvider();
const state = await mkdtemp(path.join(tmpdir(), "live-notes-"));
const relays = (await import(
  pathToFileURL(path.join(repo, "packages/sfu/server/transcript/sfuTranscriptRelay.ts")).href
)) as Relays;
const worker = await startWorker(provider, state);
const wanted = values.cases?.split(",") ?? Object.keys(CASES);
try {
  const runs = values.providers.split(",").flatMap((name) => wanted.map((title) => ({ name, title })));
  const results = await Promise.all(
    runs.map(async ({ name, title }) => {
      const roomId = randomUUID();
      const key = `sk-measure-${roomId}`;
      const voices = CASES[title]();
      const heard = provider.room(key, voices);
      const viewer = await openViewer(worker.url, roomId, { apiKey: key, assistantApiKey: key, transcriptModel: MODELS[name] });
      const sentAt = await speak(relays, worker.url, roomId, voices);
      viewer.close();
      if (values.verbose) console.log(name, title, viewer.lines.filter(({ isFinal }) => isFinal).map(({ userId, text }) => `${userId}: ${text}`));
      return { provider: name, case: title, ...judge(voices, heard, viewer.lines, sentAt), workerErrors: viewer.errors.length };
    }),
  );
  for (const name of values.providers.split(",")) {
    const rows = results.filter((result) => result.provider === name);
    const measures = Object.keys(rows[0]).filter((measure) => measure !== "provider" && measure !== "case");
    console.log(`\n${name}, ${values.label}`);
    console.table(
      Object.fromEntries(
        measures.map((measure) => [measure, Object.fromEntries(rows.map((row) => [row.case, row[measure as keyof typeof row]]))]),
      ),
    );
  }
  if (values.out) await writeFile(values.out, `${JSON.stringify({ label: values.label, results }, null, 2)}\n`);
} finally {
  await worker.stop();
  provider.close();
  await rm(state, { recursive: true, force: true });
}
