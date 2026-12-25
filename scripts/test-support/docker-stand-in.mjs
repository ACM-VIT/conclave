import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";

const FIELD_END = "\x1e";
const MESSAGE_END = "\x04";

export const dockerShim = `#!/bin/bash
fields=("$PPID" "$#" "$@")
for name in "\${!SFU_@}" "\${!DEPLOY_TEST_@}"; do fields+=("$name=\${!name}"); done
message=""
for field in "\${fields[@]}"; do message+="$field"$'\\x1e'; done
exec 3<>"/dev/tcp/127.0.0.1/$DEPLOY_TEST_DOCKER_PORT" || exit 125
printf '%s' "$message"$'\\x04' >&3
IFS= read -r code <&3 || exit 125
IFS= read -r -d $'\\x04' err <&3
IFS= read -r -d $'\\x04' out <&3
[[ -z "$err" ]] || printf '%s' "$err" >&2
[[ -z "$out" ]] || printf '%s' "$out"
exit "$code"
`;

const answer = async ({ args, env, ppid }, reply) => {
  const sfus = JSON.parse(env.DEPLOY_TEST_SFUS);
  const logFile = env.DEPLOY_TEST_DOCKER_LOG;
  appendFileSync(logFile, JSON.stringify(args) + "\n");
  const out = (text) => void (reply.out += text + "\n");
  const tagsFile = env.DEPLOY_TEST_DOCKER_TAGS || logFile + ".tags";
  const tags = existsSync(tagsFile) ? JSON.parse(readFileSync(tagsFile, "utf8")) : {};
  const state = async (name, read = "") => (await fetch("http://127.0.0.1:" + sfus[name].port + "/stand-in/state" + (read ? "?read=" + read : ""))).json();
  const imageVar = (name) => "SFU_IMAGE_" + name.toUpperCase().replaceAll("-", "_");
  const configHash = (name) =>
    "current-hash" +
    (env.SFU_START_DRAINING === "true" ? "-drained" : "") +
    (env.SFU_RESTART_POLICY && env.SFU_RESTART_POLICY !== "unless-stopped" ? "-restart-" + env.SFU_RESTART_POLICY : "") +
    (env[imageVar(name)] && env[imageVar(name)] !== "vm-" + name ? "-" + env[imageVar(name)] : "");
  const service = (name, sfu, index) => ({
    image: env[imageVar(name)] || "vm-" + name,
    restart: env.SFU_RESTART_POLICY || "unless-stopped",
    pull_policy: env.DEPLOY_TEST_COMPOSE_BUILDS ? "missing" : "never",
    volumes: [{ type: "bind", source: "/tmp/conclave-test-volume", target: "/var/lib/conclave/recordings" }],
    ...(env.DEPLOY_TEST_COMPOSE_BUILDS ? { build: { context: ".", dockerfile: "packages/sfu/Dockerfile" } } : {}),
    environment: {
      ANNOUNCED_IP: "127.0.0.1",
      NODE_ENV: "production",
      SFU_CORS_ORIGINS: "https://conclave.example",
      CONCLAVE_SQLITE_PATH: "/var/lib/conclave/recordings/conclave.sqlite",
      RECORDING_STORAGE_PATH: "/var/lib/conclave/recordings",
      RTC_MIN_PORT: env.DEPLOY_TEST_OVERLAP ? "41001" : String(40000 + index * 1000),
      RTC_MAX_PORT: env.DEPLOY_TEST_OVERLAP ? "42000" : String(40999 + index * 1000),
      SFU_INSTANCE_ID: sfu.id ?? name,
      SFU_PORT: String(sfu.port),
      SFU_PUBLIC_URL: "http://127.0.0.1:" + sfu.port,
      SFU_REDIS_URL: "redis://127.0.0.1:6379/0",
      SFU_REGION: "local",
      SFU_REQUIRE_REDIS_ADAPTER: "1",
      SFU_SECRET: env.SFU_SECRET,
      SFU_WEBRTC_PORT_BUDGET: "4",
      SFU_WORKER_HOST_INSTANCES: "2",
      ...(env.SFU_WORKER_COUNT ? { SFU_WORKER_COUNT: env.SFU_WORKER_COUNT } : {}),
    },
  });
  if (args[0] === "compose") {
    const profiles = args.filter((arg, i, all) => all[i - 1] === "--profile");
    const rest = args.slice(1).filter((arg, i, all) => !["--env-file", "-f", "--profile"].includes(arg) && !["--env-file", "-f", "--profile"].includes(all[i - 1]));
    const names = Object.keys(sfus);
    if (rest[0] === "config" && rest[1] === "--services") return out([...names, ...(env.DEPLOY_TEST_REDIS_SERVICE ? ["redis"] : [])].join("\n"));
    if (rest[0] === "config" && rest[1] === "--format") {
      const build = profiles.includes("build") && !env.DEPLOY_TEST_NO_IMAGE_SERVICE ? { "sfu-image": { image: "vm-sfu-build", build: { context: ".", dockerfile: "packages/sfu/Dockerfile" } } } : {};
      return out(JSON.stringify({ name: "vm", services: { ...build, ...Object.fromEntries(names.map((n, i) => [n, service(n, sfus[n], i)])) } }));
    }
    if (rest[0] === "config" && rest[1] === "--hash") return out(rest[2] + " " + configHash(rest[2]));
    if (rest[0] === "ps") {
      const name = rest.at(-1);
      if (env.DEPLOY_TEST_EXPECT_LOOKUP_FAILURES === name && (await state(name, "list")).listFails) return void (reply.code = 1);
      return out("ctr-" + name);
    }
    if (rest[0] === "build") {
      tags["vm-" + rest.at(-1)] = "sha256:checkout-build";
      return writeFileSync(tagsFile, JSON.stringify(tags));
    }
    if (rest[0] === "stop") {
      if (env.DEPLOY_TEST_COMPOSE_STOP === "fail") return void (reply.code = 1);
      if (env.DEPLOY_TEST_COMPOSE_STOP !== "noop") {
        await fetch("http://127.0.0.1:" + sfus[rest.at(-1)].port + "/stand-in/stop");
      }
      return;
    }
    if (rest[0] === "up" && rest.at(-1) === "redis") return;
    if (rest[0] === "up") {
      const name = rest.at(-1);
      const draining = env.SFU_START_DRAINING === "true";
      const told = env[imageVar(name)] || "vm-" + name;
      const untagged = told === "vm-" + name
        ? (env.DEPLOY_TEST_UNTAGGED_SERVICE_BUILDS ? "sha256:checkout-build" : (await state(name)).firstImage)
        : "sha256:target";
      const image = env.DEPLOY_TEST_COMPOSE_IGNORES_IMAGE ? "sha256:running" : tags[told] || untagged;
      const response = await fetch("http://127.0.0.1:" + sfus[name].port + "/stand-in/recreate?draining=" + draining + "&image=" + image + "&deployId=" + encodeURIComponent(env.SFU_DEPLOY_ID || "") + "&hash=" + encodeURIComponent(configHash(name)) + "&restart=" + encodeURIComponent(env.SFU_RESTART_POLICY || "unless-stopped"));
      if (!response.ok) reply.code = 1;
      const killAfter = Number(env.DEPLOY_TEST_KILL_AFTER_RECREATES || 0);
      if (killAfter) {
        const countFile = env.DEPLOY_TEST_DOCKER_LOG + ".recreates";
        const count = (existsSync(countFile) ? Number(readFileSync(countFile, "utf8")) : 0) + 1;
        writeFileSync(countFile, String(count));
        if (count === killAfter) process.kill(ppid, "SIGKILL");
      }
      return;
    }
    return;
  }
  if (args[0] === "exec") {
    const own = env.DEPLOY_TEST_REDIS_OWN_RUN_ID || "own-redis";
    if ((env.DEPLOY_TEST_REDIS_STATE || "running") !== "running") return void (reply.code = 1);
    const answer = args.join(" ").includes("/tmp/redis.sock") ? own : env.DEPLOY_TEST_REDIS_URL_RUN_ID || own;
    return out("# Server\nredis_version:7.2.0\nrun_id:" + answer);
  }
  if (args[0] === "diff") return out("");
  if (args[0] === "stop") {
    const name = args.at(-1).replace(/^ctr-/, "");
    await fetch("http://127.0.0.1:" + sfus[name].port + "/stand-in/stop?carry=1");
    return;
  }
  if (args[0] === "inspect" && args.at(-1) === "ctr-redis") {
    const delayed = Number(env.DEPLOY_TEST_REDIS_START_DELAY_CHECKS || 0);
    if (delayed) {
      const looks = readFileSync(env.DEPLOY_TEST_DOCKER_LOG, "utf8").trim().split("\n").filter((line) => {
        const call = JSON.parse(line);
        return call[0] === "inspect" && call.at(-1) === "ctr-redis";
      }).length;
      if (looks <= delayed) return out("created");
    }
    return out(env.DEPLOY_TEST_REDIS_STATE || "running");
  }
  if (args[0] === "inspect") {
    const format = args[2];
    const name = args.at(-1).replace(/^ctr-/, "");
    if (format.includes(".HostConfig.RestartPolicy")) return out((await state(name)).restartPolicy);
    if (format.includes(".State.Running")) {
      const current = await state(name);
      const running = ["running", "restarting"].includes(current.status);
      return out(format.includes("FinishedAt") ? running + " " + current.sourceStartedAt + " 2026-11-25T08:45:00Z" : String(running));
    }
    if (format.includes(".WorkingDir")) return out("/app/packages/sfu");
    if (format.includes(".Config.Env")) {
      if (env.DEPLOY_TEST_FAIL_CONFIG_INSPECT) {
        const calls = readFileSync(logFile, "utf8").trim().split("\n").map(JSON.parse);
        const lastHash = calls.findLastIndex((call) => call[2]?.includes("config-hash"));
        if (lastHash >= 0 && !calls.slice(lastHash + 1, -1).some((call) => call[2]?.includes(".Config.Env"))) return void (reply.code = 1);
      }
      const current = await state(name);
      if (current.envInspectFails) {
        reply.code = 1;
        return;
      }
      return out("SFU_DRAINING=" + current.bootDrained);
    }
    if (format.includes(".State.Status")) {
      const current = await state(name);
      if (current.stateInspectFails) {
        reply.code = 1;
        return;
      }
      if (format.includes(".RestartCount")) return out(current.status + ":" + current.restartCount);
      return out(format.includes(".State.StartedAt") ? current.status + " " + current.startedAt : current.status);
    }
    if (format.includes("config-hash")) {
      if (env.DEPLOY_TEST_FAIL_CONFIG_INSPECT) return void (reply.code = 1);
      return out((await state(name)).configHash);
    }
    if (format.includes(".Image")) {
      const current = await state(name, "image");
      if (current.imageReadFails) {
        reply.code = 1;
        return;
      }
      return out(current.image);
    }
    return out(args.at(-1));
  }
  if (args[0] === "build") {
    if (env.DEPLOY_TEST_BUILD_FAIL) return void (reply.code = 1);
    const tag = args[args.indexOf("-t") + 1];
    tags[tag] = tag.includes("-canary:") ? "sha256:canary-build" : "sha256:candidate-build";
    return writeFileSync(tagsFile, JSON.stringify(tags));
  }
  if (
    args[0] === "image" &&
    args[1] === "inspect" &&
    env.DEPLOY_TEST_NO_COMMIT_IMAGES &&
    /:[0-9a-f]{12}$/.test(args.at(-1)) &&
    !(args.at(-1) in tags)
  ) {
    reply.code = 1;
    return;
  }
  const untaggedService = env.DEPLOY_TEST_UNTAGGED_SERVICE_BUILDS && /^vm-sfu-[a-z]+$/.test(args.at(-1));
  if (args[0] === "image" && args[1] === "inspect" && (/:rollback-/.test(args.at(-1)) || untaggedService) && !(args.at(-1) in tags)) {
    reply.code = 1;
    return;
  }
  if (args[0] === "image" && args[1] === "inspect") {
    if (args[3]?.includes("health-deploy-id")) return out("deploy-id");
    return args[2] === "-f" ? out(tags[args.at(-1)] || (args.at(-1).startsWith("sha256:") ? args.at(-1) : "sha256:target")) : undefined;
  }
  if (args[0] === "tag") {
    if (env.DEPLOY_TEST_FAIL_IMAGE_TAG === args.slice(1).join(" ")) return void (reply.code = 1);
    tags[args[2]] = tags[args[1]] || args[1];
    writeFileSync(tagsFile, JSON.stringify(tags));
    for (const name of Object.keys(sfus)) {
      if (args[2] === "vm-" + name || args[2].endsWith("-" + name)) {
        await fetch("http://127.0.0.1:" + sfus[name].port + "/stand-in/tagged?to=" + encodeURIComponent(args[2])).catch(() => undefined);
      }
    }
    if (env.DEPLOY_TEST_TERM_ON_CANDIDATE_TAG && /:candidate-sfu-/.test(args[2])) process.kill(ppid, "SIGTERM");
    return;
  }
  if (args[0] === "update") {
    const name = args.at(-1).replace(/^ctr-/, "");
    const policy = (args.find((arg) => arg.startsWith("--restart=")) || "").slice("--restart=".length);
    await fetch("http://127.0.0.1:" + sfus[name].port + "/stand-in/update?restart=" + encodeURIComponent(policy));
    return;
  }
  if (args[0] === "run") {
    const image = args[args.indexOf("--entrypoint") + 2];
    const target = Object.keys(sfus).find((name) => args.at(-1).endsWith(":" + sfus[name].port));
    if (target && (env.DEPLOY_TEST_BAD_IMAGES || "").split(",").includes((await state(target)).image)) {
      reply.err += "FAIL canary: zero RTP in both directions\n";
      if (env.DEPLOY_TEST_KILL_ON_CANARY_FAILURE) process.kill(ppid, "SIGKILL");
      reply.code = 1;
      return;
    }
    if ((env.DEPLOY_TEST_NO_BUNDLE || "").split(",").includes(image)) {
      reply.err += "Error: Cannot find module '/app/packages/sfu/dist/canary-call.mjs'\n";
      reply.code = 1;
      return;
    }
    if (target) await fetch("http://127.0.0.1:" + sfus[target].port + "/stand-in/canary", { method: "POST" });
    return;
  }
};

const parse = (message) => {
  const [ppid, count, ...rest] = message.split(FIELD_END).slice(0, -1);
  const args = rest.slice(0, Number(count));
  const env = Object.fromEntries(rest.slice(Number(count)).map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
  return { ppid: Number(ppid), args, env };
};

const token = randomUUID();

const serve = (socket) => {
  socket.setEncoding("utf8");
  socket.on("error", () => socket.destroy());
  let message = "";
  socket.on("data", async (chunk) => {
    message += chunk;
    if (!message.endsWith(MESSAGE_END)) return;
    const reply = { code: 0, out: "", err: "" };
    try {
      const call = parse(message.slice(0, -1));
      if (call.env.DEPLOY_TEST_DOCKER_TOKEN !== token) return void socket.destroy();
      await answer(call, reply);
    } catch (error) {
      reply.code = 1;
      reply.err += `docker stand-in: ${error.stack}\n`;
    }
    socket.end(`${reply.code}\n${reply.err}${MESSAGE_END}${reply.out}${MESSAGE_END}`);
  });
};

let listening;
export const dockerStandInEnv = () =>
  (listening ??= new Promise((resolve, reject) => {
    const server = createServer(serve);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      resolve({ DEPLOY_TEST_DOCKER_PORT: String(server.address().port), DEPLOY_TEST_DOCKER_TOKEN: token });
    });
  }));
