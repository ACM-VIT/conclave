import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const scripts = {
    pageObserver: (code) => `(selector => { ${code} return observer.observePage(selector); })`,
    pageCaret: (code) => code,
};

for (const [name, wrap] of Object.entries(scripts)) {
    const output = new URL(`../src/${name}.generated.json`, import.meta.url);
    const { outputFiles } = await build({
        absWorkingDir: import.meta.dirname,
        entryPoints: [`../src/${name}.ts`],
        platform: "browser",
        target: "es2022",
        bundle: true,
        format: "iife",
        globalName: name === "pageObserver" ? "observer" : undefined,
        minifyWhitespace: true,
        write: false,
    });
    const artifact = JSON.stringify(wrap(outputFiles[0].text.trim())) + "\n";
    if (!process.argv.includes("--check")) writeFileSync(output, artifact);
    else if (readFileSync(output, "utf8") !== artifact) {
        console.error(`${name}.ts changed. Run pnpm -C packages/shared-browser build:page-scripts`);
        process.exitCode = 1;
    }
}
