import type { TranscriptSpeaker } from "../../types.js";
import { pcm16LeToBase64 } from "./pcm.js";

const TRANSCRIPT_AUDIO_BATCH_TARGET_SAMPLES = 6000;
export const TRANSCRIPT_TURN_CHECK_INTERVAL_MS = 200;

const PCM16_BYTES_PER_SAMPLE = 2;
const SPEECH_RMS_THRESHOLD = 0.0005;
const SPEECH_HANGOVER_MS = 450;
const TURN_PAUSE_MS = 800;

export type TranscriptAudioBatchSink = {
  sendAudioChunk: (audio: string, speaker: TranscriptSpeaker) => boolean;
  clearAudio: (speaker: TranscriptSpeaker) => boolean;
};

export class TranscriptAudioBatcher {
  private pendingChunks: Buffer[] = [];
  private pendingSampleCount = 0;
  private lastSpeechAt = Number.NEGATIVE_INFINITY;
  private turnOpen = false;

  constructor(
    private readonly options: {
      speaker: TranscriptSpeaker;
      sink: TranscriptAudioBatchSink;
      now?: () => number;
      batchTargetSamples?: number;
      speechRmsThreshold?: number;
      speechHangoverMs?: number;
    },
  ) {}

  pushPcm(pcm: Buffer): boolean {
    if (pcm.length === 0) return false;
    if (!this.isSpeechPcm(pcm)) {
      this.endPausedTurn();
      return false;
    }
    this.turnOpen = true;
    this.pendingChunks.push(pcm);
    this.pendingSampleCount += Math.floor(pcm.length / PCM16_BYTES_PER_SAMPLE);
    if (this.pendingSampleCount >= this.batchTargetSamples) {
      this.flushQueuedAudio();
    }
    return true;
  }

  endPausedTurn(): boolean {
    const quietMs = this.now() - this.lastSpeechAt;
    if (!this.turnOpen || quietMs <= this.speechHangoverMs) return false;
    this.flushQueuedAudio();
    return quietMs >= TURN_PAUSE_MS && this.endTurn();
  }

  endTurn(): boolean {
    if (!this.turnOpen) return false;
    this.flushQueuedAudio();
    this.turnOpen = false;
    this.options.sink.clearAudio(this.options.speaker);
    return true;
  }

  private flushQueuedAudio(): void {
    if (this.pendingSampleCount === 0) return;
    const merged = Buffer.concat(this.pendingChunks);
    this.pendingChunks = [];
    this.pendingSampleCount = 0;
    this.options.sink.sendAudioChunk(
      pcm16LeToBase64(merged),
      this.options.speaker,
    );
  }

  private isSpeechPcm(pcm: Buffer): boolean {
    let sumSquares = 0;
    let samples = 0;
    for (
      let offset = 0;
      offset + PCM16_BYTES_PER_SAMPLE <= pcm.length;
      offset += PCM16_BYTES_PER_SAMPLE
    ) {
      const normalized = pcm.readInt16LE(offset) / 32768;
      sumSquares += normalized * normalized;
      samples += 1;
    }
    const rms = samples === 0 ? 0 : Math.sqrt(sumSquares / samples);
    const now = this.now();
    if (rms >= this.speechRmsThreshold) this.lastSpeechAt = now;
    return now - this.lastSpeechAt <= this.speechHangoverMs;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private get batchTargetSamples(): number {
    return (
      this.options.batchTargetSamples ?? TRANSCRIPT_AUDIO_BATCH_TARGET_SAMPLES
    );
  }

  private get speechRmsThreshold(): number {
    return this.options.speechRmsThreshold ?? SPEECH_RMS_THRESHOLD;
  }

  private get speechHangoverMs(): number {
    return this.options.speechHangoverMs ?? SPEECH_HANGOVER_MS;
  }
}
