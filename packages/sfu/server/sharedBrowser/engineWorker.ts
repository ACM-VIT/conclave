import { parentPort, workerData } from "node:worker_threads";
import { tsImport } from "tsx/esm/api";
import type { EngineSettings, FromEngine, ToEngine } from "./engineProtocol.js";

const port = parentPort!;

const { EngineHost } = (await tsImport("./engineHost.ts", import.meta.url)) as typeof import("./engineHost.js");

const host = new EngineHost(workerData as EngineSettings, (message: FromEngine) => port.postMessage(message));

port.on("message", (message: ToEngine) => host.receive(message));
