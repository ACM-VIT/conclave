import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NATIVE_ROOT = "apps/conclave-skip";

const CLOSURE_HEADER =
  /\{\s*(?:\[[^\]]*\]\s*)?(?:\(([^()]*)\)|([_A-Za-z]\w*(?:\s*,\s*[_A-Za-z]\w*)*))\s*(?:async\s+)?(?:throws\s+)?(?:->\s*[^{}]+?\s+)?in\b/y;
const TRAILING_CLOSURE = /\s*(?=\{)/y;
const OPENERS = "([{<";
const CLOSERS = ")]}>";

const parameterCount = (params) => {
  if (params.trim() === "") return 0;
  let depth = 0;
  let count = 1;
  for (const char of params) {
    if (OPENERS.includes(char)) depth += 1;
    else if (CLOSERS.includes(char)) depth -= 1;
    else if (char === "," && depth === 0) count += 1;
  }
  return count;
};

const CONTROL_BLOCK = /^\s*(?:if|else|guard|for|while|repeat|do|catch|defer|switch)\b/;

const CONTINUES_BELOW = /(?:[,([=]|&&|\|\|)\s*$/;
const CONTINUES_ABOVE = /^\s*(?:&&|\|\||[.,)\]])/;

const statementBefore = (before) => {
  let depth = 0;
  let start = 0;
  const breaks = [];
  for (let index = before.length - 1; index >= 0; index -= 1) {
    const char = before[index];
    if (depth > 0) {
      if (")]}".includes(char)) depth += 1;
      else if ("([{".includes(char)) depth -= 1;
    } else if (char === ")" || char === "]") {
      depth = 1;
    } else if ("([{};".includes(char)) {
      start = index + 1;
      break;
    } else if (char === "\n") {
      breaks.push(index);
    }
  }
  const cuts = [start, ...breaks.reverse().map((index) => index + 1), before.length + 1];
  const lines = cuts.slice(0, -1).map((cut, index) => before.slice(cut, cuts[index + 1] - 1));
  let first = lines.length - 1;
  while (first > 0 && (CONTINUES_BELOW.test(lines[first - 1]) || CONTINUES_ABOVE.test(lines[first]))) first -= 1;
  return lines.slice(first).join("\n");
};

const opensClosure = (code, brace) => {
  const before = code.slice(Math.max(0, brace - 2000), brace);
  if (/[(,:=[]\s*$/.test(before)) return true;
  return !CONTROL_BLOCK.test(statementBefore(before));
};

const shorthandArity = (code, start) => {
  const closures = [];
  let highest = -1;
  for (let index = start; index < code.length; index += 1) {
    const char = code[index];
    if (char === "{") closures.push(closures.length === 0 || opensClosure(code, index));
    else if (char === "}") {
      closures.pop();
      if (closures.length === 0) break;
    } else if (char === "$" && !closures.slice(1).includes(true)) {
      const digits = /^\d+/.exec(code.slice(index + 1, index + 6));
      if (digits) highest = Math.max(highest, Number(digits[0]));
    }
  }
  return highest + 1;
};

const closureArity = (code, start) => {
  CLOSURE_HEADER.lastIndex = start;
  const header = CLOSURE_HEADER.exec(code);
  return header ? parameterCount(header[1] ?? header[2]) : shorthandArity(code, start);
};

const twoValueOnChanges = (code) => {
  const hits = [];
  for (const match of code.matchAll(/\.onChange\s*\(\s*of\s*:/g)) {
    const closures = [];
    let depth = 1;
    let index = match.index + match[0].length;
    for (; index < code.length && depth > 0; index += 1) {
      const char = code[index];
      if (char === "(" || char === "[" || char === "{") {
        if (char === "{" && depth === 1 && /[,:]\s*$/.test(code.slice(Math.max(0, index - 80), index))) closures.push(index);
        depth += 1;
      } else if (char === ")" || char === "]" || char === "}") depth -= 1;
    }
    if (depth !== 0) continue;
    TRAILING_CLOSURE.lastIndex = index;
    if (TRAILING_CLOSURE.test(code)) closures.push(TRAILING_CLOSURE.lastIndex);
    if (closures.some((start) => closureArity(code, start) >= 2)) hits.push(match.index);
  }
  return hits;
};

const endOfGroup = (code, start) => {
  let depth = 0;
  for (let index = start; index < code.length; index += 1) {
    if ("([{".includes(code[index])) depth += 1;
    else if (")]}".includes(code[index]) && --depth === 0) return index;
  }
  return code.length;
};

const SWIFT_KEYWORDS = new Set(["as", "for", "if", "in", "is", "repeat", "where", "while"]);

const findOutsideParens = (code, start, pattern) => {
  let depth = 0;
  for (let index = start; index < code.length; index += 1) {
    if (depth === 0 && pattern.test(code.slice(index, index + 6))) return index;
    if ("([".includes(code[index])) depth += 1;
    else if (")]".includes(code[index])) depth = Math.max(0, depth - 1);
  }
  return code.length;
};

const endOfBlock = (code, start) => {
  let depth = 0;
  for (let index = start; index < code.length; index += 1) {
    if (code[index] === "{") depth += 1;
    else if (code[index] === "}" && --depth < 0) return index;
    else if (depth === 0 && /^\s(?:case|default)\b/.test(code.slice(index, index + 9))) {
      if (/\bcase\b[^{}]*$/.test(code.slice(0, start))) return index;
    }
  }
  return code.length;
};

const nextBlock = (code, start) => endOfGroup(code, findOutsideParens(code, start, /^\{/));

const localScopes = (code, name) => {
  const scopes = [];
  const parameter = new RegExp(`(?:^|,)\\s*(?:\\w+\\s+)?${name}\\s*(?=[:,]|$)`);
  const closure = /\{\s*(?:@\w+\s+)*(?:\[([^\]]*)\]\s*)?(?:\(((?:[^()]|\([^()]*\))*)\)|(\w+(?:\s*,\s*\w+)*))?\s*(?:(?:async|throws)\s*)*(?:->[^{}]*?)?\s*\bin\b/g;
  for (const match of code.matchAll(closure)) {
    const [text, captures = "", typed, plain] = match;
    const inside = match.index + text.length;
    const captured = new RegExp(`(?:^|,)\\s*(?:(?:weak|unowned)\\s+)?${name}\\b\\s*(=)?`).exec(captures);
    if (captured?.[1]) scopes.push([match.index, inside]);
    if (captured || parameter.test(typed ?? plain ?? "")) {
      const from = captures ? code.indexOf("]", match.index) : match.index;
      scopes.push([from, endOfGroup(code, match.index)]);
    }
  }
  for (const match of code.matchAll(/\b(?:func\s+\w+|init[?!]?)\s*(?:<[^(){}]*>)?\s*(?=\()/g)) {
    const open = match.index + match[0].length;
    const close = endOfGroup(code, open);
    if (parameter.test(code.slice(open + 1, close))) scopes.push([open, nextBlock(code, close)]);
  }
  for (const match of code.matchAll(new RegExp(`\\bfor\\s+[^{}]*?\\b${name}\\b[^{}]*?\\bin\\b`, "g"))) {
    scopes.push([match.index, match.index + match[0].length]);
    const from = findOutsideParens(code, match.index + match[0].length, /^(?:\{|where\b)/);
    scopes.push([from, nextBlock(code, from)]);
  }
  const binding = new RegExp(`\\b(?:let|var)\\s+(?:[\\w.]*\\([^()]*)?\\b${name}\\b(?!\\s*:\\s*\\w+\\s*[,)])`, "g");
  for (const match of code.matchAll(binding)) {
    const after = match.index + match[0].length;
    const condition = /(?<!#)\b(if|guard|while)\b[^{}]*$/.exec(code.slice(0, match.index))?.[1];
    if (!condition || !/^\s*(?:,|\{|else\b)/.test(code.slice(after))) scopes.push([match.index, after]);
    const from = findOutsideParens(code, after, /^(?:[,;\n{:]|where\b|else\b)/);
    scopes.push([from, condition === "if" || condition === "while" ? nextBlock(code, from) : endOfBlock(code, from)]);
  }
  return scopes;
};

const hiddenProperties = (code) => {
  const hits = [];
  for (const match of code.matchAll(/\b(?:func\s+\w+|init[?!]?)\s*(?:<[^(){}]*>)?\s*(?=\()/g)) {
    const open = match.index + match[0].length;
    const close = endOfGroup(code, open);
    const header = /^[^{}]*?\{/.exec(code.slice(close + 1));
    if (!header || /\b(?:func|var|let|init)\b/.test(header[0])) continue;
    const start = close + header[0].length + 1;
    const body = code.slice(start, endOfGroup(code, start - 1));
    for (const [, label, name] of code.slice(open, close).matchAll(/[(,]\s*([A-Za-z]\w*)\s+([A-Za-z_]\w*)\s*:/g)) {
      if (label === name || SWIFT_KEYWORDS.has(label)) continue;
      const scopes = localScopes(body, label);
      for (const use of body.matchAll(new RegExp(`(?<![\\w.])${label}\\b(?!\\s*\\()`, "g"))) {
        const before = body.slice(0, use.index);
        const after = body.slice(use.index + label.length);
        const isArgumentLabel = (/[(,]\s*$/.test(before) && /^\s*:/.test(after)) || (/\}\s*$/.test(before) && /^\s*:\s*\{/.test(after));
        const isLocal = scopes.some(([from, to]) => use.index >= from && use.index <= to);
        if (!isArgumentLabel && !isLocal) hits.push(start + use.index);
      }
    }
  }
  return hits;
};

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
    find: (code) => twoValueOnChanges(code),
    message: "SkipUI can restore a null old value into a two-value onChange and crash; use the zero-value overload in transpiled code",
  },
  {
    id: "label-hides-property",
    find: hiddenProperties,
    message: "Skip names the Kotlin parameter after the outside label, so this reads the argument and not the property; write `self.` in front of it",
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
    allow: new Map([
      ["Tests/ConclaveTests/ConclaveTests.swift", 1],
      ["Tests/ConclaveTests/SYS9DeepLinkTests.swift", 1],
    ]),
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

export const maskSource = (source) => {
  const out = [];
  const blank = (ch) => (ch === "\n" ? "\n" : " ");
  let i = 0;
  const blockComment = () => {
    let depth = 0;
    while (i < source.length) {
      if (source.startsWith("/*", i)) {
        depth += 1;
        out.push("  ");
        i += 2;
      } else if (source.startsWith("*/", i)) {
        depth -= 1;
        out.push("  ");
        i += 2;
        if (depth === 0) return;
      } else {
        out.push(blank(source[i++]));
      }
    }
  };
  const string = (hashes) => {
    const quote = source.startsWith('"""', i + hashes.length) ? '"""' : '"';
    const close = quote + hashes;
    const escape = `\\${hashes}`;
    const interpolation = `${escape}(`;
    out.push(hashes + quote);
    i += hashes.length + quote.length;
    while (i < source.length) {
      if (source.startsWith(close, i)) {
        out.push(close);
        i += close.length;
        return;
      }
      if (quote === '"' && source[i] === "\n") return;
      if (source.startsWith(interpolation, i)) {
        out.push(interpolation);
        i += interpolation.length;
        code(true);
        if (i < source.length) out.push(source[i++]);
      } else if (source.startsWith(escape, i)) {
        out.push(" ".repeat(escape.length));
        i += escape.length;
        if (i < source.length) out.push(blank(source[i++]));
      } else {
        out.push(blank(source[i++]));
      }
    }
  };
  const code = (insideInterpolation) => {
    let depth = 0;
    while (i < source.length) {
      if (source.startsWith("//", i)) {
        while (i < source.length && source[i] !== "\n") out.push(blank(source[i++]));
        continue;
      }
      if (source.startsWith("/*", i)) {
        blockComment();
        continue;
      }
      const literal = /^(#*)"/.exec(source.slice(i, i + 16));
      if (literal) {
        string(literal[1]);
        continue;
      }
      if (insideInterpolation && source[i] === "(") depth += 1;
      if (insideInterpolation && source[i] === ")" && depth-- === 0) return;
      out.push(source[i++]);
    }
  };
  code(false);
  return out.join("");
};

const activeCode = (masked) => {
  const stack = [];
  const active = () => stack.every((frame) => frame.active);
  return masked
    .split("\n")
    .map((line) => {
      const directive = /^\s*#(if|elseif|else|endif)\b\s*(.*)$/.exec(line);
      if (!directive) return active() ? line : "";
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
      return "";
    })
    .join("\n");
};

export const lintSource = (source) => {
  const code = activeCode(maskSource(source));
  const findings = new Map();
  for (const rule of TRANSPILE_RULES) {
    const starts = rule.find ? rule.find(code) : [...code.matchAll(new RegExp(rule.pattern.source, "g"))].map((match) => match.index);
    for (const start of starts) {
      const line = code.slice(0, start).split("\n").length;
      const key = `${line}:${rule.id}`;
      if (!findings.has(key)) findings.set(key, { line, rule: rule.id, message: rule.message });
    }
  }
  return [...findings.values()].sort((a, b) => a.line - b.line);
};

export const lintText = (file, text) => {
  const findings = [];
  for (const rule of TEXT_RULES) {
    if (!rule.files.test(file)) continue;
    const hits = text.split("\n").flatMap((line, offset) => (rule.pattern.test(line) ? [offset + 1] : []));
    const allowed = rule.allow?.get(file) ?? 0;
    if (hits.length <= allowed) continue;
    const message = allowed > 0 ? `${rule.message} (this file keeps its ${allowed} existing read${allowed === 1 ? "" : "s"}; add no more)` : rule.message;
    for (const line of hits) findings.push({ line, rule: rule.id, message });
  }
  return findings;
};

export const lintFile = (file, text) => [
  ...(/^Sources\/.*\.swift$/.test(file) ? lintSource(text) : []),
  ...lintText(file, text),
];

const main = () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", NATIVE_ROOT);
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\n");
  const files = [...new Set(listed)].filter(
    (file) => file && existsSync(path.join(root, file)) && (/^Sources\/.*\.swift$/.test(file) || TEXT_RULES.some((rule) => rule.files.test(file))),
  );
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
