"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { assistantCompanies, type ConsentCompany } from "../lib/ai-consent";
import type {
  ChatGifAttachment,
  ChatImageAttachment,
  ChatMessage,
  ChatMessageReaction,
  ChatReplyPreview,
  SendChatMessageOptions,
} from "../lib/types";
import { applyLocalReactionToggle } from "../lib/chat-reactions";
import {
  createLocalChatMessage,
  formatActionContent,
  getHelpText,
  normalizeChatMessage,
  parseChatCommand,
  TTS_MAX_TEXT_LENGTH,
} from "../lib/chat-commands";
import {
  CHAT_IMAGE_MODERATION_BLOCKED_CODE,
  CHAT_IMAGE_MODERATION_BLOCKED_MESSAGE,
  CHAT_IMAGE_SIZE_MESSAGE,
  CHAT_IMAGE_TYPE_MESSAGE,
  MAX_CHAT_IMAGE_BYTES,
  isSupportedChatImageType,
} from "../lib/chat-images";
import { replaceEmojiShortcodesInMessage } from "../lib/emoji-shortcodes";
import { unconfirmedMessageId } from "../lib/public-chat";
import {
  peopleCalled,
  removeFromCall,
  whyNotRemovable,
  type PersonInCall,
} from "../lib/remove-person";
import { ServerError } from "../lib/server-error";
import {
  AiConsentRequiredError,
  ConclaveAssistantApiKeyRequiredError,
  type AssistantChatMessage,
  type ConclaveAssistantModel,
  type ConclaveAssistantRelayPacket,
  type ConclaveAssistantHistoryItem,
  type AssistantToolApproval,
  type AssistantCardAnswer,
  type AssistantToolApprovalDecision,
  CONCLAVE_ASSISTANT_GLOBAL_MODEL,
  CONCLAVE_ASSISTANT_NAME,
  CONCLAVE_ASSISTANT_USER_ID,
  completeAssistantTasks,
  messagesForAi,
  mergeAssistantTask,
  parseConclaveMention,
  streamConclaveAssistant,
  type StreamConclaveAssistantResult,
} from "../lib/conclave-assistant";
import { logCallError } from "../lib/call-error-capture";
import { emitWithAckTimeout } from "../lib/socket-ack";
import type { AiConsentController } from "./useAiConsent";

export interface ConclaveAssistantContext {
  transcript: string;
  transcriptActive: boolean;
}

export interface ConclaveAssistantApiKeyPromptState {
  visible: boolean;
  replacePersonalKey?: boolean;
  error: string | null;
  model: ConclaveAssistantModel;
}

const DIRECT_MESSAGE_INTENT_PATTERN =
  /^(?:@\S+\s+[\s\S]+|\/dm\s+\S+\s+[\s\S]+)$/i;
const CONCLAVE_AUTHORIZATION_TIMEOUT_MS = 8000;
const CHAT_ACK_TIMEOUT_MS = 10_000;
const CHAT_IMAGE_AUTHORIZATION_TIMEOUT_MS = 8000;
const CHAT_IMAGE_UPLOAD_TIMEOUT_MS = 30_000;

type LocalRenderChatMessage = ChatMessage & {
  clientRenderKey?: string;
};

export type AssistantOutcome =
  | "posted"
  | "needs_key"
  | "needs_approval"
  | "declined"
  | "failed"
  | "cancelled";

interface PendingConclaveAssistantRequest {
  answerId: string;
  questionMessageId: string;
  question: string;
  history: ConclaveAssistantHistoryItem[];
  context: ConclaveAssistantContext;
}

interface UseMeetChatOptions
  extends Pick<AiConsentController, "confirmAiUse" | "agreedCompanies" | "agreeAfterRefusal"> {
  socketRef: React.MutableRefObject<Socket | null>;
  roomId: string;
  isInMeeting: boolean;
  currentUserId?: string;
  currentUserDisplayName?: string;
  isObserverMode?: boolean;
  isChatLocked?: boolean;
  isAdmin?: boolean;
  isDmEnabled?: boolean;
  areImageAttachmentsEnabled?: boolean;
  isMuted?: boolean;
  isCameraOff?: boolean;
  onToggleMute?: () => void;
  onToggleCamera?: () => void;
  onSetHandRaised?: (raised: boolean) => void;
  onLeaveRoom?: () => void;
  onTtsMessage?: (payload: {
    userId: string;
    displayName: string;
    text: string;
    ttsVoiceToken?: string;
    messageId?: string;
  }) => void;
  getOutgoingVoiceToken?: () => Promise<string | undefined>;
  isTtsDisabled?: boolean;
  assistantEnabled?: boolean;
  getAssistantContext?: () => ConclaveAssistantContext;
  getPeopleInCall?: () => PersonInCall[];
}

const nobodyInCall = (): PersonInCall[] => [];

export function useMeetChat({
  socketRef,
  roomId,
  isInMeeting,
  currentUserId = "local-user",
  currentUserDisplayName = "You",
  isObserverMode = false,
  isChatLocked = false,
  isAdmin = false,
  isDmEnabled = true,
  areImageAttachmentsEnabled = true,
  isMuted,
  isCameraOff,
  onToggleMute,
  onToggleCamera,
  onSetHandRaised,
  onLeaveRoom,
  onTtsMessage,
  getOutgoingVoiceToken,
  isTtsDisabled,
  assistantEnabled = true,
  getAssistantContext,
  confirmAiUse,
  agreedCompanies,
  agreeAfterRefusal,
  getPeopleInCall = nobodyInCall,
}: UseMeetChatOptions) {
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatOverlayMessages, setChatOverlayMessages] = useState<ChatMessage[]>(
    [],
  );
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [chatInput, setChatInput] = useState("");
  const [replyTarget, setReplyTarget] = useState<ChatReplyPreview | null>(null);
  const [assistantApiKeyPrompt, setAssistantApiKeyPrompt] =
    useState<ConclaveAssistantApiKeyPromptState>({
      visible: false,
      error: null,
      model: CONCLAVE_ASSISTANT_GLOBAL_MODEL,
    });
  const isChatOpenRef = useRef(false);
  const chatMessagesRef = useRef<ChatMessage[]>([]);
  const currentMeetingRef = useRef(new AbortController());
  const assistantApiKeyRef = useRef("");
  const assistantModelChosenRef = useRef(false);
  const assistantModelRef = useRef<ConclaveAssistantModel>(
    CONCLAVE_ASSISTANT_GLOBAL_MODEL,
  );
  const pendingAssistantRequestRef =
    useRef<PendingConclaveAssistantRequest | null>(null);
  const pendingToolApprovalsRef = useRef<
    Map<
      string,
      {
        request: PendingConclaveAssistantRequest;
        approval: AssistantToolApproval;
      }
    >
  >(new Map());

  const pendingRemovalsRef = useRef<Map<string, PersonInCall[]>>(new Map());
  const getPeopleInCallRef = useRef(getPeopleInCall);

  useEffect(() => {
    getPeopleInCallRef.current = getPeopleInCall;
  }, [getPeopleInCall]);

  useEffect(() => {
    chatMessagesRef.current = chatMessages;
  }, [chatMessages]);

  const appendLocalMessage = useCallback(
    (content: string) => {
      setChatMessages((prev) => [...prev, createLocalChatMessage(content)]);
    },
    [setChatMessages],
  );

  const patchAssistantMessage = useCallback(
    (
      answerId: string,
      patch:
        | Partial<AssistantChatMessage>
        | ((message: AssistantChatMessage) => Partial<AssistantChatMessage>),
    ) => {
      setChatMessages((prev) =>
        prev.map((message) =>
          message.id === answerId
            ? {
                ...message,
                ...(typeof patch === "function" ? patch(message) : patch),
              }
            : message,
        ),
      );
    },
    [setChatMessages],
  );

  const requestConclaveAuthorization = useCallback(
    (answerId: string, questionMessageId: string): Promise<{ token: string }> => {
      const socket = socketRef.current;
      if (!socket) {
        return Promise.reject(new Error("Conclave is not connected."));
      }

      return new Promise((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          reject(new Error("Conclave authorization timed out."));
        }, CONCLAVE_AUTHORIZATION_TIMEOUT_MS);

        socket.emit(
          "conclave:authorize",
          {
            id: answerId,
            questionMessageId,
          },
          (response: { token?: string } | { error: string }) => {
            window.clearTimeout(timeoutId);
            if (!response || "error" in response) {
              reject(
                new ServerError(
                  response?.error || "Conclave could not authorize this answer.",
                ),
              );
              return;
            }
            if (!response.token) {
              reject(new Error("Conclave authorization response was empty."));
              return;
            }
            resolve({ token: response.token });
          },
        );
      });
    },
    [socketRef],
  );

  const relayConclavePacket = useCallback(
    (packet: ConclaveAssistantRelayPacket) => {
      socketRef.current?.emit("conclaveAnswer", packet);
    },
    [socketRef],
  );

  const relayFinalConclavePacket = useCallback(
    (packet: ConclaveAssistantRelayPacket): Promise<boolean> =>
      new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket) {
          resolve(false);
          return;
        }
        emitWithAckTimeout(
          socket,
          CHAT_ACK_TIMEOUT_MS,
          () => resolve(false),
          "conclaveAnswer",
          packet,
          ({ success }: { success: boolean }) => resolve(success),
        );
      }),
    [socketRef],
  );

  const startConclaveStream = useCallback(
    (
      request: PendingConclaveAssistantRequest,
      apiKey?: string,
      model?: ConclaveAssistantModel,
      githubIssueApproval?: {
        decision: AssistantToolApprovalDecision;
        approval: AssistantToolApproval;
      },
    ): Promise<AssistantOutcome> => {
      const { signal } = currentMeetingRef.current;
      let hasRoomTheAnswer = Promise.resolve(false);
      patchAssistantMessage(
        request.answerId,
        githubIssueApproval
          ? {
              content: "",
              assistantStatus: "streaming",
              toolApproval: undefined,
            }
          : {
              content: "",
              assistantStatus: "streaming",
              reasoning: "",
              reasoningStatus: undefined,
              tasks: [],
              toolApproval: undefined,
            },
      );

      const requestAnswer = (companies: ConsentCompany[]) => requestConclaveAuthorization(
        request.answerId,
        request.questionMessageId,
      )
        .then(({ token }) =>
          streamConclaveAssistant({
            answerId: request.answerId,
            question: request.question,
            relayToken: token,
            agreedCompanies: companies,
            apiKey,
            model,
            history: request.history,
            transcript: request.context.transcript,
            transcriptActive: request.context.transcriptActive,
            signal,
            githubIssueApproval,
            onDelta: (fullText) => {
              if (signal.aborted) return;
              patchAssistantMessage(request.answerId, { content: fullText });
            },
            onReasoning: (fullReasoning) => {
              if (signal.aborted) return;
              patchAssistantMessage(request.answerId, {
                reasoning: fullReasoning,
                reasoningStatus: "streaming",
              });
            },
            onReasoningDone: () => {
              if (signal.aborted) return;
              patchAssistantMessage(request.answerId, {
                reasoningStatus: "done",
              });
            },
            onTask: (task) => {
              if (signal.aborted) return;
              setChatMessages((prev) =>
                prev.map((message) =>
                  message.id === request.answerId
                    ? {
                        ...(message as AssistantChatMessage),
                        tasks: mergeAssistantTask(
                          (message as AssistantChatMessage).tasks,
                          task,
                        ),
                      }
                    : message,
                ),
              );
            },
            onApproval: (approval) => {
              if (signal.aborted) return;
              pendingToolApprovalsRef.current.set(request.answerId, {
                request,
                approval,
              });
              patchAssistantMessage(request.answerId, {
                assistantStatus: "approval_required",
                reasoningStatus: "done",
                toolApproval: approval,
              });
            },
            onRelay: (packet) => {
              if (signal.aborted) return;
              if (packet.done) hasRoomTheAnswer = relayFinalConclavePacket(packet);
              else relayConclavePacket(packet);
            },
            onDone: (finalText) => {
              if (signal.aborted) return;
              patchAssistantMessage(request.answerId, {
                content: finalText.trim() || "I didn't catch anything to answer.",
                assistantStatus: "done",
                reasoningStatus: "done",
              });
              setChatMessages((prev) =>
                prev.map((message) =>
                  message.id === request.answerId
                    ? {
                        ...(message as AssistantChatMessage),
                        tasks: completeAssistantTasks(
                          (message as AssistantChatMessage).tasks,
                        ),
                      }
                    : message,
                ),
              );
            },
          }),
        );

      const requestAnswerOnceAgreed = async (): Promise<StreamConclaveAssistantResult | null> => {
        for (;;) {
          const companies = agreedCompanies("assistant");
          try {
            return await requestAnswer(companies);
          } catch (error) {
            if (!(error instanceof AiConsentRequiredError)) throw error;
            if (!(await agreeAfterRefusal("assistant", error.refusal, companies, signal))) {
              return null;
            }
          }
        }
      };

      const dropAnswer = () =>
        setChatMessages((prev) =>
          prev.filter((message) => message.id !== request.answerId),
        );

      return requestAnswerOnceAgreed()
        .then(async (result): Promise<AssistantOutcome> => {
          if (!result || signal.aborted) {
            dropAnswer();
            return signal.aborted ? "cancelled" : "declined";
          }
          if (result.status === "approval_required") return "needs_approval";
          if (result.status === "remove_person") {
            const people = peopleCalled(
              result.name,
              getPeopleInCallRef.current(),
            );
            if (people.length > 0) {
              pendingRemovalsRef.current.set(request.answerId, people);
            }
            patchAssistantMessage(request.answerId, ({ tasks }) => ({
              content:
                people.length > 0
                  ? ""
                  : result.name
                    ? `No one else here is called ${result.name}.`
                    : "Name one person to remove.",
              assistantStatus:
                people.length > 0 ? "approval_required" : "done",
              reasoningStatus: "done",
              tasks: tasks?.filter((task) => task.status === "done"),
              removal: {
                state: people.length > 0 ? "asking" : "settled",
                people,
              },
            }));
            return people.length > 0 ? "needs_approval" : "failed";
          }
          patchAssistantMessage(request.answerId, {
            content:
              result.text.trim() || "I didn't catch anything to answer.",
            assistantStatus: "done",
            reasoningStatus: "done",
            toolApproval: undefined,
          });
          const isPosted = result.status === "done" && (await hasRoomTheAnswer);
          if (signal.aborted) return "cancelled";
          return isPosted ? "posted" : "failed";
        })
        .catch((error): AssistantOutcome => {
          if (signal.aborted) {
            dropAnswer();
            return "cancelled";
          }
          if (
            error instanceof ConclaveAssistantApiKeyRequiredError &&
            assistantApiKeyRef.current === (apiKey ?? "")
          ) {
            assistantApiKeyRef.current = "";
            if (error.model) assistantModelRef.current = error.model;
            pendingAssistantRequestRef.current = request;
            setAssistantApiKeyPrompt({
              visible: true,
              replacePersonalKey: Boolean(apiKey),
              error: error.message,
              model: error.model ?? assistantModelRef.current,
            });
            patchAssistantMessage(request.answerId, {
              content: error.message,
              assistantStatus: "error",
            });
            return "needs_key";
          }
          patchAssistantMessage(request.answerId, {
            content:
              error instanceof Error
                ? error.message
                : "Conclave could not answer right now.",
            assistantStatus: "error",
            toolApproval: undefined,
          });
          return "failed";
        });
    },
    [
      agreeAfterRefusal,
      agreedCompanies,
      patchAssistantMessage,
      relayConclavePacket,
      relayFinalConclavePacket,
      requestConclaveAuthorization,
      setChatMessages,
    ],
  );

  const chosenAssistantModel = useCallback(
    () =>
      assistantApiKeyRef.current || assistantModelChosenRef.current
        ? assistantModelRef.current
        : undefined,
    [],
  );

  const confirmAssistantUse = useCallback(
    async (): Promise<"agreed" | Extract<AssistantOutcome, "declined" | "failed" | "cancelled">> => {
      let hasLoaded = false;
      const { signal } = currentMeetingRef.current;
      const accepted = await confirmAiUse(
        "assistant",
        (room) => {
          hasLoaded = true;
          return assistantCompanies(room, chosenAssistantModel());
        },
        signal,
      );
      if (accepted) return "agreed";
      if (signal.aborted) return "cancelled";
      if (hasLoaded) return "declined";
      if (socketRef.current?.connected) {
        appendLocalMessage("Conclave AI hasn't loaded yet. Try again.");
      }
      return "failed";
    },
    [appendLocalMessage, chosenAssistantModel, confirmAiUse, socketRef],
  );

  const answerRemovalCard = useCallback(
    async (answerId: string, userId: string | null) => {
      const people = pendingRemovalsRef.current.get(answerId);
      if (!people) return;
      pendingRemovalsRef.current.delete(answerId);
      const settle = (content: string) =>
        patchAssistantMessage(answerId, {
          content,
          assistantStatus: "done",
          removal: { state: "settled", people: [] },
        });
      const person = people.find((candidate) => candidate.userId === userId);
      if (!person) {
        settle("Cancelled.");
        return;
      }
      const refusal = whyNotRemovable(person, getPeopleInCall(), isAdmin);
      if (refusal) {
        settle(refusal);
        return;
      }
      patchAssistantMessage(answerId, {
        removal: { state: "removing", people: [person] },
      });
      const error = await removeFromCall(socketRef.current, person);
      settle(
        error
          ? `Couldn’t remove ${person.name}. ${error}`
          : `Removed ${person.name}.`,
      );
    },
    [getPeopleInCall, isAdmin, patchAssistantMessage, socketRef],
  );

  const resolveAssistantToolApproval = useCallback(
    (answerId: string, decision: AssistantCardAnswer) => {
      if (pendingRemovalsRef.current.has(answerId)) {
        void answerRemovalCard(
          answerId,
          typeof decision === "object" ? decision.removeUserId : null,
        );
        return;
      }
      if (typeof decision === "object") return;
      const pending = pendingToolApprovalsRef.current.get(answerId);
      if (!pending) return;
      pendingToolApprovalsRef.current.delete(answerId);
      void startConclaveStream(
        pending.request,
        assistantApiKeyRef.current || undefined,
        chosenAssistantModel(),
        { decision, approval: pending.approval },
      );
    },
    [answerRemovalCard, chosenAssistantModel, startConclaveStream],
  );

  const askConclave = useCallback(
    async (rawQuestion: string, questionMessageId: string): Promise<AssistantOutcome> => {
      if (!assistantEnabled) {
        appendLocalMessage("Conclave AI isn't available in this room.");
        return "failed";
      }

      const question =
        rawQuestion.trim() ||
        "Introduce yourself and briefly tell me what you can help with in this meeting.";

      const history: ConclaveAssistantHistoryItem[] = messagesForAi(
        chatMessagesRef.current,
      )
        .filter(({ id, gif, image }) => id !== questionMessageId && !gif && !image)
        .map((message) => ({
          name: message.displayName,
          isAssistant:
            (message as AssistantChatMessage).isAssistant === true ||
            message.userId === CONCLAVE_ASSISTANT_USER_ID,
          content: message.content,
        }));

      const answerId = `conclave-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      const answerMessage: AssistantChatMessage = {
        id: answerId,
        userId: CONCLAVE_ASSISTANT_USER_ID,
        displayName: CONCLAVE_ASSISTANT_NAME,
        content: "",
        timestamp: Date.now(),
        isAssistant: true,
        assistantStatus: "streaming",
      };
      setChatMessages((prev) => [...prev, answerMessage]);

      const request: PendingConclaveAssistantRequest = {
        answerId,
        questionMessageId,
        question,
        history,
        context: getAssistantContext?.() ?? {
          transcript: "",
          transcriptActive: false,
        },
      };
      return startConclaveStream(
        request,
        assistantApiKeyRef.current || undefined,
        chosenAssistantModel(),
      );
    },
    [
      assistantEnabled,
      appendLocalMessage,
      chosenAssistantModel,
      getAssistantContext,
      setChatMessages,
      startConclaveStream,
    ],
  );

  const submitAssistantApiKey = useCallback(
    (apiKey: string, model: ConclaveAssistantModel) => {
      const trimmed = apiKey.trim();
      assistantApiKeyRef.current = trimmed;
      assistantModelChosenRef.current = true;
      assistantModelRef.current = model;
      const pendingRequest = pendingAssistantRequestRef.current;
      pendingAssistantRequestRef.current = null;
      setAssistantApiKeyPrompt({ visible: false, error: null, model });
      if (pendingRequest) {
        void startConclaveStream(pendingRequest, trimmed || undefined, model);
      }
    },
    [startConclaveStream],
  );

  const cancelAssistantApiKeyPrompt = useCallback(() => {
    pendingAssistantRequestRef.current = null;
    setAssistantApiKeyPrompt({
      visible: false,
      error: null,
      model: assistantModelRef.current,
    });
  }, []);

  useEffect(
    () => () => {
      currentMeetingRef.current.abort();
      currentMeetingRef.current = new AbortController();
      cancelAssistantApiKeyPrompt();
    },
    [cancelAssistantApiKeyPrompt, isInMeeting, roomId],
  );

  const buildOptimisticMessage = useCallback(
    (
      content: string,
      gif?: ChatGifAttachment,
      replyTo?: ChatReplyPreview,
      image?: ChatImageAttachment,
      suppressEmbeds?: boolean,
    ): ChatMessage =>
      normalizeChatMessage({
        id: unconfirmedMessageId(),
        userId: currentUserId,
        displayName: currentUserDisplayName,
        content,
        timestamp: Date.now(),
        ...(gif ? { gif } : {}),
        ...(image ? { image } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(suppressEmbeds ? { suppressEmbeds: true } : {}),
      }).message,
    [currentUserDisplayName, currentUserId],
  );

  const startReply = useCallback((message: ChatMessage) => {
    setReplyTarget({
      id: message.id,
      userId: message.userId,
      displayName: message.displayName,
      content: message.gif
        ? message.gif.title || "GIF"
        : message.image
          ? message.image.fileName || "Image"
          : message.content,
      hasGif: Boolean(message.gif),
      hasImage: Boolean(message.image),
      isDirect: message.isDirect,
      dmTargetUserId: message.dmTargetUserId,
    });
  }, []);

  const cancelReply = useCallback(() => {
    setReplyTarget(null);
  }, []);

  const toggleMessageReaction = useCallback(
    (messageId: string, emoji: string) => {
      const socket = socketRef.current;
      if (!socket) return;
      if (isObserverMode) return;

      let previous: ChatMessageReaction[] | undefined;

      setChatMessages((prev) =>
        prev.map((message) => {
          if (message.id !== messageId) return message;
          previous = message.reactions;
          return {
            ...message,
            reactions: applyLocalReactionToggle(
              message.reactions,
              emoji,
              currentUserId,
            ),
          };
        }),
      );

      socket.emit(
        "chat:react",
        { messageId, emoji },
        (
          response:
            | { success: true; reactions: ChatMessageReaction[] }
            | { error: string },
        ) => {
          const settled =
            "error" in response ? previous : (response.reactions ?? []);

          if ("error" in response) {
            logCallError(
              "[Meets] Failed to toggle message reaction",
              response.error,
            );
          }

          setChatMessages((prev) =>
            prev.map((message) =>
              message.id === messageId
                ? {
                    ...message,
                    reactions: settled?.length ? settled : undefined,
                  }
                : message,
            ),
          );
        },
      );
    },
    [currentUserId, isObserverMode, setChatMessages, socketRef],
  );

  const clearChat = useCallback(() => {
    setChatMessages([]);
    setChatOverlayMessages([]);
    setUnreadCount(0);
    setReplyTarget(null);
  }, [setChatMessages, setChatOverlayMessages, setUnreadCount]);

  const sendChatInternal = useCallback(
    async (
      content: string,
      gif?: ChatGifAttachment,
      replyTo?: ChatReplyPreview,
      image?: ChatImageAttachment,
      suppressEmbeds?: boolean,
    ): Promise<ChatMessage | null> => {
      const trimmedContent = content.trim();
      if (!socketRef.current || (!trimmedContent && !gif && !image)) return null;

      const rawContent =
        trimmedContent || gif?.title || image?.fileName || "Image";
      const isTtsMessage = /^\/tts(?:\s|$)/i.test(rawContent);
      const meeting = currentMeetingRef.current.signal;
      const ttsVoiceToken = isTtsMessage ? await getOutgoingVoiceToken?.() : undefined;
      const socket = socketRef.current;
      if (!socket || meeting.aborted) return null;
      // Expand :name: shortcuts before sending so every client, native
      // included, receives the emoji. TTS text is spoken, so it stays as typed.
      const messageContent =
        isTtsMessage || gif
          ? rawContent
          : replaceEmojiShortcodesInMessage(rawContent);
      const optimisticMessage = buildOptimisticMessage(
        messageContent,
        gif,
        replyTo,
        image,
        suppressEmbeds,
      );
      setChatMessages((prev) => [...prev, optimisticMessage]);

      return new Promise((resolve) => {
        const loseMessage = () => {
          setChatMessages((prev) =>
            prev.filter((message) => message.id !== optimisticMessage.id),
          );
          appendLocalMessage(`This message may not have been sent: "${messageContent}"`);
          resolve(null);
        };
        emitWithAckTimeout(
          socket,
          CHAT_ACK_TIMEOUT_MS,
          loseMessage,
          "sendChat",
          {
            content: messageContent,
            ...(gif ? { gif } : {}),
            ...(image ? { image: { id: image.id } } : {}),
            ...(replyTo ? { replyTo } : {}),
            ...(ttsVoiceToken ? { ttsVoiceToken } : {}),
            ...(suppressEmbeds ? { suppressEmbeds: true } : {}),
          },
          (
            response:
              | { success: boolean; message?: ChatMessage }
              | { error: string },
          ) => {
            if ("error" in response) {
              logCallError("[Meets] Chat error", response.error);
              setChatMessages((prev) =>
                prev.filter((message) => message.id !== optimisticMessage.id),
              );
              appendLocalMessage(response.error);
              resolve(null);
              return;
            }
            if (response.message) {
              const { message, ttsText } = normalizeChatMessage(response.message);
              setChatMessages((prev) => {
                const optimisticIndex = prev.findIndex(
                  (item) => item.id === optimisticMessage.id,
                );
                if (optimisticIndex === -1) {
                  if (prev.some((item) => item.id === message.id)) {
                    return prev;
                  }
                  return [...prev, message];
                }
                const next = [...prev];
                const acknowledgedMessage: LocalRenderChatMessage = {
                  ...message,
                  clientRenderKey: optimisticMessage.id,
                };
                next[optimisticIndex] = acknowledgedMessage;
                return next;
              });
              if (ttsText && !isTtsDisabled) {
                onTtsMessage?.({
                  userId: message.userId,
                  displayName: message.displayName,
                  text: ttsText,
                  ttsVoiceToken: message.ttsVoiceToken,
                  messageId: message.id,
                });
              }
              resolve(message);
              return;
            }
            setChatMessages((prev) =>
              prev.filter((message) => message.id !== optimisticMessage.id),
            );
            resolve(null);
          },
        );
      });
    },
    [
      socketRef,
      onTtsMessage,
      isTtsDisabled,
      appendLocalMessage,
      buildOptimisticMessage,
      getOutgoingVoiceToken,
    ],
  );

  const toggleChat = useCallback(() => {
    setIsChatOpen((prev) => {
      const newValue = !prev;
      isChatOpenRef.current = newValue;
      if (newValue) {
        setUnreadCount(0);
      }
      return newValue;
    });
  }, []);

  const sendQuestion = useCallback(
    async (
      content: string,
      question: string,
      suppressEmbeds = false,
    ): Promise<AssistantOutcome> => {
      const { signal } = currentMeetingRef.current;
      const message = await sendChatInternal(
        content,
        undefined,
        undefined,
        undefined,
        suppressEmbeds,
      );
      if (signal.aborted) return "cancelled";
      return message ? askConclave(question, message.id) : "failed";
    },
    [askConclave, sendChatInternal],
  );

  const deliverChat = useCallback(
    (content: string, options?: SendChatMessageOptions) => {
      if (isObserverMode) return;
      if (isChatLocked && !isAdmin) {
        appendLocalMessage("Chat is locked by the host.");
        return;
      }
      const trimmed = content.trim();
      if (!trimmed) return;

      const suppressEmbeds = options?.suppressEmbeds === true;
      const conclaveQuestion = parseConclaveMention(trimmed);
      if (conclaveQuestion !== null) {
        void sendQuestion(trimmed, conclaveQuestion, suppressEmbeds);
        return;
      }

      if (DIRECT_MESSAGE_INTENT_PATTERN.test(trimmed) && !isDmEnabled) {
        appendLocalMessage("Private messages are disabled by the host.");
        return;
      }

      const parsed = parseChatCommand(trimmed);
      if (parsed) {
        const { command, args } = parsed;
        if (command.id === "help") {
          appendLocalMessage(getHelpText());
          return;
        }
        if (command.id === "clear") {
          clearChat();
          return;
        }
        if (command.id === "tts") {
          if (isTtsDisabled) {
            appendLocalMessage("TTS is disabled by the host in this room.");
            return;
          }
          if (!args) {
            appendLocalMessage("Usage: /tts <text>");
            return;
          }
          if (args.length > TTS_MAX_TEXT_LENGTH) {
            appendLocalMessage(
              `TTS messages are limited to ${TTS_MAX_TEXT_LENGTH} characters. Yours is ${args.length}.`,
            );
            return;
          }
          void sendChatInternal(`/tts ${args}`);
          return;
        }
        if (command.id === "me" || command.id === "action") {
          if (!args) return;
          void sendChatInternal(formatActionContent(args));
          return;
        }
        if (command.id === "raise") {
          onSetHandRaised?.(true);
          return;
        }
        if (command.id === "lower") {
          onSetHandRaised?.(false);
          return;
        }
        if (command.id === "mute") {
          if (isMuted) {
            appendLocalMessage("You're already muted.");
          } else {
            onToggleMute?.();
          }
          return;
        }
        if (command.id === "unmute") {
          if (isMuted === false) {
            appendLocalMessage("You're already unmuted.");
          } else {
            onToggleMute?.();
          }
          return;
        }
        if (command.id === "camera") {
          const mode = args.toLowerCase();
          if (!mode || mode === "toggle") {
            onToggleCamera?.();
            return;
          }
          if (mode === "on") {
            if (isCameraOff === false) {
              appendLocalMessage("Camera is already on.");
            } else {
              onToggleCamera?.();
            }
            return;
          }
          if (mode === "off") {
            if (isCameraOff) {
              appendLocalMessage("Camera is already off.");
            } else {
              onToggleCamera?.();
            }
            return;
          }
          appendLocalMessage("Usage: /camera on|off|toggle");
          return;
        }
        if (command.id === "leave") {
          onLeaveRoom?.();
          return;
        }
      }

      const activeReply = replyTarget ?? undefined;
      if (activeReply) setReplyTarget(null);
      void sendChatInternal(
        trimmed,
        undefined,
        activeReply,
        undefined,
        suppressEmbeds,
      );
    },
    [
      isObserverMode,
      isChatLocked,
      isAdmin,
      isDmEnabled,
      appendLocalMessage,
      clearChat,
      sendChatInternal,
      isMuted,
      isCameraOff,
      onToggleMute,
      onToggleCamera,
      onSetHandRaised,
      onLeaveRoom,
      isTtsDisabled,
      replyTarget,
      sendQuestion,
    ],
  );

  const canAskConclave =
    assistantEnabled && !isObserverMode && (!isChatLocked || isAdmin);

  const sendChat = useCallback(
    async (content: string, options?: SendChatMessageOptions): Promise<void> => {
      const asksConclave =
        canAskConclave && parseConclaveMention(content.trim()) !== null;
      const consent = asksConclave ? await confirmAssistantUse() : "agreed";
      if (consent === "cancelled") return;
      if (consent === "agreed") deliverChat(content, options);
      else setChatInput((current) => current || content);
    },
    [canAskConclave, confirmAssistantUse, deliverChat],
  );

  const askAssistant = useCallback(
    async (content: string): Promise<AssistantOutcome> => {
      const question = parseConclaveMention(content);
      if (question === null || !canAskConclave) return "failed";
      const consent = await confirmAssistantUse();
      return consent === "agreed" ? sendQuestion(content, question) : consent;
    },
    [canAskConclave, confirmAssistantUse, sendQuestion],
  );

  const sendChatGif = useCallback(
    (gif: ChatGifAttachment) => {
      if (isObserverMode) return;
      if (isChatLocked && !isAdmin) {
        appendLocalMessage("Chat is locked by the host.");
        return;
      }
      const activeReply = replyTarget ?? undefined;
      if (activeReply) setReplyTarget(null);
      void sendChatInternal(gif.title || "GIF", gif, activeReply);
    },
    [
      isObserverMode,
      isChatLocked,
      isAdmin,
      appendLocalMessage,
      sendChatInternal,
      replyTarget,
    ],
  );

  const sendChatImage = useCallback(
    async (
      file: File,
      caption: string,
      onProgress?: (progress: number) => void,
    ): Promise<boolean> => {
      if (isObserverMode) return false;
      if (isChatLocked && !isAdmin) {
        appendLocalMessage("Chat is locked by the host.");
        return false;
      }
      if (!areImageAttachmentsEnabled) {
        appendLocalMessage("Image attachments are disabled by the host.");
        return false;
      }
      if (!isSupportedChatImageType(file.type)) {
        appendLocalMessage(CHAT_IMAGE_TYPE_MESSAGE);
        return false;
      }
      if (file.size <= 0 || file.size > MAX_CHAT_IMAGE_BYTES) {
        appendLocalMessage(CHAT_IMAGE_SIZE_MESSAGE);
        return false;
      }

      const socket = socketRef.current;
      if (!socket) {
        appendLocalMessage("Image upload is unavailable while disconnected.");
        return false;
      }

      try {
        const authorization = await new Promise<{
          token: string;
          uploadUrl: string;
          maxBytes: number;
          timeoutMs?: number;
        }>((resolve, reject) => {
          const timeoutId = window.setTimeout(() => {
            reject(new Error("Image upload authorization timed out."));
          }, CHAT_IMAGE_AUTHORIZATION_TIMEOUT_MS);
          socket.emit(
            "chat:imageUploadAuthorize",
            {},
            (
              response:
                | { token: string; uploadUrl: string; maxBytes: number; timeoutMs?: number }
                | { error: string },
            ) => {
              window.clearTimeout(timeoutId);
              if (!response || "error" in response) {
                reject(new ServerError(response?.error || "Image upload unavailable."));
                return;
              }
              resolve(response);
            },
          );
        });

        if (file.size > authorization.maxBytes) {
          throw new Error(CHAT_IMAGE_SIZE_MESSAGE);
        }
        const uploadUrl = new URL(authorization.uploadUrl);
        uploadUrl.searchParams.set("name", file.name);
        const image = await new Promise<ChatImageAttachment>((resolve, reject) => {
          const request = new XMLHttpRequest();
          request.open("POST", uploadUrl.toString());
          request.responseType = "json";
          request.timeout = authorization.timeoutMs ?? CHAT_IMAGE_UPLOAD_TIMEOUT_MS;
          request.setRequestHeader(
            "Authorization",
            `Bearer ${authorization.token}`,
          );
          request.setRequestHeader("Content-Type", file.type);
          request.upload.addEventListener("progress", (event) => {
            if (event.lengthComputable) {
              onProgress?.(Math.round((event.loaded / event.total) * 100));
            }
          });
          request.addEventListener("load", () => {
            const response = request.response as
              | {
                  image?: ChatImageAttachment;
                  code?: string;
                  error?: string;
                }
              | null;
            if (request.status >= 200 && request.status < 300 && response?.image) {
              onProgress?.(100);
              resolve(response.image);
              return;
            }
            reject(
              new Error(
                response?.code === CHAT_IMAGE_MODERATION_BLOCKED_CODE
                  ? CHAT_IMAGE_MODERATION_BLOCKED_MESSAGE
                  : response?.error || "Image upload failed.",
              ),
            );
          });
          request.addEventListener("error", () => {
            reject(new Error("Image upload failed. Check your connection."));
          });
          request.addEventListener("timeout", () => {
            reject(new Error("Image upload timed out. Try again."));
          });
          request.send(file);
        });

        const activeReply = replyTarget ?? undefined;
        const message = await sendChatInternal(
          caption,
          undefined,
          activeReply,
          image,
        );
        if (message && activeReply) setReplyTarget(null);
        return Boolean(message);
      } catch (error) {
        appendLocalMessage(
          error instanceof Error ? error.message : "Image upload failed.",
        );
        return false;
      }
    },
    [
      appendLocalMessage,
      areImageAttachmentsEnabled,
      isAdmin,
      isChatLocked,
      isObserverMode,
      replyTarget,
      sendChatInternal,
      socketRef,
    ],
  );

  return {
    chatMessages,
    setChatMessages,
    chatOverlayMessages,
    setChatOverlayMessages,
    isChatOpen,
    unreadCount,
    setUnreadCount,
    chatInput,
    setChatInput,
    toggleChat,
    sendChat,
    askAssistant,
    sendChatGif,
    sendChatImage,
    isChatOpenRef,
    replyTarget,
    startReply,
    cancelReply,
    toggleMessageReaction,
    assistantApiKeyPrompt,
    submitAssistantApiKey,
    cancelAssistantApiKeyPrompt,
    resolveAssistantToolApproval,
  };
}
