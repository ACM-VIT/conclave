import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const output = new URL("../src/pageObserver.generated.json", import.meta.url);
const { outputFiles } = await build({
    absWorkingDir: import.meta.dirname,
    entryPoints: ["../src/pageObserver.ts"],
    platform: "browser",
    target: "es2022",
    bundle: true,
    format: "iife",
    globalName: "observer",
    minifyWhitespace: true,
    write: false,
});
const script = `(selector => { ${outputFiles[0].text.trim()} return observer.observePage(selector); })`;
const artifact = JSON.stringify(script) + "\n";

if (process.argv.includes("--check")) {
    if (readFileSync(output, "utf8") !== artifact) {
        console.error("The page observer changed. Run pnpm -C packages/shared-browser build:observer");
        process.exitCode = 1;
    }
} else {
    writeFileSync(output, artifact);
}
