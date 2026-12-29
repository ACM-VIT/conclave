import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { promisify } from "node:util";
import { planRemoval, readRecord } from "./sfu-images.mjs";
import { deploy, withSfus } from "./test-support/deploy-harness.mjs";
import { provideFlock } from "./test-support/host-tools.mjs";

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

  test("unrelated repositories and untagged digests never become removal targets", () => {
    const repositories = ["constructor", "__proto__", "rctf", "rctf-sfu", "vm-sfu-canary-extra"];
    const others = repositories.map((repository, at) => tag(`${repository}:${OLD}`, `foreign-${at}`));
    const digest = tag("vm-sfu:<none>", "untagged");
    assert.deepEqual(removed(withTags(...others, digest)), oldTags);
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
    ["a journal's previous release", { journals: [{ service: "sfu-a", journal: { phase: "idle", prevLkg: id("old") } }] }],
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
if (args[0] === "info") console.log(JSON.stringify(host.driverStatus ?? []));
if (args[0] === "ps") host.containers.forEach((_, at) => console.log("ctr" + at));
if (args[0] === "inspect") args.slice(5).forEach((name) => { const c = host.containers[name.slice(3)]; console.log(c.image + "\\t" + c.startedAs); });
if (args[0] === "image" && args[1] === "ls") host.tags.forEach((t) => {
  const fields = [t.repository, t.tag, t.id, t.age, t.size];
  if (args.includes("--digests")) fields.push(t.digest ?? "<none>");
  console.log(fields.join("\\t"));
});
if (args[0] === "image" && args[1] === "inspect") {
  if (host.failingImageInspect) fail("the image disappeared");
  for (const id of args.slice(4)) {
    const refs = host.repoTags?.[id] ?? host.tags.filter((tag) => tag.id === id).map((tag) => tag.name);
    console.log([id, JSON.stringify(refs), JSON.stringify(host.repoDigests?.[id] ?? null)].join("\\t"));
  }
}
if (args[0] === "rmi" && args.at(-1) === host.refuses) fail("image is being used");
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
    const lockFile = path.join(root, "deploy.lock");
    await writeFile(lockFile, "");
    await provideFlock(root);
    await writeFile(path.join(stateDir, "vm.env"), over.recordText ?? Object.entries(state.record).map(([key, value]) => `${key}=${value || "''"}\n`).join(""));
    for (const { service, journal } of state.journals) {
      await writeFile(path.join(stateDir, `vm.${service}.journal.json`), over.journalText ?? JSON.stringify(journal));
    }
    const env = { ...process.env, PATH: `${root}:${process.env.PATH}`, FAKE_HOST: path.join(root, "host.json"), FAKE_LOG: log, SFU_DEPLOY_STATE_DIR: stateDir, SFU_DEPLOY_LOCK_FILE: lockFile };
    delete env.SFU_DEPLOY_LOCK_HELD;
    const call = async (args, lock = "none") => {
      const lockSetup = {
        none: "",
        marker: 'export SFU_DEPLOY_LOCK_HELD=1',
        held: 'exec 9<"$SFU_DEPLOY_LOCK_FILE"; flock -n 9 || exit 10; export SFU_DEPLOY_LOCK_HELD=1',
        busy: 'exec 8<"$SFU_DEPLOY_LOCK_FILE"; flock -n 8 || exit 10; exec 9<"$SFU_DEPLOY_LOCK_FILE"; export SFU_DEPLOY_LOCK_HELD=1',
      }[lock];
      const result = await run("bash", ["-c", `${lockSetup}\nexec "$@"`, "_", process.execPath, script, ...args], { env }).then(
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

  test("remove takes each tag off by name without force or pruning untagged parents", () =>
    withHost({}, async (call) => {
      const result = await call(["remove", "vm"], "held");
      assert.equal(result.code, 0, result.output);
      assert.deepEqual(result.removals, oldTags.map((name) => `rmi --no-prune ${name}`));
    }));

  test("Docker can hide an unrelated digest alias from the image list", () =>
    withHost({ repoTags: { [id("old")]: [...oldTags, "rctf@sha256:shared"] } }, async (call) => {
      const result = await call(["remove", "vm"], "held");
      assert.equal(result.code, 0, result.output);
      assert.deepEqual(result.removals, []);
    }));

  test("a repository digest pins an image in Docker's classic store", () =>
    withHost({ repoDigests: { [id("old")]: ["vm-sfu@sha256:published"] } }, async (call) => {
      const result = await call(["remove", "vm"], "held");
      assert.equal(result.code, 0, result.output);
      assert.deepEqual(result.removals, []);
    }));

  test("a computed containerd digest does not pin an ordinary local build", () =>
    withHost({
      tags: host().tags.map((t) => t.name === oldTags[0] ? { ...t, digest: id("old") } : t),
      driverStatus: [["driver-type", "io.containerd.snapshotter.v1"]],
      repoDigests: { [id("old")]: ["vm-sfu@sha256:old"] },
    }, async (call) => {
      const result = await call(["remove", "vm"], "held");
      assert.equal(result.code, 0, result.output);
      assert.deepEqual(result.removals, oldTags.map((name) => `rmi --no-prune ${name}`));
    }));

  test("remove needs the deploy lock", () =>
    withHost({}, async (call) => {
      const result = await call(["remove", "vm"]);
      assert.equal(result.code, 2);
      assert.deepEqual(result.calls, []);
    }));

  for (const [lock, scenario] of [["marker", "only the environment marker is set"], ["busy", "another file descriptor owns the lock"]]) {
    test(`remove leaves every image when ${scenario}`, () =>
      withHost({}, async (call) => {
        const result = await call(["remove", "vm"], lock);
        assert.equal(result.code, 2, result.output);
        assert.deepEqual(result.calls, []);
      }));
  }

  test("an image Docker will not remove does not stop the others", () =>
    withHost({ refuses: `vm-sfu:${OLD}` }, async (call) => {
      const result = await call(["remove", "vm"], "held");
      assert.equal(result.code, 1);
      assert.match(result.output, new RegExp(`Kept vm-sfu:${OLD}: docker rmi failed: image is being used`));
      assert.equal(result.removals.length, 2);
    }));

  for (const [what, over] of [
    ["the containers cannot be listed", { failing: "ps" }],
    ["a container cannot be read", { failing: "inspect" }],
    ["the images cannot be listed", { failing: "image" }],
    ["the image store cannot be identified", { failing: "info" }],
    ["an image's references cannot be read", { failingImageInspect: true }],
    ["an image tag moved during the inventory", { repoTags: { [id("old")]: oldTags.slice(1) } }],
    ["the release record is not one the deploy wrote", { recordText: "LAST_GOOD_IMAGE=$(date)\n" }],
    ["a journal is damaged", { journalText: "{" }],
    ["a journal has no phase", { journalText: "{}" }],
  ]) {
    test(`nothing goes when ${what}`, () =>
      withHost(over, async (call) => {
        const result = await call(["remove", "vm"], "held");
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

  test("a subset deploy leaves every image even when the whole fleet already serves the target", () =>
    withSfus(services, async (sfus) => {
      const checkoutFiles = recorder(0);
      const full = await deploy(sfus, { checkoutFiles });
      assert.equal(full.code, 0, full.output);
      const result = await deploy(sfus, {
        checkoutFiles,
        env: { SFU_DEPLOY_SERVICES: "sfu-a,sfu-a" },
        journals: Object.fromEntries(Object.keys(services).map((service) => [service, { phase: "idle", lkg: full.tags["vm-sfu:last-good"] }])),
      });
      assert.equal(result.code, 0, result.output);
      assert.match(result.output, /SFU deploy complete/);
      assert.doesNotMatch(result.output, /CLEAN-UP/);
    }));

  test("a deploy whose canary fails leaves every image", () =>
    withSfus(services, async (sfus) => {
      const result = await deploy(sfus, { checkoutFiles: recorder(0), env: { DEPLOY_TEST_BAD_IMAGES: "sha256:candidate-build,sha256:target" } });
      assert.notEqual(result.code, 0, result.output);
      assert.doesNotMatch(result.output, /CLEAN-UP/);
    }));
});
