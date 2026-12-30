import { isConfirmedPublicMessage } from "./public-chat";
import type { PersonInCall } from "./remove-person";
import type { ChatMessage, TranscriptSegment } from "./types";
import { DEFAULT_TRANSCRIPT_QA_MODEL } from "@conclave/meeting-core/transcript-models";

import { isResponseModel } from "@conclave/ai/models";
import {
  aiConsentRefusalSchema,
  type AiConsentCompany,
  type AiConsentRefusal,
} from "@conclave/meeting-core/ai-consent";

export const CONCLAVE_ASSISTANT_USER_ID = "conclave-assistant";
export const CONCLAVE_ASSISTANT_NAME = "Conclave";
export const CONCLAVE_MENTION_TOKEN = "Conclave";

export type ConclaveAssistantStatus =
  | "streaming"
  | "approval_required"
  | "done"
  | "error";
type ConclaveAssistantPartStatus = "streaming" | "done";

export const CONCLAVE_ASSISTANT_GLOBAL_MODEL = DEFAULT_TRANSCRIPT_QA_MODEL;

export type ConclaveAssistantModel = string;

export const isConclaveAssistantModel = (
  value: string,
): value is ConclaveAssistantModel =>
  isResponseModel(value);

export interface ConclaveAssistantRelayPacket {
  id: string;
  roomId: string;
  channelId: string;
  requesterUserId: string;
  questionMessageId: string;
  content: string;
  done: boolean;
  reasoning?: string;
  reasoningDone?: boolean;
  tasks?: AssistantTask[];
  errored?: boolean;
  timestamp: number;
  expiresAt: number;
  signature: string;
}

export class ConclaveAssistantApiKeyRequiredError extends Error {
  constructor(message = "AI provider API key required.", readonly model?: ConclaveAssistantModel) {
    super(message);
    this.name = "ConclaveAssistantApiKeyRequiredError";
  }
}

export class AiConsentRequiredError extends Error {
  constructor(readonly refusal: AiConsentRefusal) {
    super("Conclave AI needs your agreement first.");
    this.name = "AiConsentRequiredError";
  }
}

type AssistantTaskKind =
  | "reasoning"
  | "web_search"
  | "transcript"
  | "github_issue"
  | "browser"
  | "answer";

export interface AssistantTask {
  id: string;
  kind: AssistantTaskKind;
  status: "running" | "done";
  query?: string;
}

export interface AssistantToolApproval {
  id: string;
  tool: "create_github_issue";
  title: string;
  body: string;
  token: string;
}

export type AssistantToolApprovalDecision = "approve" | "deny";

export type AssistantCardAnswer =
  | AssistantToolApprovalDecision
  | { removeUserId: string };

export interface AssistantRemoval {
  state: "asking" | "removing" | "settled";
  people: PersonInCall[];
}

export interface AssistantChatMessage extends ChatMessage {
  isAssistant?: boolean;
  assistantStatus?: ConclaveAssistantStatus;
  reasoningStatus?: ConclaveAssistantPartStatus;
  reasoning?: string;
  tasks?: AssistantTask[];
  toolApproval?: AssistantToolApproval;
  removal?: AssistantRemoval;
  isMissingFromRoom?: boolean;
}

export const mergeAssistantTask = (
  tasks: AssistantTask[] | undefined,
  next: AssistantTask,
): AssistantTask[] => {
  const list = tasks ? [...tasks] : [];
  const index = list.findIndex((task) => task.id === next.id);
  if (index === -1) {
    list.push(next);
    return list;
  }
  const previous = list[index];
  list[index] = {
    ...previous,
    ...next,
    status: previous.status === "done" ? "done" : next.status,
    query: next.query ?? previous.query,
  };
  return list;
};

export const completeAssistantTasks = (
  tasks: AssistantTask[] | undefined,
): AssistantTask[] | undefined =>
  tasks?.map((task) =>
    task.status === "done" ? task : { ...task, status: "done" },
  );

export const messagesForAi = (messages: ChatMessage[]): ChatMessage[] =>
  messages.filter((message) => {
    const { removal, assistantStatus, isMissingFromRoom } =
      message as AssistantChatMessage;
    return (
      isConfirmedPublicMessage(message) &&
      !removal &&
      !isMissingFromRoom &&
      assistantStatus !== "streaming"
    );
  });

export interface ConclaveAssistantHistoryItem {
  name?: string;
  isAssistant?: boolean;
  content: string;
}

const MENTION_PATTERN = new RegExp(
  `(^|\\s)@${CONCLAVE_MENTION_TOKEN}\\b[\\s,:]*`,
  "i",
);

export const parseConclaveMention = (content: string): string | null => {
  if (!MENTION_PATTERN.test(content)) return null;
  return content
    .replace(MENTION_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim();
};

export const formatTranscriptForAssistant = (
  segments: TranscriptSegment[],
): string =>
  segments
    .map((segment) => {
      const timestamp = new Date(segment.startMs).toISOString().slice(11, 19);
      return `[${timestamp}] ${segment.speakerDisplayName}: ${segment.text}`;
    })
    .join("\n");

interface StreamConclaveAssistantOptions {
  answerId: string;
  question: string;
  relayToken: string;
  agreedCompanies: readonly AiConsentCompany[];
  apiKey?: string;
  model?: ConclaveAssistantModel;
  history: ConclaveAssistantHistoryItem[];
  transcript: string;
  transcriptActive: boolean;
  signal?: AbortSignal;
  githubIssueApproval?: {
    decision: AssistantToolApprovalDecision;
    approval: AssistantToolApproval;
  };
  onDelta: (fullText: string) => void;
  onReasoning: (fullReasoning: string) => void;
  onReasoningDone?: () => void;
  onTask: (task: AssistantTask) => void;
  onApproval?: (approval: AssistantToolApproval) => void;
  onRelay: (packet: ConclaveAssistantRelayPacket) => void;
  onDone?: (finalText: string) => void;
}

export type StreamConclaveAssistantResult =
  | { status: "done" | "cut_off"; text: string }
  | { status: "approval_required"; approval: AssistantToolApproval }
  | { status: "remove_person"; name: string };

const ASSISTANT_ACCEPT_TIMEOUT_MS = 20_000;
const CONCLAVE_RELAY_MIN_INTERVAL_MS = 350;
const CONCLAVE_RELAY_MIN_CONTENT_DELTA = 160;

type AssistantStreamEvent =
  | {
      type: "delta";
      delta?: string;
      relay?: ConclaveAssistantRelayPacket;
    }
  | {
      type: "reasoning";
      delta?: string;
      done?: boolean;
      relay?: ConclaveAssistantRelayPacket;
    }
  | {
      type: "task";
      task: AssistantTask;
      relay?: ConclaveAssistantRelayPacket;
    }
  | {
      type: "done";
      relay?: ConclaveAssistantRelayPacket;
    }
  | {
      type: "approval";
      approval: AssistantToolApproval;
      relay?: ConclaveAssistantRelayPacket;
    }
  | {
      type: "remove_person";
      name: string;
    }
  | {
      type: "error";
      error?: string;
      code?: string;
      model?: string;
      relay?: ConclaveAssistantRelayPacket;
    };

const parseAssistantStreamEvent = (line: string): AssistantStreamEvent | null => {
  try {
    const parsed = JSON.parse(line) as AssistantStreamEvent;
    if (!parsed || typeof parsed !== "object") return null;
    if (
      parsed.type !== "delta" &&
      parsed.type !== "reasoning" &&
      parsed.type !== "task" &&
      parsed.type !== "approval" &&
      parsed.type !== "remove_person" &&
      parsed.type !== "done" &&
      parsed.type !== "error"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const parseAssistantStreamFrame = (
  frame: string,
): AssistantStreamEvent | null => {
  const trimmed = frame.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(":")) {
    return null;
  }

  const data = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n")
    .trim();

  return parseAssistantStreamEvent(data || trimmed);
};

const postQuestion = async (
  relayToken: string,
  body: object,
  signal: AbortSignal | undefined,
): Promise<Response> => {
  const request = new AbortController();
  const cancel = () => request.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  const limit = setTimeout(
    () => request.abort(new Error("Conclave took too long to answer.")),
    ASSISTANT_ACCEPT_TIMEOUT_MS,
  );
  try {
    return await fetch("/api/conclave/assistant", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${relayToken}`,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
  } finally {
    clearTimeout(limit);
  }
};

export const streamConclaveAssistant = async ({
  answerId,
  question,
  relayToken,
  agreedCompanies,
  apiKey,
  model,
  history,
  transcript,
  transcriptActive,
  signal,
  githubIssueApproval,
  onDelta,
  onReasoning,
  onReasoningDone,
  onTask,
  onApproval,
  onRelay,
  onDone,
}: StreamConclaveAssistantOptions): Promise<StreamConclaveAssistantResult> => {
  const response = await postQuestion(
    relayToken,
    {
      answerId,
      question,
      history,
      transcript,
      transcriptActive,
      agreedCompanies,
      supportsToolApproval: true,
      ...(githubIssueApproval ? { githubIssueApproval } : {}),
      ...(apiKey ? { apiKey } : {}),
      ...(model ? { model } : {}),
    },
    signal,
  );

  if (!response.ok || !response.body) {
    let message = "Conclave could not answer right now.";
    let code = "";
    let resolvedModel: ConclaveAssistantModel | undefined;
    let refusal: AiConsentRefusal | undefined;
    try {
      const data = (await response.json()) as { error?: string; code?: string; model?: string };
      refusal = aiConsentRefusalSchema.safeParse(data).data;
      if (data?.error) message = data.error;
      if (data?.code) code = data.code;
      if (data?.model && isConclaveAssistantModel(data.model)) resolvedModel = data.model;
    } catch {
    }
    if (refusal) throw new AiConsentRequiredError(refusal);
    if (response.status === 428 || code === "api_key_required") {
      throw new ConclaveAssistantApiKeyRequiredError(message, resolvedModel);
    }
    throw new Error(message);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const isSseStream = (response.headers.get("content-type") || "")
    .toLowerCase()
    .includes("text/event-stream");
  let text = "";
  let reasoning = "";
  let pending = "";
  const streamFailure: { error: Error | null } = { error: null };
  let completed = false;
  let pendingApproval: AssistantToolApproval | null = null;
  let personToRemove: string | null = null;
  let lastRelayedAt = 0;
  let lastRelayedStreamedLength = 0;
  let lastRelayedProcessFingerprint = "";

  const packetProcessFingerprint = (
    packet: ConclaveAssistantRelayPacket,
  ): string =>
    [
      packet.reasoningDone ? "rd" : "",
      packet.errored ? "err" : "",
      (packet.tasks ?? [])
        .map((task) => `${task.id}:${task.kind}:${task.status}`)
        .join("|"),
    ].join("~");

  const maybeRelay = (packet: ConclaveAssistantRelayPacket) => {
    const processFingerprint = packetProcessFingerprint(packet);
    const streamedLength =
      packet.content.length + (packet.reasoning?.length ?? 0);

    if (!packet.done && processFingerprint === lastRelayedProcessFingerprint) {
      const now = Date.now();
      const contentDelta = Math.abs(streamedLength - lastRelayedStreamedLength);
      if (
        now - lastRelayedAt < CONCLAVE_RELAY_MIN_INTERVAL_MS &&
        contentDelta < CONCLAVE_RELAY_MIN_CONTENT_DELTA
      ) {
        return;
      }
    }

    onRelay(packet);
    lastRelayedAt = Date.now();
    lastRelayedStreamedLength = streamedLength;
    lastRelayedProcessFingerprint = processFingerprint;
  };

  const handleLine = (line: string) => {
    const event = parseAssistantStreamEvent(line);
    if (!event) return;
    if ("relay" in event && event.relay) {
      maybeRelay(event.relay);
    }
    if (event.type === "delta") {
      text += event.delta ?? "";
      onDelta(text);
      return;
    }
    if (event.type === "reasoning") {
      reasoning += event.delta ?? "";
      if (event.delta) {
        onReasoning(reasoning);
      }
      if (event.done) {
        onReasoningDone?.();
      }
      return;
    }
    if (event.type === "task") {
      onTask(event.task);
      return;
    }
    if (event.type === "approval") {
      pendingApproval = event.approval;
      onApproval?.(event.approval);
      return;
    }
    if (event.type === "remove_person") {
      personToRemove = event.name;
      return;
    }
    if (event.type === "error") {
      const message = event.error || "Conclave could not answer right now.";
      streamFailure.error = event.code === "personal_api_key_rejected"
        ? new ConclaveAssistantApiKeyRequiredError(
            message,
            typeof event.model === "string" && isConclaveAssistantModel(event.model) ? event.model : model,
          )
        : new Error(message);
      return;
    }
    if (event.type === "done") {
      completed = true;
      if (event.relay?.content) {
        text = event.relay.content;
      }
      onReasoningDone?.();
      onDone?.(text);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    const frames = isSseStream ? pending.split(/\r?\n\r?\n/) : pending.split("\n");
    pending = frames.pop() ?? "";
    for (const frame of frames) {
      const event = parseAssistantStreamFrame(frame);
      if (event) handleLine(JSON.stringify(event));
    }
  }
  pending += decoder.decode();
  if (pending.trim()) {
    const event = parseAssistantStreamFrame(pending);
    if (event) handleLine(JSON.stringify(event));
  }
  if (streamFailure.error) {
    throw streamFailure.error;
  }
  if (personToRemove !== null) {
    return { status: "remove_person", name: personToRemove };
  }
  if (!completed && !pendingApproval) {
    onReasoningDone?.();
    onDone?.(text);
  }
  if (pendingApproval) {
    return { status: "approval_required", approval: pendingApproval };
  }
  return { status: completed ? "done" : "cut_off", text };
};
