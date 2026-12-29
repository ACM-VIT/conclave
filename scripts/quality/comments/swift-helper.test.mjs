import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, statSync, utimesSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { helperKey, swiftHelper, swiftHelperIsReady } from "./swift-helper.mjs";

const PACKAGE = fileURLToPath(new URL("./swift-trivia", import.meta.url));
const MODULE = new URL("./swift-helper.mjs", import.meta.url).href;
const DAY_MS = 24 * 3_600_000;

const FAKE_SWIFT = `#!/bin/sh
echo "$@" >> "$RIG/calls.log"
[ "$1" = build ] || exit 0
[ -z "$KILLED" ] || kill -9 $$
while [ $# -gt 0 ]; do
  [ "$1" = --scratch-path ] && scratch=$2
  shift
done
[ -e "$scratch/checkouts/swift-syntax/source" ] || { echo "no sources in $scratch"; exit 1; }
mkdir -p "$scratch/release"
printf '#!/bin/sh\\n' > "$scratch/release/swift-comment-trivia"
chmod +x "$scratch/release/swift-comment-trivia"
sleep "\${BUILD_SECONDS:-0}"
printf 'cat > /dev/null\\nprintf "%s"\\n' "\${PARSED:-[[10,14]]}" >> "$scratch/release/swift-comment-trivia"
`;

const rigFor = (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "swift-helper-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const shared = path.join(root, "cache");
  const cacheDir = path.join(shared, "conclave", "swift-trivia");
  const fetched = path.join(cacheDir, "swift-syntax-604.0.0");
  mkdirSync(path.join(fetched, "checkouts", "swift-syntax"), { recursive: true });
  mkdirSync(path.join(fetched, "repositories"));
  writeFileSync(path.join(fetched, "checkouts", "swift-syntax", "source"), "");
  writeFileSync(path.join(fetched, "workspace-state.json"), "{}");
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "swift"), FAKE_SWIFT, { mode: 0o755 });
  const env = (extra) => ({ ...process.env, RIG: root, PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...extra });
  const checkout = (name) => {
    const packageDir = path.join(root, name);
    cpSync(PACKAGE, packageDir, { recursive: true, filter: (file) => path.basename(file) !== ".build" });
    return packageDir;
  };
  const start = (options, extra = {}) => {
    const script = `import(${JSON.stringify(MODULE)}).then(({ swiftHelper }) => console.log(JSON.stringify(swiftHelper(${JSON.stringify({ cacheDir, toolchain: "Swift 6", ...options })}))))`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: env(extra) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const result = once(child, "close").then(([code]) => {
      assert.equal(code, 0, stderr);
      return { ...JSON.parse(stdout), stderr };
    });
    return { child, result };
  };
  const calls = () => (existsSync(path.join(root, "calls.log")) ? readFileSync(path.join(root, "calls.log"), "utf8").trim().split("\n") : []);
  return { root, shared, env, cacheDir, fetched, checkout, run: (options, extra) => start(options, extra).result, start, builds: () => calls().filter((call) => call.startsWith("build")).length, calls };
};

const parse = async (binary) => {
  const child = spawn(binary, [], { stdio: ["pipe", "pipe", "inherit"] });
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stdin.end("let a = 1 // x\n");
  await once(child, "close");
  return stdout;
};

test("another checkout with the same sources reuses the built parser", async (t) => {
  const rig = rigFor(t);
  const first = await rig.run({ packageDir: rig.checkout("a") });
  const second = await rig.run({ packageDir: rig.checkout("b") });
  assert.equal(first.binary, second.binary);
  assert.equal(await parse(second.binary), "[[10,14]]");
  assert.equal(rig.builds(), 1);
});

test("the key follows the sources, the pinned packages and the toolchain", (t) => {
  const rig = rigFor(t);
  const packageDir = rig.checkout("a");
  const original = helperKey(packageDir, "Swift 6");
  assert.equal(helperKey(rig.checkout("b"), "Swift 6"), original);
  assert.notEqual(helperKey(packageDir, "Swift 7"), original);
  for (const file of ["Package.swift", "Package.resolved", "Sources/swift-comment-trivia/main.swift"]) {
    const changed = rig.checkout(`changed-${path.basename(file)}`);
    writeFileSync(path.join(changed, file), `${readFileSync(path.join(changed, file), "utf8")}\n`);
    assert.notEqual(helperKey(changed, "Swift 6"), original, file);
  }
});

test("processes that start together on a cold cache share one build", async (t) => {
  const rig = rigFor(t);
  const results = await Promise.all(["a", "b", "c", "d"].map((name) => rig.run({ packageDir: rig.checkout(name) }, { BUILD_SECONDS: "1" })));
  assert.equal(new Set(results.map(({ binary }) => binary)).size, 1);
  assert.equal(await parse(results[0].binary), "[[10,14]]");
  assert.equal(rig.builds(), 1);
  assert.ok(results.some(({ stderr }) => /waiting for process \d+ to build/.test(stderr)));
  const turns = readdirSync(rig.cacheDir).filter((entry) => entry.startsWith("building-"));
  assert.equal(turns.length, 1);
  assert.equal(readFileSync(path.join(rig.cacheDir, turns[0]), "utf8"), "done");
});

const replaceWithFile = (folder) => {
  rmSync(folder, { recursive: true });
  writeFileSync(folder, "");
};

test("a damaged parser is rebuilt, never run", async (t) => {
  const rig = rigFor(t);
  const packageDir = rig.checkout("a");
  const { binary } = await rig.run({ packageDir });
  for (const damage of [() => truncateSync(binary, 12), () => writeFileSync(binary, "#!/bin/sh\necho []\n"), () => rmSync(binary), () => rmSync(path.join(path.dirname(binary), "sha256")), () => replaceWithFile(path.dirname(binary))]) {
    const before = rig.builds();
    damage();
    assert.equal(await parse((await rig.run({ packageDir })).binary), "[[10,14]]");
    assert.equal(rig.builds(), before + 1);
  }
});

test("a builder killed mid-build leaves nothing that is used or waited for", async (t) => {
  const rig = rigFor(t);
  const packageDir = rig.checkout("a");
  const building = new Promise((resolve) => {
    const watcher = watch(rig.root, (_, file) => {
      if (file !== "calls.log") return;
      watcher.close();
      resolve();
    });
  });
  const { child, result } = rig.start({ packageDir }, { BUILD_SECONDS: "2" });
  const killed = assert.rejects(result);
  await building;
  child.kill("SIGKILL");
  await once(child, "exit");
  assert.equal(readFileSync(path.join(rig.cacheDir, "building-000000001"), "utf8"), String(child.pid));
  assert.equal(await parse((await rig.run({ packageDir })).binary), "[[10,14]]");
  assert.equal(rig.builds(), 2);
  await killed;
});

test("several processes recovering one dead builder share one build", async (t) => {
  const rig = rigFor(t);
  const gone = spawn("true");
  await once(gone, "close");
  for (let round = 1; round <= 5; round += 1) {
    writeFileSync(path.join(rig.cacheDir, `building-${String(round * 10).padStart(9, "0")}`), String(gone.pid));
    writeFileSync(path.join(rig.cacheDir, `turn-${gone.pid}.${"a".repeat(12)}.partial`), String(gone.pid));
    const toolchain = `Swift ${round}`;
    const packageDir = rig.checkout(`round${round}`);
    const results = await Promise.all(Array.from({ length: 6 }, () => rig.run({ packageDir, toolchain }, { BUILD_SECONDS: "0.2" })));
    assert.equal(new Set(results.map(({ binary }) => binary)).size, 1);
    assert.equal(rig.builds(), round);
  }
  assert.equal(readdirSync(rig.cacheDir).filter((entry) => entry.startsWith("building-")).length, 1);
});

test("a build left inside the package folder is neither read nor part of the key", (t) => {
  const rig = rigFor(t);
  const packageDir = rig.checkout("a");
  const original = helperKey(packageDir, "Swift 6");
  const build = path.join(packageDir, ".build");
  mkdirSync(build, { mode: 0o000 });
  try {
    assert.equal(helperKey(packageDir, "Swift 6"), original);
  } finally {
    chmodSync(build, 0o700);
  }
});

test("a parser removed after it was found is built again", { skip: process.platform === "win32" }, async (t) => {
  const rig = rigFor(t);
  const script = `
    import { rmSync, readdirSync } from "node:fs";
    import path from "node:path";
    const { extractComments } = await import(${JSON.stringify(new URL("./extract.mjs", import.meta.url).href)});
    const texts = () => extractComments("let a = 1 // x\\n", "A.swift").map((comment) => comment.text);
    const first = texts();
    for (const entry of readdirSync(process.env.CACHE)) if (entry.startsWith("helper-")) rmSync(path.join(process.env.CACHE, entry), { recursive: true });
    console.log(JSON.stringify([first, texts()]));
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: rig.env({ CONCLAVE_CACHE_DIR: rig.shared, CACHE: rig.cacheDir }) });
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.pipe(process.stderr);
  await once(child, "close");
  assert.deepEqual(JSON.parse(stdout), [["// x"], ["// x"]]);
  assert.equal(rig.builds(), 2);
});

test("a turn held too long by a live process is taken over", async (t) => {
  const rig = rigFor(t);
  const turn = path.join(rig.cacheDir, "building-000000001");
  writeFileSync(turn, String(process.pid));
  const old = new Date(Date.now() - 16 * 60_000);
  utimesSync(turn, old, old);
  assert.ok((await rig.run({ packageDir: rig.checkout("a") })).binary);
});

test("a check waiting for its turn marks its sources as used, and says so if they are gone", async (t) => {
  const rig = rigFor(t);
  const turn = path.join(rig.cacheDir, "building-000000001");
  writeFileSync(turn, String(process.pid));
  const old = new Date(Date.now() - 15 * DAY_MS);
  utimesSync(rig.fetched, old, old);
  const { child, result } = rig.start({ packageDir: rig.checkout("a") });
  await once(child.stderr, "data");
  assert.ok(Date.now() - statSync(rig.fetched).mtimeMs < DAY_MS);
  rmSync(rig.fetched, { recursive: true });
  writeFileSync(turn, "done");
  assert.equal((await result).missing, rig.fetched);
  assert.equal(rig.builds(), 0);
});

test("processes that waited longer than a turn lasts still build once", async (t) => {
  const rig = rigFor(t);
  const turn = path.join(rig.cacheDir, "building-000000001");
  writeFileSync(turn, String(process.pid));
  const waiting = ["a", "b", "c"].map((name) => rig.start({ packageDir: rig.checkout(name) }, { BUILD_SECONDS: "1" }));
  await Promise.all(waiting.map(({ child }) => once(child.stderr, "data")));
  const old = new Date(Date.now() - 16 * 60_000);
  for (const entry of readdirSync(rig.cacheDir)) if (entry.startsWith("turn-")) utimesSync(path.join(rig.cacheDir, entry), old, old);
  writeFileSync(turn, "done");
  const results = await Promise.all(waiting.map(({ result }) => result));
  assert.equal(new Set(results.map(({ binary }) => binary)).size, 1);
  assert.equal(rig.builds(), 1);
});

test("using a built parser keeps its sources, and either one is enough to be ready", async (t) => {
  const rig = rigFor(t);
  const options = { packageDir: rig.checkout("a"), cacheDir: rig.cacheDir, toolchain: "Swift 6" };
  assert.equal(swiftHelperIsReady(options), true);
  await rig.run(options);
  const old = new Date(Date.now() - 15 * DAY_MS);
  utimesSync(rig.fetched, old, old);
  await rig.run(options);
  assert.ok(Date.now() - statSync(rig.fetched).mtimeMs < DAY_MS);
  rmSync(rig.fetched, { recursive: true });
  assert.equal(swiftHelperIsReady(options), true);
  assert.equal(swiftHelperIsReady({ ...options, toolchain: "Swift 7" }), false);
});

test("a build ended by a signal is reported as an error", async (t) => {
  const rig = rigFor(t);
  const { error } = await rig.run({ packageDir: rig.checkout("a") }, { KILLED: "1" });
  assert.match(error, /swift build ended with SIGKILL/);
});

test("a parser that misreads the sample is not published", async (t) => {
  const rig = rigFor(t);
  const { binary, error } = await rig.run({ packageDir: rig.checkout("a") }, { PARSED: "[]" });
  assert.equal(binary, undefined);
  assert.match(error, /misread a sample/);
  assert.deepEqual(readdirSync(rig.cacheDir), ["building-000000001", "swift-syntax-604.0.0"]);
});

test("a check without fetched sources says so and only a fetch resolves packages", async (t) => {
  const rig = rigFor(t);
  rmSync(path.join(rig.fetched, "checkouts"), { recursive: true });
  const packageDir = rig.checkout("a");
  assert.equal(swiftHelper({ packageDir, cacheDir: rig.cacheDir, toolchain: "Swift 6" }).missing, rig.fetched);
  assert.deepEqual(rig.calls(), []);
  mkdirSync(path.join(rig.fetched, "checkouts", "swift-syntax"), { recursive: true });
  writeFileSync(path.join(rig.fetched, "checkouts", "swift-syntax", "source"), "");
  await rig.run({ packageDir, fetch: true });
  await rig.run({ packageDir, fetch: true });
  assert.deepEqual(rig.calls().map((call) => call.split(" ")[0]), ["package", "build"]);
});

test("a new build removes only its own unused versions", async (t) => {
  const rig = rigFor(t);
  const age = (entry, days) => {
    const file = path.join(rig.cacheDir, entry);
    mkdirSync(file, { recursive: true });
    const at = new Date(Date.now() - days * DAY_MS);
    utimesSync(file, at, at);
  };
  age("helper-0000000000000000", 15);
  age("helper-1111111111111111", 13);
  age("swift-syntax-600.0.0", 15);
  age("swift-syntax-604.0.0", 15);
  age("build-1.partial", 2);
  age("build-2.partial", 0);
  age("notes", 400);
  age("../kotlin-lexer", 400);
  const { binary } = await rig.run({ packageDir: rig.checkout("a") });
  assert.deepEqual(
    readdirSync(rig.cacheDir).sort(),
    [path.basename(path.dirname(binary)), "build-2.partial", "building-000000001", "helper-1111111111111111", "notes", "swift-syntax-604.0.0"].sort(),
  );
  assert.ok(existsSync(path.join(rig.cacheDir, "../kotlin-lexer")));
});
