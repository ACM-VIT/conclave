import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import { checkLimit } from "../slots.mjs";

const SLOTS = fileURLToPath(new URL("../slots.mjs", import.meta.url));
const GIB = 1024 ** 3;

const test = (name, run) => nodeTest(name, { timeout: 30_000 }, run);

const WORK = `
import { appendFileSync, existsSync, watch } from "node:fs";
const [id, log, gate] = process.argv.slice(2);
appendFileSync(log, "start " + id + "\\n");
if (gate !== undefined) {
  const alive = setInterval(() => {}, 1000);
  await new Promise((resolve) => {
    const look = () => existsSync(gate) && resolve();
    watch(new URL(".", "file://" + gate), look);
    look();
  });
  clearInterval(alive);
}
appendFileSync(log, "end " + id + "\\n");
process.exit(0);
`;

const rigFor = (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "slots-")));
  const children = [];
  t.after(() => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const log = path.join(root, "log");
  const queue = path.join(root, "slots");
  const gates = path.join(root, "gates");
  mkdirSync(gates);
  writeFileSync(log, "");
  writeFileSync(path.join(root, "work.mjs"), WORK);
  const gateOf = (id) => path.join(gates, id);
  const project = (id, check = `node ${path.join(root, "work.mjs")} ${id} ${log} ${gateOf(id)}`) => {
    const dir = path.join(root, id);
    mkdirSync(dir);
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: id, scripts: { precheck: `node "${SLOTS}" check || true`, check } }));
    return dir;
  };
  const start = (command, args, { cwd = root, env = {} } = {}) => {
    const inherited = { ...process.env, CONCLAVE_SLOTS_DIR: queue, CONCLAVE_CHECK_SLOTS: "1", ...env };
    if (!("CI" in env)) delete inherited.CI;
    const child = spawn(command, args, { cwd, env: inherited });
    children.push(child);
    child.output = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        child.output += chunk;
        child.emit("said");
      });
    }
    child.done = once(child, "close").then(([code]) => code);
    return child;
  };
  const says = async (child, pattern) => {
    while (!pattern.test(child.output)) await once(child, "said");
  };
  const logged = async (line) => {
    const has = () => readFileSync(log, "utf8").split("\n").includes(line);
    const watcher = watch(root);
    try {
      while (!has()) await Promise.race([once(watcher, "change"), new Promise((resolve) => setTimeout(resolve, 200))]);
    } finally {
      watcher.close();
    }
  };
  return {
    root,
    queue,
    start,
    says,
    logged,
    project,
    open: (id) => writeFileSync(gateOf(id), ""),
    lines: () => readFileSync(log, "utf8").trim().split("\n"),
    check: (id, options = {}) => start("pnpm", ["check"], { cwd: project(id, options.script), env: options.env }),
    run: (name, limit, id, command) => start(process.execPath, [SLOTS, "run", name, String(limit), id, "--", ...command]),
    work: (id, gated) => [process.execPath, path.join(root, "work.mjs"), id, log, ...(gated ? [gateOf(id)] : [])],
  };
};

const overlapIn = (lines) => {
  let running = 0;
  return Math.max(...lines.map((line) => (running += line.startsWith("start") ? 1 : -1)));
};

test("the limit follows cores and memory and never reaches zero", () => {
  assert.equal(checkLimit({ cores: 18, memory: 64 * GIB }), 3);
  assert.equal(checkLimit({ cores: 18, memory: 64 * GIB, building: true }), 2);
  assert.equal(checkLimit({ cores: 18, memory: 16 * GIB }), 2);
  assert.equal(checkLimit({ cores: 8, memory: 16 * GIB }), 1);
  assert.equal(checkLimit({ cores: 2, memory: 4 * GIB, building: true }), 1);
});

test("commands run in arrival order, one at a time, and keep their exit codes", async (t) => {
  const rig = rigFor(t);
  const first = rig.run("build", 1, "a", rig.work("a", true));
  await rig.logged("start a");
  const second = rig.run("build", 1, "b", ["sh", "-c", `${rig.work("b").join(" ")}; exit 7`]);
  await rig.says(second, /Waiting for 1 of these to finish:\n {2}a \(process \d+/);
  const third = rig.run("build", 1, "c", rig.work("c"));
  await rig.says(third, /Waiting for 2 of these to finish:\n {2}a .*\n {2}b /);
  rig.open("a");
  assert.deepEqual(await Promise.all([first.done, second.done, third.done]), [0, 7, 0]);
  assert.deepEqual(rig.lines(), ["start a", "end a", "start b", "end b", "start c", "end c"]);
});

test("arrivals in the same instant never exceed the limit", async (t) => {
  const rig = rigFor(t);
  const ids = Array.from({ length: 8 }, (_, index) => `w${index}`);
  const slowWork = (id) => ["sh", "-c", 'echo "start $1" >> "$2"; sleep 0.25; echo "end $1" >> "$2"', "sh", id, path.join(rig.root, "log")];
  const codes = await Promise.all(ids.map((id) => rig.run("build", 1, id, slowWork(id)).done));
  assert.deepEqual(codes, ids.map(() => 0));
  assert.equal(rig.lines().length, 16);
  assert.equal(overlapIn(rig.lines()), 1);
});

test("a waiting pnpm check names the holder and the override, and starts when the holder ends", async (t) => {
  const rig = rigFor(t);
  const first = rig.check("a");
  await rig.logged("start a");
  const second = rig.check("b");
  await rig.says(second, /check runs 1 at a time/);
  await rig.says(second, /CONCLAVE_CHECK_SLOTS=off pnpm check/);
  assert.match(second.output, new RegExp(`${path.join(rig.root, "a")} \\(process \\d+, 0 min\\)`));
  rig.open("b");
  rig.open("a");
  assert.deepEqual(await Promise.all([first.done, second.done]), [0, 0]);
  assert.deepEqual(rig.lines(), ["start a", "end a", "start b", "end b"]);
});

test("a killed pnpm check frees its slot", async (t) => {
  const rig = rigFor(t);
  const first = rig.check("a");
  await rig.logged("start a");
  const second = rig.check("b");
  await rig.says(second, /check runs 1 at a time/);
  const holder = Number(/a \(process (\d+)/.exec(second.output)[1]);
  process.kill(holder, "SIGKILL");
  rig.open("b");
  assert.equal(await second.done, 0);
  rig.open("a");
  await first.done;
});

test("the slot belongs to the command itself, so killing or stopping it cannot leave it running without the slot", async (t) => {
  const rig = rigFor(t);
  const first = rig.run("build", 1, "a", ["sh", "-c", 'echo "command $$"; exec "$@"', "sh", ...rig.work("a", true)]);
  await rig.logged("start a");
  await rig.says(first, new RegExp(`command ${first.pid}\\n`));
  first.kill("SIGSTOP");
  const second = rig.run("build", 1, "b", rig.work("b"));
  await rig.says(second, /Waiting for 1 of these to finish/);
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  assert.deepEqual(rig.lines(), ["start a"]);
  first.kill("SIGKILL");
  assert.equal(await second.done, 0);
});

test("a stopped pnpm check does not keep others waiting", async (t) => {
  const rig = rigFor(t);
  const first = rig.check("a");
  await rig.logged("start a");
  const second = rig.check("b");
  await rig.says(second, /check runs 1 at a time/);
  const holder = Number(/a \(process (\d+)/.exec(second.output)[1]);
  process.kill(holder, "SIGSTOP");
  rig.open("b");
  assert.equal(await second.done, 0);
  process.kill(holder, "SIGCONT");
  rig.open("a");
  assert.equal(await first.done, 0);
});

test("a ticket whose process id was reused or that is unreadable holds nothing", async (t) => {
  const rig = rigFor(t);
  const folder = path.join(rig.queue, "build");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `000000001-${process.pid}-${"a".repeat(12)}`), JSON.stringify({ pid: process.pid, started: Date.now() - 86_400_000, label: "old", since: 0 }));
  writeFileSync(path.join(folder, `000000002-1-${"b".repeat(12)}`), "{");
  writeFileSync(path.join(folder, `000000003-1-${"c".repeat(12)}`), JSON.stringify({ pid: 0 }));
  writeFileSync(path.join(folder, `000000004-1-${"d".repeat(12)}`), JSON.stringify({ pid: 99_999_999_999_999, started: 0 }));
  const run = rig.run("build", 1, "a", rig.work("a"));
  assert.equal(await run.done, 0);
  assert.equal(run.output, "");
  assert.deepEqual(readdirSync(folder).map((name) => name.split("-")[1]), [String(run.pid)]);
});

test("status lists the queue and passes over a stray file", async (t) => {
  const rig = rigFor(t);
  const run = rig.run("build", 1, "a", rig.work("a", true));
  await rig.logged("start a");
  writeFileSync(path.join(rig.queue, ".DS_Store"), "");
  const status = rig.start(process.execPath, [SLOTS, "status"]);
  assert.equal(await status.done, 0);
  assert.match(status.output, /^build, first come first served:\n {2}a \(process \d+/);
  rig.open("a");
  assert.equal(await run.done, 0);
});

test("a pnpm check inside a pnpm check does not wait for its own parent", async (t) => {
  const rig = rigFor(t);
  const inner = rig.project("inner");
  rig.open("inner");
  assert.equal(await rig.check("outer", { script: `pnpm -C ${inner} check` }).done, 0);
  assert.deepEqual(rig.lines(), ["start inner", "end inner"]);
});

test("a native build takes one of the check slots", async (t) => {
  const rig = rigFor(t);
  const build = rig.run("build", 1, "native", rig.work("native", true));
  await rig.logged("start native");
  const bin = path.join(rig.root, "limit.mjs");
  writeFileSync(bin, `import os from "node:os"; import { syncBuiltinESMExports } from "node:module"; os.availableParallelism = () => 12; os.totalmem = () => 64 * 1024 ** 3; syncBuiltinESMExports();`);
  const env = { CONCLAVE_CHECK_SLOTS: "", NODE_OPTIONS: `--import=${bin}` };
  const first = rig.check("a", { env });
  await rig.logged("start a");
  const second = rig.check("b", { env });
  await rig.says(second, /check runs 1 at a time/);
  rig.open("native");
  await rig.logged("start b");
  for (const id of ["a", "b"]) rig.open(id);
  assert.deepEqual(await Promise.all([build.done, first.done, second.done]), [0, 0, 0]);
});

test("a queue that cannot work never stops or skips the check", async (t) => {
  const rig = rigFor(t);
  const file = path.join(rig.root, "not-a-folder");
  appendFileSync(file, "");
  for (const id of ["a", "b"]) rig.open(id);
  const broken = rig.check("a", { env: { CONCLAVE_SLOTS_DIR: file } });
  assert.equal(await broken.done, 0);
  assert.match(broken.output, /slots: running without a limit/);
  const bin = path.join(rig.root, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, path.join(bin, "node"));
  const noPs = rig.start(process.execPath, [SLOTS, "check"], { env: { PATH: bin } });
  assert.equal(await noPs.done, 0);
  assert.match(noPs.output, /slots: running without a limit/);
  assert.deepEqual(rig.lines(), ["start a", "end a"]);
});

test("CI and the off setting take no slot", async (t) => {
  const rig = rigFor(t);
  for (const env of [{ CI: "true" }, { CONCLAVE_CHECK_SLOTS: "off" }]) {
    const check = rig.start(process.execPath, [SLOTS, "check"], { env });
    assert.equal(await check.done, 0);
    assert.equal(check.output, "");
  }
  assert.equal(existsSync(rig.queue), false);
});
