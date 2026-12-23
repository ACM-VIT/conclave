import { dependencies } from "../../../package.json";

const version = dependencies["@mediapipe/tasks-vision"];
export const TASKS_VISION_WASM_LOCAL_PATH = `/mediapipe/tasks-vision/${version}/wasm`;
export const TASKS_VISION_WASM_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${version}/wasm`;
