import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runOxlint } from "./oxlint.mjs";

const plugin = fileURLToPath(new URL("./oxlint-plugin.mjs", import.meta.url));

const tsgolint = () =>
  createRequire(import.meta.url).resolve(`@oxlint-tsgolint/${process.platform}-${process.arch}/tsgolint${process.platform === "win32" ? ".exe" : ""}`);

const TSCONFIG = {
  compilerOptions: { strict: true, target: "es2022", module: "esnext", moduleResolution: "bundler", noEmit: true, skipLibCheck: true },
  include: ["**/*.ts", "**/*.tsx"],
};

export const lintFixtures = ({ options: _typeAware, ...config }, files, { typeAware = false } = {}) => {
  const root = mkdtempSync(path.join(tmpdir(), "oxlint-fixtures-"));
  try {
    const options = typeAware ? { options: { typeAware: true } } : {};
    writeFileSync(path.join(root, ".oxlintrc.json"), JSON.stringify({ ...config, ...options, jsPlugins: [plugin] }));
    if (typeAware) writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify(TSCONFIG));
    for (const [file, code] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), code);
    }
    const env = typeAware ? { ...process.env, OXLINT_TSGOLINT_PATH: tsgolint() } : process.env;
    const result = runOxlint(["--format=json", "--disable-nested-config", ...Object.keys(files)], { cwd: root, env });
    return JSON.parse(result.stdout).diagnostics.map((diagnostic) => ({
      ...diagnostic,
      filename: diagnostic.filename.replace(/^\.\//, ""),
    }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};
