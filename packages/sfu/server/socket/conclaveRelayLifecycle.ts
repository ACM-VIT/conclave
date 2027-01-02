import type { Server as SocketIOServer } from "socket.io";
import { stageChannelOf } from "./stageChannel.js";

const CONCLAVE_BOT_USER_ID = "conclave-assistant";
const CONCLAVE_BOT_DISPLAY_NAME = "Conclave";
const CONCLAVE_INTERRUPTED_MESSAGE = "Conclave was interrupted.";

export type UnfinishedConclaveAnswers = Map<string, { channelId: string }>;

export const trackConclaveAnswerPacket = (
  unfinishedAnswers: UnfinishedConclaveAnswers,
  packet: { id: string; channelId: string; done: boolean },
): void => {
  if (packet.done) {
    unfinishedAnswers.delete(packet.id);
    return;
  }

  unfinishedAnswers.set(packet.id, { channelId: packet.channelId });
};

export const interruptUnfinishedConclaveAnswers = (
  io: SocketIOServer,
  unfinishedAnswers: UnfinishedConclaveAnswers,
): void => {
  const timestamp = Date.now();

  for (const [id, answer] of unfinishedAnswers) {
    io.to(stageChannelOf(answer.channelId)).emit("conclaveMessage", {
      id,
      userId: CONCLAVE_BOT_USER_ID,
      displayName: CONCLAVE_BOT_DISPLAY_NAME,
      content: CONCLAVE_INTERRUPTED_MESSAGE,
      timestamp,
      done: true,
      errored: true,
    });
  }

  unfinishedAnswers.clear();
};
