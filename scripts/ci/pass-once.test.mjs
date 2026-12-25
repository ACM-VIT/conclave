import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { jobs, repoRoot } from "./jobs.mjs";
import { inputsOf, markerName, writeInputs } from "./pass-once.mjs";

const image = { ImageOS: "ubuntu24", ImageVersion: "20261129.29.1" };
const fuzz = jobs["fuzz-b"];
const inputs = inputsOf(fuzz);
const marker = markerName("fuzz-b", fuzz, inputs, image);

const folder = async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "ci-pass-once-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

test("only the deploy fuzz may reuse an earlier pass", () => {
  assert.deepEqual(Object.keys(jobs).filter((name) => jobs[name].passOnce), ["fuzz-a", "fuzz-b", "fuzz-c"]);
});

test("the marker changes with every input file, its mode, the script, the shard and the toolchain", async (t) => {
  const root = await folder(t);
  writeInputs(inputs, root);
  const markerNow = (job = fuzz, env = image, name = "fuzz-b") => markerName(name, job, inputsOf(job, root), env);
  assert.equal(markerNow(), marker);
  for (const file of ["scripts/deploy-sfu.sh", "scripts/deploy-sfu-fuzz.test.mjs", "scripts/host_lock.py", "scripts/test-support/deploy-harness.mjs",
    "scripts/ci/run.mjs", "packages/sfu/config/workerSettings.mjs", "docker-compose.sfu.yml", ".github/workflows/ci.yml", ".github/actions/setup/action.yml"]) {
    assert.ok(inputs.has(file), file);
  }

  const seen = new Set([marker]);
  const isNew = (name, why) => {
    assert.equal(seen.has(name), false, why);
    seen.add(name);
  };
  for (const [file, { content, mode }] of inputs) {
    if (file === "package.json") continue;
    await writeFile(path.join(root, file), Buffer.concat([content, Buffer.from("\n")]));
    isNew(markerNow(), file);
    writeInputs(new Map([[file, { content, mode }]]), root);
  }
  assert.equal(markerNow(), marker);

  const script = inputs.get("package.json");
  await writeFile(path.join(root, "package.json"), script.content.toString().replace("DEPLOY_FUZZ_RUNS=65", "DEPLOY_FUZZ_RUNS=64"));
  isNew(markerNow(), "the package script");
  writeInputs(new Map([["package.json", script]]), root);

  await writeFile(path.join(root, "scripts/test-support/added.mjs"), "");
  isNew(markerNow(), "a new file in an input folder");
  await rm(path.join(root, "scripts/test-support/added.mjs"));

  const [first] = [...inputs].filter(([file]) => file !== "package.json");
  isNew(markerName("fuzz-b", fuzz, new Map([...inputs, [first[0], { ...first[1], mode: 0o700 }]]), image), "a file mode");
  isNew(markerNow(fuzz, { ...image, ImageVersion: "20261206.1.1" }), "the runner image");
  isNew(markerName("fuzz-c", jobs["fuzz-c"], inputsOf(jobs["fuzz-c"]), image), "another shard");
  assert.equal(markerNow(), marker);

  await rm(path.join(root, "scripts/host_lock.py"));
  assert.throws(() => markerNow(), { code: "ENOENT" });
  assert.throws(() => markerName("fuzz-b", fuzz, inputs, {}), /does not name its image/);
});

const pnpm = `#!/usr/bin/env node
const { readdirSync, writeFileSync } = require("node:fs");
const files = readdirSync(".", { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => require("node:path").relative(process.cwd(), require("node:path").join(entry.parentPath, entry.name)));
writeFileSync(process.env.PNPM_RAN, JSON.stringify({ args: process.argv.slice(2), files, token: process.env.CI_MARKER_TOKEN ?? null }));
process.exit(Number(process.env.PNPM_EXIT ?? 0));
`;

const ranFuzz = async (t, answer, env = {}) => {
  const dir = await folder(t);
  await writeFile(path.join(dir, "pnpm"), pnpm, { mode: 0o755 });
  const asked = [];
  const api = createServer((req, res) => {
    asked.push({ url: req.url, authorization: req.headers.authorization });
    const { status = 200, body } = answer;
    res.writeHead(status, { "content-type": "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise((done) => api.listen(0, "127.0.0.1", done));
  const out = (name) => path.join(dir, name);
  await writeFile(out("output"), "");
  const { code, stdout } = await new Promise((resolve) => {
    execFile(process.execPath, ["scripts/ci/run.mjs", "fuzz-b"], {
      cwd: repoRoot,
      env: {
        ...process.env,
        ...image,
        PATH: [dir, process.env.PATH].join(path.delimiter),
        PNPM_RAN: out("ran"),
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: out("output"),
        GITHUB_STEP_SUMMARY: out("summary"),
        GITHUB_API_URL: `http://127.0.0.1:${api.address().port}`,
        GITHUB_SERVER_URL: "https://github.example",
        GITHUB_REPOSITORY: "acme/app",
        GITHUB_REPOSITORY_ID: "42",
        CI_MARKER_TOKEN: "marker-token",
        ...env,
      },
    }, (error, stdout) => resolve({ code: error ? error.code : 0, stdout }));
  });
  await new Promise((done) => api.close(done));
  const ran = await readFile(out("ran"), "utf8").then(JSON.parse, () => null);
  return { code, stdout, ran, asked, output: await readFile(out("output"), "utf8") };
};

const artifact = (changes = {}, run = {}) => ({
  name: marker, expired: false, ...changes, workflow_run: { id: 7, repository_id: 42, head_repository_id: 42, ...run },
});

test("a fuzz whose inputs already passed answers with that run and starts nothing", async (t) => {
  const { code, stdout, ran, asked, output } = await ranFuzz(t, { body: { artifacts: [artifact()] } });
  assert.equal(code, 0, stdout);
  assert.equal(ran, null);
  assert.equal(output, "");
  assert.match(stdout, /already passed .* https:\/\/github\.example\/acme\/app\/actions\/runs\/7/);
  assert.deepEqual(asked, [{ url: `/repos/acme/app/actions/artifacts?per_page=100&name=${marker}`, authorization: "Bearer marker-token" }]);
});

test("the fuzz runs when no marker of this repository's own can be read", async (t) => {
  const none = { body: { artifacts: [] } };
  const cases = {
    "no marker": [none],
    "an expired marker": [{ body: { artifacts: [artifact({ expired: true })] } }],
    "another marker's name": [{ body: { artifacts: [artifact({ name: `${marker}0` })] } }],
    "a marker from a fork": [{ body: { artifacts: [artifact({}, { head_repository_id: 99 })] } }],
    "a marker with no run": [{ body: { artifacts: [{ name: marker, expired: false }] } }],
    "an API error": [{ status: 500, body: {} }],
    "an answer that is not JSON": [{ body: "<html>" }],
    "no token": [none, { CI_MARKER_TOKEN: "" }],
    "an API that does not answer": [none, { GITHUB_API_URL: "http://127.0.0.1:1" }],
  };
  await Promise.all(Object.entries(cases).map(async ([name, [answer, env]]) => {
    const { code, stdout, ran, output } = await ranFuzz(t, answer, env);
    assert.equal(code, 0, `${name}: ${stdout}`);
    assert.deepEqual(ran?.args, ["--dir", ".", "run", "test:deploy-fuzz-b"], name);
    assert.match(output, new RegExp(`^pass-marker=${marker}\npass-marker-file=.+\n$`), name);
  }));
});

test("a fuzz that fails, or runs on an unnamed runner image, leaves no marker", async (t) => {
  const none = { body: { artifacts: [] } };
  const failed = await ranFuzz(t, none, { PNPM_EXIT: "1" });
  assert.equal(failed.code, 1, failed.stdout);
  assert.equal(failed.output, "");
  const unnamed = await ranFuzz(t, { body: { artifacts: [artifact()] } }, { ImageVersion: "" });
  assert.equal(unnamed.code, 0, unnamed.stdout);
  assert.ok(unnamed.ran);
  assert.equal(unnamed.output, "");
});

test("the fuzz sees only the files in its marker, and never the token", async (t) => {
  const { ran } = await ranFuzz(t, { body: { artifacts: [] } });
  assert.deepEqual(ran.files.toSorted(), [...inputs.keys()].toSorted());
  assert.equal(ran.token, null);
});
