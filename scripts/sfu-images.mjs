import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const RECORD_IMAGES = ["LAST_GOOD_IMAGE", "PREVIOUS_GOOD_IMAGE", "VERIFIED_IMAGE", "ROLLBACK_TARGET_IMAGE"];
const JOURNAL_IMAGES = ["lkg", "candidate", "prevLkg"];
const READ_TIMEOUT_MS = 30_000;
const REMOVE_TIMEOUT_MS = 60_000;
const REMOVE_ALL_MS = 180_000;

export const readRecord = (text) => {
  const record = {};
  for (const line of text.split("\n").filter(Boolean)) {
    const [, key, value] = /^([A-Z_]+)=(''|[\w:.-]*)$/.exec(line) ?? [];
    if (!key) throw new Error("the release record has a line this script cannot read");
    record[key] = value === "''" ? "" : value;
  }
  return record;
};

export const readJournal = (text) => {
  const journal = JSON.parse(text);
  if (journal === null || typeof journal !== "object" || typeof journal.phase !== "string") {
    throw new Error("a deploy journal has no phase");
  }
  return journal;
};

export const planRemoval = ({ project, tags, containers, record, journals }) => {
  if (journals.length === 0) throw new Error("no deploy journal was found");
  const unfinished = journals.find(({ journal }) => journal.phase !== "idle");
  if (unfinished) throw new Error(`the deploy of ${unfinished.service} is unfinished (${unfinished.journal.phase})`);
  if (record.ROLLBACK_TARGET_IMAGE) throw new Error("a rollback is unfinished");
  if (!record.LAST_GOOD_IMAGE) throw new Error("no last good release is recorded");
  if (!tags.some((tag) => tag.id === record.LAST_GOOD_IMAGE)) {
    throw new Error("the recorded last good image is not among this host's images");
  }

  const builds = { [`${project}-sfu`]: /^[0-9a-f]{12,40}(-candidate)?$/, [`${project}-sfu-canary`]: /^[0-9a-f]{12,40}$/ };
  const ours = tags.filter((tag) => builds[tag.repository]?.test(tag.tag));
  const keptBecause = new Map();
  const keep = (id, reason) => id && !keptBecause.has(id) && keptBecause.set(id, reason);
  const idOf = (name) => tags.find((tag) => tag.name === name)?.id ?? name;
  for (const key of RECORD_IMAGES) keep(record[key], "in the release record");
  for (const { service, journal } of journals) {
    for (const key of JOURNAL_IMAGES) keep(journal[key], `in the deploy journal of ${service}`);
  }
  for (const { image, startedAs } of containers) {
    keep(image, "used by a container");
    keep(idOf(startedAs), "used by a container");
  }
  for (const tag of tags) if (!ours.includes(tag)) keep(tag.id, `also tagged ${tag.name}`);

  return {
    remove: ours.filter((tag) => !keptBecause.has(tag.id)),
    kept: ours.filter((tag) => keptBecause.has(tag.id)).map((tag) => ({ ...tag, reason: keptBecause.get(tag.id) })),
  };
};

const docker = (args, timeout = READ_TIMEOUT_MS) => {
  const { status, stdout, stderr, error } = spawnSync("docker", args, { encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
  if (error || status !== 0) throw new Error(`docker ${args[0]} failed: ${error?.message ?? stderr.trim()}`);
  return stdout.split("\n").filter(Boolean);
};

const readHost = (project, stateDir) => {
  const prefix = `${project}.`;
  const suffix = ".journal.json";
  const journals = readdirSync(stateDir)
    .filter((file) => file.startsWith(prefix) && file.endsWith(suffix))
    .map((file) => ({ service: file.slice(prefix.length, -suffix.length), journal: readJournal(readFileSync(path.join(stateDir, file), "utf8")) }));
  const record = readRecord(readFileSync(path.join(stateDir, `${project}.env`), "utf8"));
  const containerIds = docker(["ps", "--all", "--quiet", "--no-trunc"]);
  const containers = containerIds.length
    ? docker(["inspect", "--type", "container", "-f", "{{.Image}}\t{{.Config.Image}}", ...containerIds]).map((line) => {
        const [image, startedAs] = line.split("\t");
        return { image, startedAs };
      })
    : [];
  const tags = docker(["image", "ls", "--no-trunc", "--format", "{{.Repository}}\t{{.Tag}}\t{{.ID}}\t{{.CreatedSince}}\t{{.Size}}"]).map((line) => {
    const [repository, tag, id, age, size] = line.split("\t");
    return { repository, tag, id, age, size, name: `${repository}:${tag}` };
  });
  return { project, tags, containers, record, journals };
};

const removeAll = (tags) => {
  const deadline = Date.now() + REMOVE_ALL_MS;
  let failed = 0;
  for (const { name } of tags) {
    if (Date.now() > deadline) {
      console.error("Ran out of time; the next deploy removes the rest.");
      return 1;
    }
    try {
      docker(["rmi", name], REMOVE_TIMEOUT_MS);
      console.log(`Removed ${name}.`);
    } catch (error) {
      failed += 1;
      console.error(`Kept ${name}: ${error.message}`);
    }
  }
  return failed ? 1 : 0;
};

const main = ([command, project, ...rest]) => {
  if (!["list", "remove"].includes(command) || !project || rest.length) {
    console.error("Usage: node scripts/sfu-images.mjs list <compose project>");
    return 2;
  }
  if (command === "remove" && !process.env.SFU_DEPLOY_LOCK_HELD) {
    console.error("Only deploy-sfu.sh removes images, because it holds the deploy lock. Use list to see what the next deploy removes.");
    return 2;
  }
  const stateDir = process.env.SFU_DEPLOY_STATE_DIR || path.join(homedir(), ".local/state/conclave-sfu-deploy");
  let plan;
  try {
    plan = planRemoval(readHost(project, stateDir));
  } catch (error) {
    console.error(`No old SFU image can be removed: ${error.message}.`);
    return 1;
  }
  if (command === "remove") return removeAll(plan.remove);
  for (const tag of plan.kept) console.log(`keep    ${tag.name}  ${tag.reason}`);
  for (const tag of plan.remove) console.log(`remove  ${tag.name}  built ${tag.age}, ${tag.size}`);
  console.log(`${plan.remove.length} old tag(s) to remove, ${plan.kept.length} kept.`);
  return 0;
};

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
