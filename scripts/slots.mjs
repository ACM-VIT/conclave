#!/usr/bin/env node
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const CORES_PER_CHECK = 6;
const MEMORY_PER_CHECK = 8 * 1024 ** 3;
const RECHECK_MS = 500;
const START_TOLERANCE_MS = 5_000;
const LARGEST_PID = 2 ** 31 - 1;
const TICKET = /^\d{9}-\d+-[0-9a-f]{12}$/;
const SELF = path.basename(fileURLToPath(import.meta.url));

const cacheHome = () =>
  process.env.XDG_CACHE_HOME || (process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches") : path.join(os.homedir(), ".cache"));

export const slotsRoot = () => process.env.CONCLAVE_SLOTS_DIR || path.join(cacheHome(), "conclave", "slots");

export const checkLimit = ({ cores = os.availableParallelism(), memory = os.totalmem(), building = false } = {}) =>
  Math.max(1, Math.min(Math.floor(cores / CORES_PER_CHECK), Math.floor(memory / MEMORY_PER_CHECK)) - (building ? 1 : 0));

const processTable = async (select) => {
  const { stdout } = await promisify(execFile)("ps", [...select, "-o", "pid=,ppid=,stat=,lstart=,command="], {
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    maxBuffer: 64 * 1024 * 1024,
  }).catch((error) => {
    if (error.code === 1 && error.stdout === "" && error.stderr === "") return error;
    throw error;
  });
  const table = new Map();
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d+)\s*(.*)$/.exec(line);
    if (match) table.set(Number(match[1]), { pid: Number(match[1]), parent: Number(match[2]), state: match[3], started: Date.parse(`${match[4]} UTC`), command: match[5] });
  }
  return table;
};

const ancestorsOf = (table, pid) => {
  const found = [];
  for (let at = table.get(pid); at && !found.includes(at); at = table.get(at.parent)) found.push(at);
  return found;
};

const ticketNames = (folder) => readdirSync(folder).filter((name) => TICKET.test(name)).sort();

const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const readTicket = (file) => {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  const ticket = parsed(text);
  if (Number.isInteger(ticket?.pid) && ticket.pid > 0 && ticket.pid <= LARGEST_PID) return ticket;
  rmSync(file, { force: true });
  return undefined;
};

const survey = async (folder) => {
  const tickets = ticketNames(folder).flatMap((name) => {
    const ticket = readTicket(path.join(folder, name));
    return ticket ? [{ ...ticket, name }] : [];
  });
  if (tickets.length === 0) return [];
  const table = await processTable(["-p", tickets.map(({ pid }) => pid).join(",")]);
  return tickets.filter((ticket) => {
    const found = table.get(ticket.pid);
    const alive = found && !found.state.startsWith("Z") && Math.abs(found.started - ticket.started) <= START_TOLERANCE_MS;
    if (!alive) rmSync(path.join(folder, ticket.name), { force: true });
    return alive && !(ticket.yieldsWhenStopped && found.state.startsWith("T"));
  });
};

const join = (folder, ticket) => {
  const last = Math.max(0, ...ticketNames(folder).map((name) => Number(name.slice(0, 9))));
  const name = `${String(last + 1).padStart(9, "0")}-${ticket.pid}-${randomBytes(6).toString("hex")}`;
  const staged = path.join(folder, `${name}.partial`);
  writeFileSync(staged, JSON.stringify(ticket));
  renameSync(staged, path.join(folder, name));
  return name;
};

const joinLast = async (folder, ticket) => {
  for (;;) {
    const name = join(folder, ticket);
    if (ticketNames(folder).at(-1) === name) return name;
    rmSync(path.join(folder, name), { force: true });
    await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 45));
  }
};

const watchChanges = (folder) => {
  let changed = false;
  let failure;
  let wake = () => {};
  const watcher = watch(folder);
  watcher.on("change", () => {
    changed = true;
    wake();
  });
  watcher.on("error", (error) => {
    failure = error;
    wake();
  });
  return {
    next: async () => {
      if (!changed && !failure) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, RECHECK_MS);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      changed = false;
      if (failure) throw failure;
    },
    close: () => watcher.close(),
  };
};

const minutes = (ms) => `${Math.max(0, Math.round(ms / 60_000))} min`;
const describe = ({ label, pid, since }) => `  ${label} (process ${pid}, ${minutes(Date.now() - since)})`;

export const takeSlot = async ({ name, holder, table, label, limit, hint, yieldsWhenStopped = false, root = slotsRoot() }) => {
  const folder = path.join(root, name);
  mkdirSync(folder, { recursive: true });
  const ahead = new Set((await survey(folder)).map(({ pid }) => pid));
  if (ancestorsOf(table, holder.pid).some(({ pid }) => ahead.has(pid))) return;
  const mine = await joinLast(folder, { pid: holder.pid, started: holder.started, label, yieldsWhenStopped, since: Date.now() });
  const release = () => rmSync(path.join(folder, mine), { force: true });
  const changes = watchChanges(folder);
  try {
    let shown = "";
    for (;;) {
      const tickets = await survey(folder);
      const at = tickets.findIndex((ticket) => ticket.name === mine);
      if (at === -1) throw new Error(`the ticket ${mine} is gone from ${folder}`);
      const slots = await limit();
      if (at < slots) return;
      const front = tickets.slice(0, at);
      const key = front.map((ticket) => ticket.name).join();
      if (key !== shown) console.error([`slots: ${name} runs ${slots} at a time. Waiting for ${at - slots + 1} of these to finish:`, ...front.map(describe), hint].filter(Boolean).join("\n"));
      shown = key;
      await changes.next();
    }
  } catch (error) {
    release();
    throw error;
  } finally {
    changes.close();
  }
};

const isBusy = async (name) => {
  const folder = path.join(slotsRoot(), name);
  mkdirSync(folder, { recursive: true });
  return (await survey(folder)).length > 0;
};

const holdForCheck = async () => {
  const setting = process.env.CONCLAVE_CHECK_SLOTS;
  if (process.env.CI || setting === "off") return;
  const fixed = /^[1-9]\d*$/.test(setting ?? "") ? Number(setting) : undefined;
  if (setting && fixed === undefined) console.error(`slots: CONCLAVE_CHECK_SLOTS is "${setting}"; use a number or off`);
  const table = await processTable(["-ax"]);
  const holder = ancestorsOf(table, process.ppid).find(({ command }) => !command.includes(SELF));
  if (!holder || holder.pid <= 1) throw new Error("the process running pnpm check was not found");
  await takeSlot({
    name: "check",
    holder,
    table,
    label: process.cwd(),
    limit: async () => fixed ?? checkLimit({ building: await isBusy("build") }),
    yieldsWhenStopped: true,
    hint: "To start now: CONCLAVE_CHECK_SLOTS=off pnpm check",
  });
};

const runInSlot = async (args) => {
  const [name, limitText, label, dashes, ...command] = args;
  const limit = Number(limitText);
  if (!/^[\w-]+$/.test(name ?? "") || !Number.isInteger(limit) || limit < 1 || !label || dashes !== "--" || command.length === 0) return usage();
  if (!process.execve) throw new Error(`run needs Node 22.15 or newer, this is ${process.version}`);
  const table = await processTable(["-ax"]);
  await takeSlot({ name, holder: table.get(process.pid), table, label, limit: async () => limit });
  process.execve("/bin/sh", ["sh", "-c", 'exec "$@"', "sh", ...command], process.env);
};

const status = async () => {
  mkdirSync(slotsRoot(), { recursive: true });
  const queues = readdirSync(slotsRoot(), { withFileTypes: true }).filter((entry) => entry.isDirectory());
  for (const name of queues.map((entry) => entry.name).sort()) {
    const tickets = await survey(path.join(slotsRoot(), name));
    if (tickets.length > 0) console.log([`${name}, first come first served:`, ...tickets.map(describe)].join("\n"));
  }
  return 0;
};

const usage = () => {
  console.error("usage: slots.mjs run <name> <limit> <label> -- <command...>\n       slots.mjs status\n       slots.mjs check");
  return 64;
};

const main = async ([mode, ...args]) => {
  if (mode === "run") return runInSlot(args);
  if (mode === "status") return status();
  if (mode !== "check") return usage();
  try {
    await holdForCheck();
  } catch (error) {
    console.error(`slots: running without a limit, ${error instanceof Error ? error.message : String(error)}`);
  }
  return 0;
};

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`slots: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 70;
    },
  );
}
