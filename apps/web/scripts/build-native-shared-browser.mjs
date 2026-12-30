#!/usr/bin/env node

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, transform } from "esbuild";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "..", "..");
const pageDir = path.join(webDir, "src", "native-pages", "shared-browser");
const appDir = path.join(repoDir, "apps", "conclave-skip");
const outputs = [
  path.join(appDir, "Sources", "Conclave", "Resources", "native-shared-browser.html"),
  path.join(appDir, "Android", "app", "src", "main", "assets", "native-shared-browser.html"),
];

const bundle = async (entry, define = {}) => {
  const { outputFiles } = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["safari17", "chrome109"],
    minify: true,
    legalComments: "none",
    charset: "ascii",
    define,
    logLevel: "warning",
  });
  return outputFiles[0].text;
};

const sourceHash = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

const painter = await bundle(path.join(webDir, "src", "app", "workers", "shared-browser-painter-worker.ts"));
const page = await bundle(path.join(pageDir, "page.ts"), { PAINTER_SOURCE: JSON.stringify(painter) });
const script = page.replace(/<\/script/gi, "<\\/script");
const css = readFileSync(path.join(pageDir, "page.css"), "utf8");
const { code: style } = await transform(css, { loader: "css", minify: true });
const policy = [
  "default-src 'none'",
  `script-src ${sourceHash(script)} 'wasm-unsafe-eval'`,
  `style-src ${sourceHash(style)}`,
  "worker-src blob:",
  "connect-src 'self' conclave-browser:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
const html = readFileSync(path.join(pageDir, "page.html"), "utf8")
  .replace("%CSP%", () => policy)
  .replace("%STYLE%", () => style)
  .replace("%SCRIPT%", () => script);

if (process.argv.includes("--check")) {
  const stale = outputs.filter((output) => !existsSync(output) || readFileSync(output, "utf8") !== html);
  for (const output of stale) {
    console.error(`${path.relative(repoDir, output)} is missing or stale; run pnpm generate:native-shared-browser`);
  }
  process.exitCode = stale.length > 0 ? 1 : 0;
} else {
  for (const output of outputs) {
    mkdirSync(path.dirname(output), { recursive: true });
    writeFileSync(output, html);
    console.log(`Wrote ${path.relative(repoDir, output)} (${html.length} bytes)`);
  }
}
