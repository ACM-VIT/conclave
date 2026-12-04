import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NATIVE_ROOT = "apps/conclave-skip";

export const TRANSPILE_RULES = [
  {
    id: "function-reference",
    pattern: /\.(?:map|compactMap|flatMap|filter|forEach|allSatisfy)\(\s*(?:Self|[A-Z]\w*)\.(?:init\b|[a-z]\w*)\s*\)/,
    message: "Skip emits a Kotlin companion reference for a type-qualified function or initializer reference; pass a closure such as `.map { String($0) }`",
  },
  {
    id: "overflow-operator",
    pattern: /&[+\-*]=?(?![&])/,
    message: "Skip copies overflow operators (&+ &- &*) into Kotlin verbatim; use plain arithmetic",
  },
  {
    id: "is-letter",
    pattern: /\.isLetter\b/,
    message: "Character.isLetter does not exist in Skip's Kotlin; compare against letter ranges",
  },
  {
    id: "two-value-on-change",
    pattern: /\.onChange\(of:.*\)\s*\{\s*[_A-Za-z]\w*\s*,\s*[_A-Za-z]\w*\s+in\b/,
    message: "SkipUI can restore a null old value into a two-value onChange and crash; use the zero-value overload in transpiled code",
  },
];

export const TEXT_RULES = [
  {
    id: "gradient",
    files: /^Sources\/.*\.(?:swift|kt)$|^Android\/app\/src\/main\/.*\.(?:kt|xml)$/,
    pattern: /\b(?:Linear|Radial|Angular|Elliptical|Mesh)Gradient\b|\bGradient\s*\(|\bBrush\.(?:linear|radial|vertical|horizontal|sweep)Gradient\b|<gradient\b/,
    message: "Conclave UI is flat: solid surfaces, 1 px borders and the coral accent, no gradients",
  },
  {
    id: "dash",
    files: /^(?:Sources|Android\/app\/src|Darwin)\/.*\.(?:swift|kt|xml|strings|xcstrings|stringsdict|plist|json|txt)$|^(?:Android|Darwin)\/fastlane\/.*\.txt$/,
    pattern: /[\u2013\u2014]/,
    message: "No en or em dashes in app code, copy or store text; use a comma, colon or plain hyphen",
  },
  {
    id: "source-read-in-test",
    files: /^Tests\/.*\.(?:swift|kt)$/,
    allow: new Set(["Tests/ConclaveTests/ConclaveTests.swift", "Tests/ConclaveTests/SYS9DeepLinkTests.swift"]),
    pattern: /"[^"\n]*\/[^"\n]*\.(?:swift|kt)"/,
    message: "Tests run code and check what it does; they never read .swift or .kt files and match their text",
  },
  {
    id: "skip-fuse",
    files: /^Package\.swift$/,
    pattern: /skip-fuse|SkipFuse/,
    message: "The app is Skip Lite only; skip-fuse breaks the default SwiftPM engine and ships the Swift runtime in every APK",
  },
];

const call = (name, arg) => {
  if (name === "os") return arg === "Android";
  if (name === "canImport") return /^Skip/.test(arg);
  if (name === "targetEnvironment") return false;
  if (name === "compiler" || name === "swift") return true;
  return false;
};

export const evaluate = (expression) => {
  const tokens = expression.match(/!|&&|\|\||\(|\)|[A-Za-z_]\w*\s*\([^)]*\)|[A-Za-z_]\w*/g) ?? [];
  let index = 0;
  const primary = () => {
    const token = tokens[index++];
    if (token === "!") return !primary();
    if (token === "(") {
      const value = or();
      index += 1;
      return value;
    }
    const callMatch = /^(\w+)\s*\(\s*([^)]*?)\s*\)$/.exec(token ?? "");
    if (callMatch) return call(callMatch[1], callMatch[2]);
    return token === "SKIP" || token === "DEBUG";
  };
  const and = () => {
    let value = primary();
    while (tokens[index] === "&&") {
      index += 1;
      value = primary() && value;
    }
    return value;
  };
  const or = () => {
    let value = and();
    while (tokens[index] === "||") {
      index += 1;
      value = and() || value;
    }
    return value;
  };
  return or();
};

export const lintSource = (source) => {
  const findings = [];
  const stack = [];
  const active = () => stack.every((frame) => frame.active);
  source.split("\n").forEach((line, offset) => {
    const directive = /^\s*#(if|elseif|else|endif)\b\s*(.*)$/.exec(line);
    if (directive) {
      const [, kind, rest] = directive;
      if (kind === "if") {
        const value = evaluate(rest);
        stack.push({ active: value, taken: value });
      } else if (kind === "elseif" && stack.length > 0) {
        const frame = stack[stack.length - 1];
        frame.active = !frame.taken && evaluate(rest);
        frame.taken ||= frame.active;
      } else if (kind === "else" && stack.length > 0) {
        const frame = stack[stack.length - 1];
        frame.active = !frame.taken;
        frame.taken = true;
      } else if (kind === "endif") {
        stack.pop();
      }
      return;
    }
    if (!active()) return;
    const code = line.replace(/\/\/.*$/, "");
    for (const rule of TRANSPILE_RULES) {
      if (rule.pattern.test(code)) findings.push({ line: offset + 1, rule: rule.id, message: rule.message });
    }
  });
  return findings;
};

export const lintText = (file, text) => {
  const findings = [];
  for (const rule of TEXT_RULES) {
    if (!rule.files.test(file) || rule.allow?.has(file)) continue;
    text.split("\n").forEach((line, offset) => {
      if (rule.pattern.test(line)) findings.push({ line: offset + 1, rule: rule.id, message: rule.message });
    });
  }
  return findings;
};

export const lintFile = (file, text) => [
  ...(/^Sources\/.*\.swift$/.test(file) ? lintSource(text) : []),
  ...lintText(file, text),
];

const main = () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", NATIVE_ROOT);
  const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((file) => file && (/^Sources\/.*\.swift$/.test(file) || TEXT_RULES.some((rule) => rule.files.test(file))));
  const problems = files.flatMap((file) =>
    lintFile(file, readFileSync(path.join(root, file), "utf8")).map((f) => `${NATIVE_ROOT}/${file}:${f.line} [${f.rule}] ${f.message}`),
  );
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`native lint ok (${files.length} files)`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
