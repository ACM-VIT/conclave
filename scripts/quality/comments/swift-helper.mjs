import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const BINARY = "swift-comment-trivia";
const BUILD = ["build", "-c", "release"];
const FETCHED = ["checkouts", "repositories", "workspace-state.json"];
const SAMPLE = { source: "let a = 1 // x\n", ranges: "[[10,14]]" };
const TURN_LIMIT_MS = 15 * 60_000;
const PARTIAL_LIMIT_MS = 24 * 3_600_000;
const UNUSED_LIMIT_MS = 14 * 24 * 3_600_000;
const TURN = /^building-\d{9}$/;
const OWN_ENTRIES = /^(?:helper-[0-9a-f]{16}|swift-syntax-\d+\.\d+\.\d+)$/;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const unique = () => `${process.pid}.${randomBytes(6).toString("hex")}`;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ageOf = (file) => Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());

const contentsOf = (file) => {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  }
};

const filesUnder = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .flatMap((entry) => {
      const file = path.join(folder, entry.name);
      return entry.isDirectory() ? filesUnder(file) : [file];
    });

const packageFiles = (packageDir) => filesUnder(packageDir).map((file) => path.relative(packageDir, file)).sort();

export const swiftSyntaxVersion = (packageDir) =>
  JSON.parse(readFileSync(path.join(packageDir, "Package.resolved"), "utf8")).pins.find((pin) => pin.identity === "swift-syntax").state.version;

export const helperKey = (packageDir, toolchain) =>
  sha256(
    JSON.stringify([
      BUILD,
      toolchain,
      process.platform,
      process.arch,
      packageFiles(packageDir).map((file) => [file, sha256(readFileSync(path.join(packageDir, file)))]),
    ]),
  ).slice(0, 16);

const publishedIn = (folder) => {
  const binary = path.join(folder, BINARY);
  const contents = contentsOf(binary);
  const recorded = contentsOf(path.join(folder, "sha256"))?.toString().trim();
  return contents !== undefined && recorded === sha256(contents) ? binary : undefined;
};

const markUsed = (folder) => {
  const now = new Date();
  try {
    utimesSync(folder, now, now);
  } catch (error) {
    return error.code !== "ENOENT";
  }
  return true;
};

const reuse = (folder) => (markUsed(folder) ? publishedIn(folder) : undefined);

const publish = (built, folder) => {
  const staged = `${folder}.${unique()}.partial`;
  try {
    mkdirSync(staged);
    const binary = path.join(staged, BINARY);
    copyFileSync(built, binary, constants.COPYFILE_FICLONE);
    const trial = spawnSync(binary, [], { input: SAMPLE.source, encoding: "utf8" });
    if (trial.status !== 0 || trial.stdout !== SAMPLE.ranges) {
      return { error: `the new parser misread a sample (${trial.error?.message ?? trial.signal ?? `exit ${trial.status}`}): ${trial.stdout}${trial.stderr}` };
    }
    writeFileSync(path.join(staged, "sha256"), `${sha256(readFileSync(binary))}\n`);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        renameSync(staged, folder);
        break;
      } catch (error) {
        if (!["EEXIST", "ENOTEMPTY", "ENOTDIR", "EPERM"].includes(error.code)) throw error;
        if (publishedIn(folder)) break;
        rmSync(folder, { recursive: true, force: true });
      }
    }
    const binaryInPlace = publishedIn(folder);
    return binaryInPlace ? { binary: binaryInPlace } : { error: `the parser was not published at ${folder}` };
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
};

const swift = (args) => {
  const result = spawnSync("swift", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status === 0) return undefined;
  const ending = result.error?.message ?? `swift ${args[0]} ended with ${result.signal ?? `exit ${result.status}`}`;
  return `${ending}\n${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
};

const build = ({ packageDir, fetched, folder }) => {
  const scratch = path.join(path.dirname(folder), `build-${unique()}.partial`);
  try {
    mkdirSync(scratch, { recursive: true });
    for (const entry of FETCHED) {
      cpSync(path.join(fetched, entry), path.join(scratch, entry), { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
    }
    const failure = swift([...BUILD, "--package-path", packageDir, "--scratch-path", scratch]);
    return failure === undefined ? publish(path.join(scratch, "release", BINARY), folder) : { error: failure };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

const isRunning = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

const turnsIn = (cacheDir) => readdirSync(cacheDir).filter((entry) => TURN.test(entry)).sort();

const holderOf = (file) => {
  const pid = Number(contentsOf(file)?.toString());
  return pid > 0 && pid !== process.pid && isRunning(pid) && ageOf(file) <= TURN_LIMIT_MS ? pid : undefined;
};

const takeTurn = (cacheDir) => {
  const staged = path.join(cacheDir, `turn-${unique()}.partial`);
  writeFileSync(staged, String(process.pid));
  let announced = false;
  try {
    for (;;) {
      const last = turnsIn(cacheDir).at(-1);
      const holder = last && holderOf(path.join(cacheDir, last));
      if (holder) {
        if (!announced) console.error(`comment tools: waiting for process ${holder} to build the Swift comment parser`);
        announced = true;
        pause(250);
        continue;
      }
      const next = `building-${String(Number(last?.slice(9) ?? 0) + 1).padStart(9, "0")}`;
      const turn = path.join(cacheDir, next);
      markUsed(staged);
      try {
        linkSync(staged, turn);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        continue;
      }
      const turns = turnsIn(cacheDir);
      if (turns.at(-1) !== next) {
        rmSync(turn, { force: true });
        continue;
      }
      for (const earlier of turns.slice(0, -1)) rmSync(path.join(cacheDir, earlier), { force: true });
      return turn;
    }
  } finally {
    rmSync(staged, { force: true });
  }
};

const endTurn = (turn) => {
  if (existsSync(turn)) writeFileSync(turn, "done");
};

const removeUnused = (cacheDir, keep) => {
  for (const entry of readdirSync(cacheDir)) {
    const file = path.join(cacheDir, entry);
    if (keep.includes(file)) continue;
    const limit = entry.endsWith(".partial") ? PARTIAL_LIMIT_MS : OWN_ENTRIES.test(entry) ? UNUSED_LIMIT_MS : Infinity;
    if (ageOf(file) <= limit) continue;
    const discarded = path.join(cacheDir, `${unique()}.partial`);
    try {
      renameSync(file, discarded);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    rmSync(discarded, { recursive: true, force: true });
  }
};

const foldersFor = ({ packageDir, cacheDir, toolchain }) => ({
  folder: path.join(cacheDir, `helper-${helperKey(packageDir, toolchain)}`),
  fetched: path.join(cacheDir, `swift-syntax-${swiftSyntaxVersion(packageDir)}`),
});

const isFetched = (fetched) => FETCHED.every((entry) => existsSync(path.join(fetched, entry))) && existsSync(path.join(fetched, "checkouts", "swift-syntax"));

export const swiftHelperIsReady = (options) => {
  const { folder, fetched } = foldersFor(options);
  return publishedIn(folder) !== undefined || isFetched(fetched);
};

export const swiftHelper = ({ packageDir, cacheDir, toolchain, fetch = false }) => {
  const { folder, fetched } = foldersFor({ packageDir, cacheDir, toolchain });
  markUsed(fetched);
  const ready = reuse(folder);
  if (ready) return { binary: ready };
  if (!fetch && !isFetched(fetched)) return { missing: fetched };
  mkdirSync(cacheDir, { recursive: true });
  const turn = takeTurn(cacheDir);
  try {
    const built = reuse(folder);
    if (built) return { binary: built };
    if (fetch) {
      const failure = swift(["package", "--package-path", packageDir, "--scratch-path", fetched, "resolve"]);
      if (failure !== undefined) return { error: failure };
    } else if (!isFetched(fetched)) {
      return { missing: fetched };
    }
    const result = build({ packageDir, fetched, folder });
    if (result.binary) removeUnused(cacheDir, [folder, fetched]);
    return result;
  } finally {
    endTurn(turn);
  }
};
