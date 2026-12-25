import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";

export class CommentParserError extends Error {}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const requireHere = createRequire(import.meta.url);

const fail = (file, reason) => {
  throw new CommentParserError(`cannot read the comments in ${file}: ${reason}`);
};

const cacheRoot = () =>
  process.env.CONCLAVE_CACHE_DIR ||
  process.env.XDG_CACHE_HOME ||
  (process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches") : path.join(os.homedir(), ".cache"));

const toolCache = (...parts) => path.join(cacheRoot(), "conclave", ...parts);

const utf8IndexMapper = (text) => {
  const buffer = Buffer.from(text, "utf8");
  return (byteOffset) => buffer.subarray(0, byteOffset).toString("utf8").length;
};

export const toolWorks = (command, args = ["--version"]) => {
  const probe = spawnSync(command, args, { encoding: "utf8" });
  if (probe.error) return { ok: false, reason: `\`${command}\` is not on PATH` };
  if (probe.status !== 0) {
    const detail = (probe.stderr || probe.stdout || "").trim().split("\n")[0];
    return { ok: false, reason: `\`${command} ${args.join(" ")}\` exited with ${probe.status}${detail ? ` (${detail})` : ""}` };
  }
  return { ok: true };
};

const scanScript = (text, file) => {
  const source = text.replace(/^#!([^\n]*)/, "//$1");
  const lang = /\.[cm]?jsx?$/.test(file) ? { lang: "jsx" } : {};
  const { comments, errors } = parseSync(file, source, { sourceType: "module", ...lang });
  if (errors.length > 0) fail(file, `oxc-parser could not parse it: ${errors[0].message}`);
  return comments.map((comment) => [comment.start, comment.end]);
};

let cssTokenizer;

const scanCss = (text, file) => {
  try {
    cssTokenizer ??= requireHere("@csstools/css-tokenizer");
  } catch (error) {
    fail(file, `the @csstools/css-tokenizer dev dependency is missing, run pnpm install (${error.message})`);
  }
  const { tokenize, TokenType } = cssTokenizer;
  return tokenize({ css: text })
    .filter((token) => token[0] === TokenType.Comment)
    .map((token) => [token[2], token[3] + 1]);
};

let shellParser;

const scanShell = (text, file) => {
  try {
    shellParser ??= requireHere("sh-syntax/sync").parse;
  } catch (error) {
    fail(file, `the sh-syntax dev dependency is missing, run pnpm install (${error.message})`);
  }
  let tree;
  try {
    tree = shellParser(text, { keepComments: true });
  } catch (error) {
    fail(file, `sh-syntax could not parse it: ${error instanceof Error ? error.message : String(error)}`);
  }
  const toIndex = utf8IndexMapper(text);
  const comments = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node.type === "Comment") {
      const start = toIndex(node.hash.offset);
      comments.push([start, start + 1 + node.text.length]);
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(tree);
  return comments.sort((a, b) => a[0] - b[0]);
};

const PYTHON_TOKENIZE = `
import io, json, sys, tokenize
text = sys.stdin.read()
if sys.version_info < (3, 12):
    print(json.dumps({"error": "Python 3.12 or newer is required to read Python comments (PEP 701 f-strings); found " + sys.version.split()[0]}))
    sys.exit(0)
lines = io.StringIO(text, newline="").readlines()
starts = [0]
for line in lines:
    starts.append(starts[-1] + len(line.encode("utf-16-le")) // 2)
def offset(row, col):
    if row > len(lines):
        return starts[-1]
    return starts[row - 1] + len(lines[row - 1][:col].encode("utf-16-le")) // 2
try:
    found = [[offset(*t.start), offset(*t.end)] for t in tokenize.generate_tokens(io.StringIO(text, newline="").readline) if t.type == tokenize.COMMENT]
except (tokenize.TokenError, SyntaxError) as error:
    print(json.dumps({"error": "tokenize could not read it: " + str(error)}))
else:
    print(json.dumps({"comments": found}))
`;

const scanPython = (text, file) => {
  const result = spawnSync("python3", ["-I", "-c", PYTHON_TOKENIZE], { input: text, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) fail(file, "python3 3.12 or newer is required, and `python3` is not on PATH");
  if (result.status !== 0) fail(file, `python3 exited with ${result.status} (${(result.stderr ?? "").trim().split("\n").at(-1)})`);
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    fail(file, `python3 printed something other than the tokenizer result: ${result.stdout.slice(0, 120)}`);
  }
  if (parsed.error) fail(file, parsed.error);
  return parsed.comments;
};

const SWIFT_TRIVIA_PACKAGE = path.join(HERE, "swift-trivia");

const swiftSyntaxVersion = () =>
  JSON.parse(readFileSync(path.join(SWIFT_TRIVIA_PACKAGE, "Package.resolved"), "utf8")).pins.find(
    (pin) => pin.identity === "swift-syntax",
  ).state.version;

export const swiftTriviaScratchPath = () => toolCache("swift-trivia", `swift-syntax-${swiftSyntaxVersion()}`);

let swiftTriviaBinary;

const NEVER_DOWNLOADS = "run `pnpm comments:tools` once to fetch it; the comment check never downloads anything";

const SWIFT_BUILD_FLAGS = ["-c", "release"];

const digestOf = (data) => createHash("sha256").update(data).digest("hex");

const swiftToolchain = () => {
  const found = (process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, "swift")).find((file) => existsSync(file));
  if (!found) return undefined;
  const compiler = path.join(path.dirname(realpathSync(found)), "swift-frontend");
  if (existsSync(compiler)) {
    const file = realpathSync(compiler);
    const { size, mtimeMs } = statSync(file);
    return { file, size, mtimeMs };
  }
  const probe = spawnSync(found, ["--version"], { encoding: "utf8" });
  return probe.status === 0 && probe.stdout ? { version: probe.stdout } : undefined;
};

const packageFiles = (root) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
    .filter((file) => /^(Package\.|Sources\/)/.test(file))
    .sort()
    .map((file) => [file, sha256Of(path.join(root, file))]);

const swiftTriviaFiles = (scratch) => ({
  binary: path.join(scratch, "release", "swift-comment-trivia"),
  stampFile: path.join(scratch, "swift-comment-trivia.stamp"),
});

const swiftTriviaStamp = (binary, root) => {
  const toolchain = swiftToolchain();
  if (!toolchain || !existsSync(binary)) return undefined;
  return digestOf(JSON.stringify([packageFiles(root), SWIFT_BUILD_FLAGS, process.platform, process.arch, toolchain, sha256Of(binary)]));
};

export const currentSwiftTrivia = (scratch, root = SWIFT_TRIVIA_PACKAGE) => {
  const { binary, stampFile } = swiftTriviaFiles(scratch);
  if (!existsSync(stampFile)) return undefined;
  const recorded = readFileSync(stampFile, "utf8").trim();
  return recorded !== "" && recorded === swiftTriviaStamp(binary, root) ? binary : undefined;
};

export const buildSwiftTrivia = (scratch, root = SWIFT_TRIVIA_PACKAGE) => {
  const { binary, stampFile } = swiftTriviaFiles(scratch);
  rmSync(stampFile, { force: true });
  const build = spawnSync("swift", ["build", ...SWIFT_BUILD_FLAGS, "--package-path", root, "--scratch-path", scratch], {
    encoding: "utf8",
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (build.status !== 0 || !existsSync(binary)) return { error: build.stderr ?? build.error?.message ?? "" };
  const stamp = swiftTriviaStamp(binary, root);
  if (stamp) {
    const temp = `${stampFile}.${uniqueSuffix()}.partial`;
    writeFileSync(temp, `${stamp}\n`);
    renameSync(temp, stampFile);
  }
  return { binary };
};

const swiftTrivia = (file) => {
  if (swiftTriviaBinary) return swiftTriviaBinary;
  const scratch = swiftTriviaScratchPath();
  swiftTriviaBinary = currentSwiftTrivia(scratch);
  if (swiftTriviaBinary) return swiftTriviaBinary;
  const swift = toolWorks("swift");
  if (!swift.ok) fail(file, `a working Swift toolchain is required to read Swift comments: ${swift.reason}`);
  if (!existsSync(path.join(scratch, "checkouts", "swift-syntax"))) {
    fail(file, `the Swift comment parser needs swift-syntax ${swiftSyntaxVersion()} in ${scratch}; ${NEVER_DOWNLOADS}`);
  }
  const built = buildSwiftTrivia(scratch);
  if (built.error !== undefined) fail(file, `could not build scripts/quality/comments/swift-trivia (swift-syntax ${swiftSyntaxVersion()}):\n${built.error}`);
  swiftTriviaBinary = built.binary;
  return built.binary;
};

const scanSwift = (text, file) => {
  const result = spawnSync(swiftTrivia(file), [], { input: text, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) fail(file, (result.error?.message ?? result.stderr ?? "").trim());
  const toIndex = utf8IndexMapper(text);
  return JSON.parse(result.stdout).map(([start, end]) => [toIndex(start), toIndex(end)]);
};

const KOTLIN_VERSION = "2.4.21";
const KOTLIN_JARS = [
  { artifact: "kotlin-compiler-embeddable", sha256: "ef19419c765e7ac8404465fa026ca8fc4dbb8a822de0fc79aa53c8dce29f1d02" },
  { artifact: "kotlin-stdlib", sha256: "bd8250210584cb659847dce9cda660f8e9906e5def7fbebcea93dc6dcb6a88a3" },
];
const KOTLIN_HELPER = path.join(HERE, "kotlin-lexer", "KotlinComments.java");

const sha256Of = (file) => digestOf(readFileSync(file));

const gradleCopyOf = (artifact) => {
  const root = path.join(os.homedir(), ".gradle", "caches", "modules-2", "files-2.1", "org.jetbrains.kotlin", artifact, KOTLIN_VERSION);
  if (!existsSync(root)) return undefined;
  for (const hash of readdirSync(root)) {
    const candidate = path.join(root, hash, `${artifact}-${KOTLIN_VERSION}.jar`);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
};

const uniqueSuffix = () => `${process.pid}.${randomBytes(6).toString("hex")}`;

const publishFile = (temp, target) => {
  try {
    linkSync(temp, target);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    rmSync(temp, { force: true });
  }
};

const kotlinJarTarget = (artifact) => path.join(toolCache("kotlin-lexer", `kotlin-${KOTLIN_VERSION}`, "jars"), `${artifact}-${KOTLIN_VERSION}.jar`);

const verified = (candidate, sha256) => candidate !== undefined && existsSync(candidate) && sha256Of(candidate) === sha256;

const installJar = (source, { artifact, sha256 }) => {
  const target = kotlinJarTarget(artifact);
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${uniqueSuffix()}.partial`;
  const written = source(temp);
  if (written !== true) {
    rmSync(temp, { force: true });
    return written;
  }
  if (sha256Of(temp) !== sha256) {
    rmSync(temp, { force: true });
    return `${artifact} ${KOTLIN_VERSION} does not match its pinned SHA-256`;
  }
  publishFile(temp, target);
  return verified(target, sha256) ? true : `${target} does not match the pinned SHA-256 after publishing`;
};

const copyFrom = (from) => (temp) => {
  copyFileSync(from, temp);
  return true;
};

const kotlinJar = (file, jar) => {
  const target = kotlinJarTarget(jar.artifact);
  if (verified(target, jar.sha256)) return target;
  if (existsSync(target)) fail(file, `${target} does not match the pinned SHA-256 for ${jar.artifact} ${KOTLIN_VERSION}; delete it and retry`);
  const gradle = gradleCopyOf(jar.artifact);
  if (!gradle) fail(file, `the Kotlin lexer needs ${jar.artifact} ${KOTLIN_VERSION}, which is neither in ${path.dirname(target)} nor in the Gradle cache; ${NEVER_DOWNLOADS}`);
  const installed = installJar(copyFrom(gradle), jar);
  if (installed !== true) fail(file, installed);
  return target;
};

export const localKotlinJars = () => {
  const found = KOTLIN_JARS.map((jar) => ({
    artifact: jar.artifact,
    version: KOTLIN_VERSION,
    path: [kotlinJarTarget(jar.artifact), gradleCopyOf(jar.artifact)].find((candidate) => verified(candidate, jar.sha256)),
  }));
  return found.every((jar) => jar.path) ? found : undefined;
};

export const installCommentTools = () => {
  const report = [];
  const record = (name, outcome, success) => report.push(outcome === true ? { ok: true, line: `${name}: ${success}` } : { ok: false, line: `${name}: ${outcome}` });
  for (const jar of KOTLIN_JARS) {
    const name = `${jar.artifact} ${KOTLIN_VERSION}`;
    const target = kotlinJarTarget(jar.artifact);
    const gradle = gradleCopyOf(jar.artifact);
    if (verified(target, jar.sha256)) record(name, true, `already in ${target}`);
    else if (verified(gradle, jar.sha256)) record(name, installJar(copyFrom(gradle), jar), "copied from the Gradle cache");
    else {
      const url = `https://repo1.maven.org/maven2/org/jetbrains/kotlin/${jar.artifact}/${KOTLIN_VERSION}/${jar.artifact}-${KOTLIN_VERSION}.jar`;
      const download = (temp) => {
        const result = spawnSync("curl", ["-sSfL", "-o", temp, url], { encoding: "utf8" });
        return result.error || result.status !== 0 ? `could not download ${url} (${(result.stderr ?? result.error?.message ?? "").trim()})` : true;
      };
      record(name, installJar(download, jar), "downloaded from Maven Central and verified");
    }
  }
  const current = currentSwiftTrivia(swiftTriviaScratchPath());
  const swift = current ? { ok: true } : toolWorks("swift");
  if (current) record("swift-trivia", true, `already built at ${current}`);
  else if (!swift.ok) record("swift-trivia", true, `skipped, ${swift.reason}`);
  else {
    const built = buildSwiftTrivia(swiftTriviaScratchPath());
    record("swift-trivia", built.error === undefined || `could not build:\n${built.error.trim()}`, `built at ${built.binary}`);
  }
  return report;
};

let kotlinCommand;

const kotlinLexer = (file) => {
  if (kotlinCommand) return kotlinCommand;
  for (const tool of ["java", "javac"]) {
    const probe = toolWorks(tool, ["-version"]);
    if (!probe.ok) fail(file, `a JDK 17 or newer is required to read Kotlin comments with the Kotlin compiler's lexer: ${probe.reason}`);
  }
  const classpath = KOTLIN_JARS.map((jar) => kotlinJar(file, jar)).join(path.delimiter);
  const helperHash = sha256Of(KOTLIN_HELPER).slice(0, 16);
  const javaRelease = "17";
  const classes = toolCache("kotlin-lexer", `kotlin-${KOTLIN_VERSION}`, `helper-java${javaRelease}-${helperHash}`);
  const installed = path.join(classes, "KotlinComments.class");
  if (!existsSync(installed)) {
    const temp = `${classes}.${uniqueSuffix()}.partial`;
    const compile = spawnSync("javac", ["--release", javaRelease, "-d", temp, "-cp", classpath, KOTLIN_HELPER], { encoding: "utf8" });
    if (compile.status !== 0) {
      rmSync(temp, { recursive: true, force: true });
      fail(file, `could not compile the Kotlin lexer helper:\n${compile.stderr}`);
    }
    try {
      renameSync(temp, classes);
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
    if (!existsSync(installed)) fail(file, `the Kotlin lexer helper was not installed at ${classes}`);
  }
  kotlinCommand = ["java", ["-cp", [classes, classpath].join(path.delimiter), "KotlinComments"]];
  return kotlinCommand;
};

const kotlinRanges = new Map();

export const prepareKotlin = (entries) => {
  const pending = entries.filter(({ text }) => !kotlinRanges.has(text));
  if (pending.length === 0) return;
  const [command, args] = kotlinLexer(pending[0].file);
  const input = pending.map(({ text }) => `${text.length}\n${text}`).join("");
  const result = spawnSync(command, args, { input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.error || result.status !== 0) fail(pending[0].file, `the Kotlin lexer failed: ${(result.error?.message ?? result.stderr ?? "").trim()}`);
  const lines = result.stdout.split("\n");
  pending.forEach(({ text }, index) => kotlinRanges.set(text, JSON.parse(lines[index])));
};

const scanKotlin = (text, file) => {
  prepareKotlin([{ text, file }]);
  return kotlinRanges.get(text);
};

const SCANNERS = { script: scanScript, swift: scanSwift, kotlin: scanKotlin, css: scanCss, shell: scanShell, python: scanPython };

export const tokenizeComments = (text, file, language) => {
  const scan = SCANNERS[language];
  if (!scan) throw new Error(`No comment tokenizer for ${file}`);
  return scan(text, file);
};
