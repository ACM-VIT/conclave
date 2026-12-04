import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runOxlint } from "./oxlint.mjs";

const plugin = fileURLToPath(new URL("./oxlint-plugin.mjs", import.meta.url));

export const lintFixtures = ({ options: _typeAware, ...config }, files) => {
  const root = mkdtempSync(path.join(tmpdir(), "oxlint-fixtures-"));
  try {
    writeFileSync(path.join(root, ".oxlintrc.json"), JSON.stringify({ ...config, jsPlugins: [plugin] }));
    for (const [file, code] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), code);
    }
    const result = runOxlint(["--format=json", "--disable-nested-config", ...Object.keys(files)], { cwd: root });
    return JSON.parse(result.stdout).diagnostics.map((diagnostic) => ({
      ...diagnostic,
      filename: diagnostic.filename.replace(/^\.\//, ""),
    }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};
