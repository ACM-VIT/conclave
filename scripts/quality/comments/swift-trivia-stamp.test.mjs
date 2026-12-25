import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildSwiftTrivia, currentSwiftTrivia } from "./tokenizers.mjs";

const FAKE_SWIFT = `#!/bin/sh
echo "$1" >> "$(dirname "$0")/calls"
if [ "$1" = "--version" ]; then cat "$(dirname "$0")/version"; exit 0; fi
echo build >> "$(dirname "$0")/builds"
[ -e "$(dirname "$0")/broken" ] && { echo "error: broken" >&2; exit 1; }
while [ "$1" != "--scratch-path" ]; do shift; done
mkdir -p "$2/release" && echo "binary $(wc -l < "$(dirname "$0")/builds")" > "$2/release/swift-comment-trivia"
`;

const put = (file, text, mode = 0o644) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
};

const rig = (t, { frontend = false } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), "swift-stamp-"));
  const at = (...parts) => path.join(dir, ...parts);
  put(at("bin/swift"), FAKE_SWIFT, 0o755);
  put(at("bin/version"), "Swift 1\n");
  if (frontend) put(at("bin/swift-frontend"), "compiler one", 0o755);
  put(at("package/Package.swift"), "// package\n");
  put(at("package/Package.resolved"), "{}\n");
  put(at("package/Sources/tool/main.swift"), "print(1)\n");
  const PATH = process.env.PATH;
  process.env.PATH = `${at("bin")}${path.delimiter}${PATH}`;
  t.after(() => {
    process.env.PATH = PATH;
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    at,
    current: () => currentSwiftTrivia(at("scratch"), at("package")),
    build: () => buildSwiftTrivia(at("scratch"), at("package")),
    stamp: at("scratch/swift-comment-trivia.stamp"),
    binary: at("scratch/release/swift-comment-trivia"),
  };
};

test("a parser is current only after a build, and stays current when file times change", (t) => {
  const { at, current, build, binary } = rig(t);
  assert.equal(current(), undefined);
  assert.deepEqual(build(), { binary });
  assert.equal(current(), binary);
  utimesSync(at("package/Sources/tool/main.swift"), new Date(), new Date(Date.now() + 60_000));
  assert.equal(current(), binary);
});

const changes = {
  "a source edit": ({ at }) => appendFileSync(at("package/Sources/tool/main.swift"), "print(2)\n"),
  "a new source file": ({ at }) => put(at("package/Sources/tool/more.swift"), ""),
  "a renamed source file": ({ at }) => {
    put(at("package/Sources/tool/other.swift"), readFileSync(at("package/Sources/tool/main.swift"), "utf8"));
    rmSync(at("package/Sources/tool/main.swift"));
  },
  "a new swift-syntax pin": ({ at }) => put(at("package/Package.resolved"), '{"pins":[]}\n'),
  "a changed manifest": ({ at }) => appendFileSync(at("package/Package.swift"), "\n"),
  "another Swift version": ({ at }) => put(at("bin/version"), "Swift 2\n"),
  "a changed binary": ({ binary }) => appendFileSync(binary, "x"),
  "a missing binary": ({ binary }) => rmSync(binary),
  "a missing stamp": ({ stamp }) => rmSync(stamp),
  "an empty stamp": ({ stamp }) => put(stamp, ""),
  "a wrong stamp": ({ stamp }) => put(stamp, `${"0".repeat(64)}\n`),
};

for (const [name, change] of Object.entries(changes)) {
  test(`${name} means the parser is rebuilt`, (t) => {
    const it = rig(t);
    it.build();
    change(it);
    assert.equal(it.current(), undefined);
    it.build();
    assert.equal(it.current(), it.binary);
  });
}

test("a toolchain with its compiler beside swift is told apart without running swift", (t) => {
  const it = rig(t, { frontend: true });
  it.build();
  const calls = readFileSync(it.at("bin/calls"), "utf8");
  assert.equal(it.current(), it.binary);
  assert.equal(readFileSync(it.at("bin/calls"), "utf8"), calls);
  assert.doesNotMatch(calls, /--version/);
  put(it.at("bin/swift-frontend"), "compiler number two", 0o755);
  assert.equal(it.current(), undefined);
});

test("a swift that links to another toolchain is a different toolchain", (t) => {
  const it = rig(t, { frontend: true });
  it.build();
  put(it.at("next/swift"), FAKE_SWIFT, 0o755);
  put(it.at("next/swift-frontend"), "compiler one", 0o755);
  rmSync(it.at("bin/swift"));
  symlinkSync(it.at("next/swift"), it.at("bin/swift"));
  assert.equal(it.current(), undefined);
});

test("a failed build leaves no stamp behind", (t) => {
  const it = rig(t);
  it.build();
  put(it.at("bin/broken"), "");
  assert.match(it.build().error, /broken/);
  assert.equal(existsSync(it.stamp), false);
  assert.equal(it.current(), undefined);
});

test("no swift on PATH means no parser is current", (t) => {
  const it = rig(t);
  it.build();
  const { PATH } = process.env;
  process.env.PATH = it.at("package");
  try {
    assert.equal(it.current(), undefined);
  } finally {
    process.env.PATH = PATH;
  }
});
