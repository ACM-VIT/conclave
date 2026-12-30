import { z } from "zod";

const KIND_INFO = 2;
const KIND_SCENE = 3;
const KIND_RESOURCES = 4;
const HEADER_BYTES = 11;
const SCENE_WIDTH_AT = 8;
const SCENE_HEIGHT_AT = 12;
const SCENE_HEAD_BYTES = 16;

const infoPayload = z.object({ t: z.string() });

export type SceneEnvelope =
    | { kind: "reset" }
    | { kind: "alive" }
    | { kind: "resources"; batch: Buffer }
    | { kind: "scene"; sequence: number; width: number; height: number; scene: Buffer };

export const readSceneEnvelope = (envelope: Buffer): SceneEnvelope | null => {
    if (envelope.length < HEADER_BYTES) return null;
    const payload = envelope.subarray(HEADER_BYTES);
    if (envelope[0] === KIND_RESOURCES) return { kind: "resources", batch: payload };
    if (envelope[0] === KIND_SCENE) {
        if (payload.length < SCENE_HEAD_BYTES) return null;
        return {
            kind: "scene",
            sequence: envelope.readUInt32LE(3),
            width: payload.readUInt32LE(SCENE_WIDTH_AT),
            height: payload.readUInt32LE(SCENE_HEIGHT_AT),
            scene: payload,
        };
    }
    if (envelope[0] !== KIND_INFO) return null;
    let raw: unknown;
    try {
        raw = JSON.parse(payload.toString("utf8"));
    } catch {
        return null;
    }
    const info = infoPayload.safeParse(raw);
    if (!info.success) return null;
    return { kind: info.data.t === "sceneReset" ? "reset" : "alive" };
};
