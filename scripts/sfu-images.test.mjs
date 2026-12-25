import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { promisify } from "node:util";
import { planRemoval, readRecord } from "./sfu-images.mjs";
import { deploy, withSfus } from "./test-support/deploy-harness.mjs";

const run = promisify(execFile);
const script = path.join(import.meta.dirname, "sfu-images.mjs");

const id = (name) => `sha256:${name}`;
const tag = (name, image) => {
  const at = name.lastIndexOf(":");
  return { name, repository: name.slice(0, at), tag: name.slice(at + 1), id: id(image), age: "3 weeks ago", size: "854MB" };
};
const release = (commit, image) => [tag(`vm-sfu:${commit}`, image), tag(`vm-sfu:${commit}-candidate`, image)];
const OLD = "aaaaaaaaaaaa";
const PREVIOUS = "bbbbbbbbbbbb";
const CURRENT = "cccccccccccc";

const host = (over = {}) => ({
  project: "vm",
  tags: [
    ...release(OLD, "old"),
    ...release(PREVIOUS, "previous"),
    ...release(CURRENT, "current"),
    tag("vm-sfu:last-good", "current"),
    tag("vm-sfu:previous-good", "previous"),
    tag("vm-sfu-a:latest", "current"),
  ],
  containers: [{ image: id("current"), startedAs: "vm-sfu-a" }],
  record: { LAST_GOOD_IMAGE: id("current"), PREVIOUS_GOOD_IMAGE: id("previous"), VERIFIED_IMAGE: id("current"), ROLLBACK_TARGET_IMAGE: "" },
  journals: [
    { service: "sfu-a", journal: { phase: "idle", lkg: id("current"), candidate: "", prevLkg: "" } },
    { service: "sfu-b", journal: { phase: "idle", lkg: id("current"), candidate: "", prevLkg: "" } },
  ],
  ...over,
});
const withTags = (...extra) => ({ tags: [...host().tags, ...extra] });
const removed = (over) => planRemoval(host(over)).remove.map(({ name }) => name);
const oldTags = [`vm-sfu:${OLD}`, `vm-sfu:${OLD}-candidate`];

describe("which SFU images may go", () => {
  test("only a release that nothing refers to any more", () => {
    assert.deepEqual(removed(), oldTags);
  });

  test("an old canary build goes too", () => {
    assert.deepEqual(removed(withTags(tag(`vm-sfu-canary:${OLD}`, "canary"))), [...oldTags, `vm-sfu-canary:${OLD}`]);
  });

  test("names the deploy script never gives stay", () => {
    const others = ["vm-sfu:mine", "vm-sfu:v1", "vm-sfu:latest", "vm-sfu:<none>", "vm-sfu:rollback-sfu-c", `vm-sfu-extra:${OLD}`, `vm-browser:${OLD}`, `vm-staging-sfu:${OLD}`, `example.test/vm-sfu:${OLD}`, "redis:7"];
    assert.deepEqual(removed(withTags(...others.map((name, at) => tag(name, `other-${at}`)))), oldTags);
  });

  for (const [what, over] of [
    ["a container, running or stopped, by image", { containers: [{ image: id("old"), startedAs: "anything" }] }],
    ["a container, by the name it was started as", { containers: [{ image: id("unknown"), startedAs: `vm-sfu:${OLD}` }] }],
    ["the release record's previous release", { record: { ...host().record, PREVIOUS_GOOD_IMAGE: id("old") } }],
    ["the release record's verified image", { record: { ...host().record, VERIFIED_IMAGE: id("old") } }],
    ["a rollback tag", withTags(tag("vm-sfu:rollback-sfu-a", "old"))],
    ["a service's candidate tag", withTags(tag("vm-sfu:candidate-sfu-a", "old"))],
    ["the state tools tag", withTags(tag("vm-sfu:state-tools", "old"))],
    ["a tag someone added by hand", withTags(tag("keep/this:one", "old"))],
    ["a journal's last known good image", { journals: [{ service: "sfu-a", journal: { phase: "idle", lkg: id("old") } }] }],
    ["a journal's candidate", { journals: [{ service: "sfu-a", journal: { phase: "idle", candidate: id("old") } }] }],
  ]) {
    test(`an image kept by ${what} stays`, () => assert.deepEqual(removed(over), []));
  }

  for (const phase of ["drained", "candidate", "passed", "promoting", "rollback", ""]) {
    test(`nothing goes while an instance's journal says ${phase || "nothing"}`, () => {
      const [first, second] = host().journals;
      assert.throws(() => removed({ journals: [first, { ...second, journal: { ...second.journal, phase } }] }), /unfinished/);
    });
  }

  for (const [what, over, message] of [
    ["a rollback is unfinished", { record: { ...host().record, ROLLBACK_TARGET_IMAGE: id("previous") } }, /rollback is unfinished/],
    ["no release is recorded", { record: {} }, /no last good release/],
    ["no journal exists", { journals: [] }, /no deploy journal/],
    ["Docker's image IDs do not match the record", { record: { ...host().record, LAST_GOOD_IMAGE: id("elsewhere") } }, /not among/],
  ]) {
    test(`nothing goes when ${what}`, () => assert.throws(() => removed(over), message));
  }

  test("the release record reads as the shell wrote it, and nothing else does", () => {
    assert.deepEqual(readRecord("LAST_GOOD_IMAGE=sha256:abc\nPREVIOUS_GOOD_IMAGE=''\n"), { LAST_GOOD_IMAGE: "sha256:abc", PREVIOUS_GOOD_IMAGE: "" });
    assert.throws(() => readRecord("LAST_GOOD_IMAGE=$'a\\nb'\n"), /cannot read/);
  });
});

const fakeDocker = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const host = JSON.parse(readFileSync(process.env.FAKE_HOST, "utf8"));
appendFileSync(process.env.FAKE_LOG, args.join(" ") + "\\n");
const fail = (text) => { process.stderr.write(text); process.exit(1); };
if (host.failing === args[0]) fail("daemon says no");
if (args[0] === "ps") host.containers.forEach((_, at) => console.log("ctr" + at));
if (args[0] === "inspect") args.slice(5).forEach((name) => { const c = host.containers[name.slice(3)]; console.log(c.image + "\\t" + c.startedAs); });
if (args[0] === "image") host.tags.forEach((t) => console.log([t.repository, t.tag, t.id, t.age, t.size].join("\\t")));
if (args[0] === "rmi" && args[1] === host.refuses) fail("image is being used");
`;

const withHost = async (over, body) => {
  const root = await mkdtemp(path.join(tmpdir(), "sfu-images-"));
  try {
    const state = host(over);
    const stateDir = path.join(root, "state");
    const log = path.join(root, "log");
    await mkdir(stateDir);
    await writeFile(path.join(root, "docker"), fakeDocker, { mode: 0o755 });
    await writeFile(path.join(root, "host.json"), JSON.stringify(state));
    await writeFile(log, "");
    await writeFile(path.join(stateDir, "vm.env"), over.recordText ?? Object.entries(state.record).map(([key, value]) => `${key}=${value || "''"}\n`).join(""));
    for (const { service, journal } of state.journals) {
      await writeFile(path.join(stateDir, `vm.${service}.journal.json`), over.journalText ?? JSON.stringify(journal));
    }
    const env = { ...process.env, PATH: `${root}:${process.env.PATH}`, FAKE_HOST: path.join(root, "host.json"), FAKE_LOG: log, SFU_DEPLOY_STATE_DIR: stateDir };
    delete env.SFU_DEPLOY_LOCK_HELD;
    const call = async (args, extra = {}) => {
      const result = await run(process.execPath, [script, ...args], { env: { ...env, ...extra } }).then(
        ({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }),
        (error) => ({ code: error.code, output: error.stdout + error.stderr }),
      );
      const calls = (await readFile(log, "utf8")).split("\n").filter(Boolean);
      return { ...result, removals: calls.filter((line) => line.startsWith("rmi")), calls };
    };
    await body(call);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};
const locked = { SFU_DEPLOY_LOCK_HELD: "1:1" };

describe("the clean-up command", () => {
  test("list names what would go and why the rest stays, and removes nothing", () =>
    withHost({}, async (call) => {
      const result = await call(["list", "vm"]);
      assert.equal(result.code, 0, result.output);
      assert.match(result.output, new RegExp(`remove {2}vm-sfu:${OLD} `));
      assert.match(result.output, new RegExp(`keep {4}vm-sfu:${PREVIOUS} {2}in the release record`));
      assert.match(result.output, /2 old tag\(s\) to remove, 4 kept/);
      assert.deepEqual(result.removals, []);
    }));

  test("remove takes each tag off by name and never by force", () =>
    withHost({}, async (call) => {
      const result = await call(["remove", "vm"], locked);
      assert.equal(result.code, 0, result.output);
      assert.deepEqual(result.removals, oldTags.map((name) => `rmi ${name}`));
    }));

  test("remove needs the deploy lock", () =>
    withHost({}, async (call) => {
      const result = await call(["remove", "vm"]);
      assert.equal(result.code, 2);
      assert.deepEqual(result.calls, []);
    }));

  test("an image Docker will not remove does not stop the others", () =>
    withHost({ refuses: `vm-sfu:${OLD}` }, async (call) => {
      const result = await call(["remove", "vm"], locked);
      assert.equal(result.code, 1);
      assert.match(result.output, new RegExp(`Kept vm-sfu:${OLD}: docker rmi failed: image is being used`));
      assert.equal(result.removals.length, 2);
    }));

  for (const [what, over] of [
    ["the containers cannot be listed", { failing: "ps" }],
    ["a container cannot be read", { failing: "inspect" }],
    ["the images cannot be listed", { failing: "image" }],
    ["the release record is not one the deploy wrote", { recordText: "LAST_GOOD_IMAGE=$(date)\n" }],
    ["a journal is damaged", { journalText: "{" }],
    ["a journal has no phase", { journalText: "{}" }],
  ]) {
    test(`nothing goes when ${what}`, () =>
      withHost(over, async (call) => {
        const result = await call(["remove", "vm"], locked);
        assert.equal(result.code, 1);
        assert.match(result.output, /No old SFU image can be removed/);
        assert.deepEqual(result.removals, []);
      }));
  }
});

describe("the deploy and its clean-up", { concurrency: true }, () => {
  const recorder = (exitCode) => ({
    "scripts/sfu-images.mjs": `console.log("CLEAN-UP " + process.argv.slice(2).join(" ") + " lock=" + Boolean(process.env.SFU_DEPLOY_LOCK_HELD)); process.exit(${exitCode});`,
  });
  const services = { "sfu-a": {}, "sfu-b": {} };

  test("a finished deploy cleans up last, under its lock", () =>
    withSfus(services, async (sfus) => {
      const result = await deploy(sfus, { checkoutFiles: recorder(0) });
      assert.equal(result.code, 0, result.output);
      assert.match(result.output, /SFU deploy complete[^]*CLEAN-UP remove vm lock=true/);
      assert.doesNotMatch(result.output, /still on this host/);
    }));

  for (const [what, checkoutFiles] of [["fails", recorder(1)], ["is missing", {}]]) {
    test(`a deploy still succeeds when its clean-up ${what}`, () =>
      withSfus(services, async (sfus) => {
        const result = await deploy(sfus, { checkoutFiles });
        assert.equal(result.code, 0, result.output);
        assert.match(result.output, /SFU deploy complete/);
        assert.match(result.output, /Some old SFU images are still on this host/);
      }));
  }

  test("a deploy of one instance leaves every image", () =>
    withSfus(services, async (sfus) => {
      const result = await deploy(sfus, { checkoutFiles: recorder(0), env: { SFU_DEPLOY_SERVICES: "sfu-a" } });
      assert.equal(result.code, 0, result.output);
      assert.doesNotMatch(result.output, /CLEAN-UP/);
    }));

  test("a deploy whose canary fails leaves every image", () =>
    withSfus(services, async (sfus) => {
      const result = await deploy(sfus, { checkoutFiles: recorder(0), env: { DEPLOY_TEST_BAD_IMAGES: "sha256:candidate-build,sha256:target" } });
      assert.notEqual(result.code, 0, result.output);
      assert.doesNotMatch(result.output, /CLEAN-UP/);
    }));
});
