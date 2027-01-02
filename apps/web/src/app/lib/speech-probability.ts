import { loadRnnoiseWasm } from "./noise-cancellation";

export const SPEECH_FRAME = 480;

export type SpeechProbability = (samples: Float32Array, start: number) => number;

type Rnnoise = {
  memory: WebAssembly.Memory;
  emscripten_stack_init: () => void;
  __wasm_call_ctors: () => void;
  malloc: (bytes: number) => number;
  rnnoise_create: (model: number) => number;
  rnnoise_process_frame: (state: number, output: number, input: number) => number;
};

const PCM_SCALE = 32_767;
const FRAME_BYTES = SPEECH_FRAME * Float32Array.BYTES_PER_ELEMENT;

const openRnnoise = async (): Promise<SpeechProbability> => {
  const { instance } = await WebAssembly.instantiate(await loadRnnoiseWasm(), {
    env: {
      emscripten_memcpy_big: (to: number, from: number, bytes: number) => {
        new Uint8Array(rnnoise.memory.buffer).copyWithin(to, from, from + bytes);
      },
      emscripten_resize_heap: () => 0,
      __assert_fail: () => {
        throw new Error("The speech model failed");
      },
    },
  });
  const rnnoise = instance.exports as Rnnoise;
  rnnoise.emscripten_stack_init();
  rnnoise.__wasm_call_ctors();
  const state = rnnoise.rnnoise_create(0);
  const input = rnnoise.malloc(FRAME_BYTES);
  const output = rnnoise.malloc(FRAME_BYTES);
  return (samples, start) => {
    const frame = new Float32Array(rnnoise.memory.buffer, input, SPEECH_FRAME);
    for (let i = 0; i < SPEECH_FRAME; i += 1) frame[i] = samples[start + i] * PCM_SCALE;
    return rnnoise.rnnoise_process_frame(state, output, input);
  };
};

let opening: Promise<SpeechProbability> | null = null;

export const loadSpeechProbability = (): Promise<SpeechProbability> => {
  opening ??= openRnnoise().catch((error: unknown) => {
    opening = null;
    throw error;
  });
  return opening;
};
