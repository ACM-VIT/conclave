import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { io } from "socket.io-client";
import { z } from "zod";
import * as Y from "yjs";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";

const web = new URL(process.argv[2] ?? "http://localhost:3000");
const sfu = new URL(process.argv[3] ?? "http://127.0.0.1:3031");
for (const target of [web, sfu]) {
  assert(["localhost", "127.0.0.1"].includes(target.hostname));
}
const roomId = "privacy-" + randomBytes(6).toString("hex");
const people = ["Ada", "Ben", "Cy", "Dee"].map((name, i) => ({
  name,
  email: i < 2 ? name.toLowerCase() + "+call@example.test" : null,
  cookies: new Map(),
  received: [],
}));
const [host, member, guest, visitor] = people;
const sockets = [];
const leaks = new Set();
const contains = (text, email, depth = 0) => {
  if (text.toLowerCase().includes(email)) return true;
  if (depth === 5) return false;
  const decoded = text.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  if (text !== decoded && contains(decoded, email, depth + 1)) return true;
  return Array.from(text.matchAll(/[\w+/-]{12,}={0,2}/g)).some(([value]) =>
    contains(Buffer.from(value, "base64url").toString(), email, depth + 1));
};
for (const text of [host.email, encodeURIComponent(host.email), JSON.stringify(JSON.stringify({ id: host.email })),
  Buffer.from(host.email).toString("base64"), Buffer.from(JSON.stringify({ id: host.email })).toString("base64url")]) {
  assert(contains(text, host.email));
}
function record(person, event, value) {
  const data = JSON.stringify(value, (_key, v) => v instanceof Uint8Array || v?.type === "Buffer"
    ? Buffer.from(v).toString("utf8") : v) ?? "";
  person.received.push({ event, value });
  for (const other of people) {
    if (other !== person && other.email && contains(data, other.email)) {
      leaks.add(person.name + " received " + other.name + " via " + event);
    }
  }
}
async function http(person, path, body) {
  const response = await fetch(new URL(path, web), {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: { "content-type": "application/json", cookie: [...person.cookies].map(([k, v]) => k + "=" + v).join("; ") },
    body: JSON.stringify(body),
  });
  for (const cookie of response.headers.getSetCookie()) {
    const first = cookie.split(";")[0];
    person.cookies.set(first.slice(0, first.indexOf("=")), first.slice(first.indexOf("=") + 1));
  }
  const text = await response.text();
  record(person, path, [Object.fromEntries(response.headers), text]);
  assert(response.ok, path + " HTTP " + response.status);
  return JSON.parse(text);
}
const joinInfo = z.object({ token: z.string(), sfuUrl: z.string() });
async function connect(person, sessionId, create = false) {
  const answer = joinInfo.parse(await http(person, "/api/sfu/join", {
    roomId, sessionId, guestId: "", user: { name: person.name }, createsMeeting: create, isHost: create,
  }));
  assert.equal(new URL(answer.sfuUrl).origin, sfu.origin);
  const socket = io(sfu.origin, { auth: { token: answer.token }, autoConnect: false, transports: ["websocket"], reconnection: false });
  sockets.push(socket);
  socket.onAny((event, ...args) => record(person, event, args));
  await new Promise((resolve, reject) => socket.once("connect", resolve).once("connect_error", reject).connect());
  const send = async (event, ...args) => {
    const result = await socket.timeout(8000).emitWithAck(event, ...args);
    record(person, event + " ack", result);
    assert(!result?.error, event + " " + result?.error);
    return result;
  };
  const join = () => send("joinRoom", { roomId, sessionId });
  const knock = new Promise(resolve => {
    host.socket?.once("userRequestedJoin", resolve);
  });
  const first = await join();
  if (first.status === "waiting") {
    const request = await Promise.race([knock, new Promise(resolve => setTimeout(resolve, 3000).unref())]);
    assert.equal(request?.displayName, person.name);
    await host.send("admitUser", { userId: request.userId });
  }
  const joined = first.status === "waiting" ? await join() : first;
  assert.equal(joined.status, "joined");
  return { socket, send, joined };
}
try {
  for (const person of people) {
    if (person.email) {
      const session = await http(person, "/api/auth/dev-sign-in", { email: person.email, name: person.name });
      assert.equal(session.user.email, person.email);
    }
    Object.assign(person, await connect(person, "tab-" + person.name, person === host));
    await http(person, "/api/sfu/rooms/" + roomId);
  }
  const sent = await member.send("sendChat", { content: "Public" });
  const dm = await host.send("sendChat", { content: "/dm Ben OnlyBen" });
  assert.equal(dm.message.dmTargetUserId, sent.message.userId);
  await guest.send("sendReaction", { emoji: "👍" });
  await member.send("setHandRaised", { raised: true });
  await host.send("admin:getAccessLists");
  await host.send("ai:settings");
  await member.send("transcript:getToken");
  await host.send("game:start", { gameId: "wordle" });
  await member.send("game:getState");
  await host.send("game:end");
  await host.send("apps:open", { appId: "whiteboard" });
  const doc = new Y.Doc();
  const sync = { appId: "whiteboard", syncMessage: Y.encodeStateVector(doc) };
  await member.send("apps:yjs:sync", sync);
  const awareness = new Awareness(doc);
  try {
    const user = { id: sent.message.userId, name: member.name };
    awareness.setLocalStateField("user", user);
    doc.getMap("authors").set("author", user);
    member.socket.emit("apps:awareness", { appId: "whiteboard", awarenessUpdate: encodeAwarenessUpdate(awareness, [doc.clientID]) });
    await member.send("apps:yjs:update", { appId: "whiteboard", update: Y.encodeStateAsUpdate(doc) });
    await member.send("apps:getState");
    await guest.send("apps:yjs:sync", sync);
  } finally {
    awareness.destroy();
    doc.destroy();
  }
  await host.send("promoteHost", { userId: sent.message.userId });
  const second = await connect(member, "second-tab");
  const next = await second.send("sendChat", { content: "Second" });
  assert.notEqual(sent.message.userId, next.message.userId);
  assert.equal(sent.message.userId.split("#")[0], next.message.userId.split("#")[0]);
  assert(second.joined.hostUserIds.includes(next.message.userId));
  member.socket.disconnect();
  const again = await connect(member, "tab-Ben");
  assert(again.joined.hostUserIds.includes(sent.message.userId));
  assert(member.received.some(({ event, value }) => event === "chatMessage" && value[0].isDirect));
  assert(!guest.received.some(({ value }) => JSON.stringify(value).includes("OnlyBen")));
  assert(visitor.received.some(({ event }) => event === "reaction"));
  assert(guest.received.some(({ event }) => event === "apps:awareness"));
  for (const p of people) console.log(p.name, p.received.length, [...new Set(p.received.map(x => x.event))].join(", "));
  assert.deepEqual([...leaks], []);
} finally {
  sockets.forEach(socket => socket.disconnect());
  if (leaks.size) console.error([...leaks].join("\n"));
}
