import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import test from "node:test";

for (const interrupt of [false, true]) {
  const scenario = interrupt ? "interrupt" : "unfinished HTTP error";
  test(`the quality CLI drains on ${scenario}`, async (t) => {
    const output = mkdtempSync(join(tmpdir(), "quality-cli-"));
    const server = createServer();
    t.after(() => {
      server.closeAllConnections();
      server.close();
      rmSync(output, { recursive: true, force: true });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const child = spawn(
      process.execPath,
      [
        "--import",
        "data:text/javascript,process.once('beforeExit',()=>console.error('drained'))",
        join(import.meta.dirname, "run-headless-video-quality.mjs"),
        "--chrome-path",
        process.execPath,
        "--output-dir",
        output,
        "--base-url",
        `http://127.0.0.1:${server.address().port}`,
      ],
      { timeout: 5_000, killSignal: "SIGKILL" },
    );
    server.once("request", (_request, response) => {
      if (interrupt) child.kill("SIGINT");
      else response.writeHead(503).write("unavailable");
    });
    const [[code, signal], stdout, stderr] = await Promise.all([
      once(child, "close"),
      text(child.stdout),
      text(child.stderr),
    ]);
    assert.equal(signal, null);
    assert.equal(code, interrupt ? 130 : 1);
    assert.match(stderr, /drained/);
    if (!interrupt) assert.equal(JSON.parse(stdout).event, "fatal");
  });
}
