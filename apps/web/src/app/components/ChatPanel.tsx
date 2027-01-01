"use client";

import { AI_DEFAULT_MODELS, AI_PROVIDERS, getResponseProvider } from "@conclave/ai/models";

import {
  AudioLines,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Lock,
  Paperclip,
  Send,
  Settings2,
  X,
} from "lucide-react";
import ChatMessageRow from "./ChatMessageRow";
import ChatReactionViewer from "./ChatReactionViewer";
import { toRenderableReactions } from "../lib/chat-reactions";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Avatar } from "@conclave/ui-tokens/web";
import type { ConclaveAssistantApiKeyPromptState } from "../hooks/useMeetChat";
import type {
  ChatGifAttachment,
  ChatMessage,
  ChatReplyPreview,
  SendChatMessageOptions,
} from "../lib/types";
import {
  getCommandSuggestions,
  TTS_MAX_TEXT_LENGTH,
} from "../lib/chat-commands";
import {
  CHAT_IMAGE_ACCEPT,
  CHAT_IMAGE_SIZE_MESSAGE,
  CHAT_IMAGE_TYPE_MESSAGE,
  MAX_CHAT_IMAGE_BYTES,
  pickClipboardImagePreferringSupported,
  formatChatImageSize,
  isSupportedChatImageType,
  prepareChatImageFile,
} from "../lib/chat-images";
import type { SendChatImage } from "../lib/chat-image-upload";
import {
  type AssistantChatMessage,
  type AssistantCardAnswer,
  type ConclaveAssistantModel,
  CONCLAVE_ASSISTANT_NAME,
  CONCLAVE_ASSISTANT_USER_ID,
  CONCLAVE_MENTION_TOKEN,
  isConclaveAssistantModel,
} from "../lib/conclave-assistant";
import { extractEmbedUrls } from "../lib/link-embeds";
import { findPrivateRecipient, type MentionableParticipant } from "../lib/private-chat";
import { formatDisplayName } from "../lib/utils";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "./ai-elements/conversation";
import { ChatComposerLinkPreview } from "./ChatLinkEmbedView";
import GifPicker from "./GifPicker";
import AiModelSelect from "./AiModelSelect";
import { useAiModels } from "../hooks/useAiModels";
import RoomAiSettings from "./RoomAiSettings";
import { configureRoomAiForFeature, type RoomAiController } from "../hooks/useRoomAi";
import PanelNoticeSlot from "./PanelNoticeSlot";
import PanelHeader, { PANEL_ICON_BUTTON_CLASS } from "./PanelHeader";


type MentionInputMode = "at" | "dm";

interface ChatPanelProps {
  roomAi?: RoomAiController;
  onOpenAiSettings?: () => void;
  messages: ChatMessage[];
  chatInput: string;
  onInputChange: (value: string) => void;
  onSend: (content: string, options?: SendChatMessageOptions) => void;
  onSendGif: (gif: ChatGifAttachment) => void;
  onSendImage: SendChatImage;
  onClose: () => void;
  currentUserId: string;
  isChatLocked?: boolean;
  isDmEnabled?: boolean;
  areImageAttachmentsEnabled?: boolean;
  isAdmin?: boolean;
  assistantEnabled?: boolean;
  assistantApiKeyPrompt?: ConclaveAssistantApiKeyPromptState;
  onSubmitAssistantApiKey?: (
    apiKey: string,
    model: ConclaveAssistantModel,
  ) => void;
  onCancelAssistantApiKey?: () => void;
  onAssistantToolApproval?: (
    answerId: string,
    decision: AssistantCardAnswer,
  ) => void;
  mentionableParticipants?: MentionableParticipant[];
  replyTarget?: ChatReplyPreview | null;
  onReply?: (message: ChatMessage) => void;
  onCancelReply?: () => void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
  isReactionsDisabled?: boolean;
  resolveDisplayName?: (userId: string) => string;
  activeTtsMessageId?: string | null;
  onReplayTtsMessage?: (message: ChatMessage) => void;
  onStopTts?: () => void;
  hasClonedTtsVoice?: boolean;
  isTtsDisabled?: boolean;
  isCallStruggling?: boolean;
}

type LocalRenderChatMessage = ChatMessage & {
  clientRenderKey?: string;
};

const getMessageRenderKey = (message: ChatMessage): string =>
  (message as LocalRenderChatMessage).clientRenderKey ?? message.id;

function ChatPanel({
  roomAi,
  onOpenAiSettings,
  messages,
  chatInput,
  onInputChange,
  onSend,
  onSendGif,
  onSendImage,
  onClose,
  currentUserId,
  isChatLocked = false,
  isDmEnabled = true,
  areImageAttachmentsEnabled = true,
  isAdmin = false,
  assistantEnabled = true,
  assistantApiKeyPrompt = {
    visible: false,
    error: null,
    model: AI_DEFAULT_MODELS.assistant,
  },
  onSubmitAssistantApiKey,
  onCancelAssistantApiKey,
  onAssistantToolApproval,
  mentionableParticipants = [],
  replyTarget = null,
  onReply,
  onCancelReply,
  onToggleReaction,
  isReactionsDisabled = false,
  resolveDisplayName,
  activeTtsMessageId = null,
  onReplayTtsMessage,
  onStopTts,
  hasClonedTtsVoice = false,
  isTtsDisabled = false,
  isCallStruggling = false,
}: ChatPanelProps) {
  const privateLabelId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const pendingImageUrlRef = useRef<string | null>(null);
  const sendAnimationTimeoutRef = useRef<number | null>(null);
  const messageAnimationsRef = useRef<Map<string, boolean> | null>(null);
  const messageNodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const highlightTimeoutRef = useRef<number | null>(null);
  const [activeCommandIndex, setActiveCommandIndex] = useState(0);
  const [activeMentionIndex, setActiveMentionIndex] = useState(0);
  const [reactionViewerMessageId, setReactionViewerMessageId] = useState<
    string | null
  >(null);
  const resolveReactorName = useCallback(
    (userId: string) => resolveDisplayName?.(userId) ?? "Someone",
    [resolveDisplayName],
  );
  const [isSendAnimating, setIsSendAnimating] = useState(false);
  const [pendingImage, setPendingImage] = useState<{
    file: File;
    previewUrl: string;
  } | null>(null);
  const [imageUploadProgress, setImageUploadProgress] = useState(0);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [isImageUploading, setIsImageUploading] = useState(false);
  // Image preparation is async, so its staging step reads these refs rather
  // than state captured when the paste or pick began.
  const isImageUploadingRef = useRef(false);
  const imagePrepGenerationRef = useRef(0);
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  const [assistantApiKeyInput, setAssistantApiKeyInput] = useState("");
  const [assistantModel, setAssistantModel] = useState<ConclaveAssistantModel>(
    assistantApiKeyPrompt.model,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const assistantCatalog = useAiModels(roomAi, { enabled: assistantApiKeyPrompt.visible, provider: getResponseProvider(assistantModel), apiKey: assistantApiKeyInput });
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const [composerEmbedUrl, setComposerEmbedUrl] = useState<string | null>(null);
  const [dismissedEmbedUrl, setDismissedEmbedUrl] = useState<string | null>(
    null,
  );
  const isChatDisabled = isChatLocked && !isAdmin;
  const replyToMessage = isChatDisabled ? undefined : onReply;
  const toggleReaction =
    !isChatDisabled && (!isReactionsDisabled || isAdmin)
      ? onToggleReaction
      : undefined;
  const isImagePickerDisabled =
    isChatDisabled || !areImageAttachmentsEnabled || isImageUploading;
  const imagePickerLabel = areImageAttachmentsEnabled
    ? "Attach or paste image"
    : "Image attachments disabled by host";
  const setMessageNode = useCallback((id: string, node: HTMLDivElement | null) => {
    if (node) messageNodeRefs.current.set(id, node);
    else messageNodeRefs.current.delete(id);
  }, []);
  const scrollToMessage = useCallback((id: string) => {
    const node = messageNodeRefs.current.get(id);
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMessageId(id);
    if (highlightTimeoutRef.current !== null) {
      window.clearTimeout(highlightTimeoutRef.current);
    }
    highlightTimeoutRef.current = window.setTimeout(() => {
      setHighlightedMessageId(null);
    }, 900);
  }, []);

  const commandSuggestions = getCommandSuggestions(chatInput);
  const showCommandSuggestions =
    !isChatDisabled && chatInput.startsWith("/") && commandSuggestions.length > 0;
  const isPickingCommand =
    showCommandSuggestions && !chatInput.slice(1).includes(" ");

  const ttsComposer = useMemo(() => {
    const match = chatInput.match(/^\/tts(?:\s+([\s\S]*))?$/i);
    if (!match || match[1] === undefined) return null;
    const length = match[1].trim().length;
    return { length, overLimit: length > TTS_MAX_TEXT_LENGTH };
  }, [chatInput]);

  const privateRecipient = useMemo(
    () => (isChatDisabled || !isDmEnabled ? null : findPrivateRecipient(chatInput, mentionableParticipants)),
    [chatInput, isChatDisabled, isDmEnabled, mentionableParticipants],
  );

  const mentionContext = useMemo<{ mode: MentionInputMode; query: string } | null>(() => {
    if (isChatDisabled || !isDmEnabled) return null;
    const value = chatInput.trimStart();

    if (value.startsWith("@")) {
      const raw = value.slice(1);
      if (/\s/.test(raw)) return null;
      return {
        mode: "at",
        query: raw.toLowerCase(),
      };
    }

    const dmTargetMatch = value.match(/^\/dm\s*([^\s]*)$/i);
    if (!dmTargetMatch) return null;
    return {
      mode: "dm",
      query: (dmTargetMatch[1] || "").toLowerCase(),
    };
  }, [chatInput, isChatDisabled, isDmEnabled]);
  const mentionMode = mentionContext?.mode ?? null;
  const mentionQuery = mentionContext?.query ?? null;

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const normalizedMentionQuery = mentionQuery.replace(/[^a-z0-9._-]/g, "");
    return mentionableParticipants
      .filter((participant) => {
        if (!mentionQuery) return true;
        const displayNameMatch = participant.displayName
          .toLowerCase()
          .includes(mentionQuery);
        const mentionTokenMatch = participant.mentionToken
          .toLowerCase()
          .includes(normalizedMentionQuery);
        return displayNameMatch || mentionTokenMatch;
      })
      .sort((left, right) => {
        const leftStartsWith = left.mentionToken
          .toLowerCase()
          .startsWith(normalizedMentionQuery);
        const rightStartsWith = right.mentionToken
          .toLowerCase()
          .startsWith(normalizedMentionQuery);
        if (leftStartsWith !== rightStartsWith) {
          return leftStartsWith ? -1 : 1;
        }
        return left.displayName.localeCompare(right.displayName);
      });
  }, [mentionQuery, mentionableParticipants]);

  const showMentionSuggestions =
    !showCommandSuggestions && mentionQuery !== null && mentionSuggestions.length > 0;

  const showConclaveSuggestion = useMemo(() => {
    if (!assistantEnabled || isChatDisabled || showCommandSuggestions) {
      return false;
    }
    const match = chatInput.match(/(?:^|\s)@([A-Za-z]*)$/);
    if (!match) return false;
    return CONCLAVE_MENTION_TOKEN.toLowerCase().startsWith(
      (match[1] ?? "").toLowerCase(),
    );
  }, [assistantEnabled, isChatDisabled, showCommandSuggestions, chatInput]);

  const applyConclaveSuggestion = useCallback(() => {
    const next = chatInput.replace(
      /((?:^|\s)@)[A-Za-z]*$/,
      `$1${CONCLAVE_MENTION_TOKEN} `,
    );
    onInputChange(next === chatInput ? `@${CONCLAVE_MENTION_TOKEN} ` : next);
    textareaRef.current?.focus();
  }, [chatInput, onInputChange]);

  const startConclavePrompt = useCallback(() => {
    onInputChange(`@${CONCLAVE_MENTION_TOKEN} `);
    textareaRef.current?.focus();
  }, [onInputChange]);

  const [assistantKeyPending, setAssistantKeyPending] = useState(false);
  const [assistantKeyError, setAssistantKeyError] = useState<string | null>(
    null,
  );
  const submitAssistantApiKey = useCallback(async () => {
    if (assistantKeyPending) return;
    setAssistantKeyPending(true);
    setAssistantKeyError(null);
    try {
      if (roomAi) {
        const error = await configureRoomAiForFeature(
          roomAi,
          { [getResponseProvider(assistantModel)]: assistantApiKeyInput },
          assistantModel,
        );
        if (error) {
          setAssistantKeyError(error);
          return;
        }
      }
      onSubmitAssistantApiKey?.(
        roomAi ? "" : assistantApiKeyInput,
        assistantModel,
      );
      setAssistantApiKeyInput("");
    } finally {
      setAssistantKeyPending(false);
    }
  }, [
    assistantKeyPending,
    roomAi,
    assistantApiKeyInput,
    assistantModel,
    onSubmitAssistantApiKey,
  ]);

  const cancelAssistantApiKey = useCallback(() => {
    setAssistantApiKeyInput("");
    setAssistantKeyError(null);
    onCancelAssistantApiKey?.();
  }, [onCancelAssistantApiKey]);

  useEffect(() => {
    if (window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (!assistantApiKeyPrompt.visible) {
      setAssistantApiKeyInput("");
    }
  }, [assistantApiKeyPrompt.visible]);

  useEffect(() => {
    setAssistantModel(assistantApiKeyPrompt.model);
  }, [assistantApiKeyPrompt.model, assistantApiKeyPrompt.visible]);

  useEffect(() => {
    setActiveCommandIndex(0);
    setActiveMentionIndex(0);
  }, [chatInput]);

  useEffect(
    () => () => {
      if (sendAnimationTimeoutRef.current !== null) {
        window.clearTimeout(sendAnimationTimeoutRef.current);
      }
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (replyTarget) {
      textareaRef.current?.focus();
    }
  }, [replyTarget]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 112)}px`;
  }, [chatInput]);

  useEffect(() => {
    const [firstUrl] = extractEmbedUrls(chatInput, 1);
    if (!firstUrl) {
      setComposerEmbedUrl(null);
      return;
    }
    const handle = window.setTimeout(() => setComposerEmbedUrl(firstUrl), 450);
    return () => window.clearTimeout(handle);
  }, [chatInput]);

  useEffect(() => {
    if (
      dismissedEmbedUrl &&
      composerEmbedUrl &&
      composerEmbedUrl !== dismissedEmbedUrl
    ) {
      setDismissedEmbedUrl(null);
    }
  }, [composerEmbedUrl, dismissedEmbedUrl]);

  const clearPendingImage = useCallback(() => {
    imagePrepGenerationRef.current += 1;
    setIsPreparingImage(false);
    if (pendingImageUrlRef.current) {
      URL.revokeObjectURL(pendingImageUrlRef.current);
      pendingImageUrlRef.current = null;
    }
    setPendingImage(null);
    setImageUploadProgress(0);
    setImageUploadError(null);
    if (imageInputRef.current) imageInputRef.current.value = "";
  }, []);

  useEffect(
    () => () => {
      imagePrepGenerationRef.current += 1;
      if (pendingImageUrlRef.current) {
        URL.revokeObjectURL(pendingImageUrlRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!areImageAttachmentsEnabled && pendingImage && !isImageUploading) {
      clearPendingImage();
    }
  }, [
    areImageAttachmentsEnabled,
    clearPendingImage,
    isImageUploading,
    pendingImage,
  ]);

  const stageImage = useCallback(
    (file: File): boolean => {
      setImageUploadError(null);
      if (!areImageAttachmentsEnabled) {
        setImageUploadError("Image attachments are disabled by the host.");
        return false;
      }
      if (isImageUploadingRef.current) {
        setImageUploadError("Wait for the current image to finish uploading.");
        return false;
      }
      if (!isSupportedChatImageType(file.type)) {
        setImageUploadError(CHAT_IMAGE_TYPE_MESSAGE);
        return false;
      }
      if (file.size <= 0 || file.size > MAX_CHAT_IMAGE_BYTES) {
        setImageUploadError(CHAT_IMAGE_SIZE_MESSAGE);
        return false;
      }
      if (pendingImageUrlRef.current) {
        URL.revokeObjectURL(pendingImageUrlRef.current);
      }
      const previewUrl = URL.createObjectURL(file);
      pendingImageUrlRef.current = previewUrl;
      setPendingImage({ file, previewUrl });
      setImageUploadProgress(0);
      textareaRef.current?.focus();
      return true;
    },
    [areImageAttachmentsEnabled],
  );

  const prepareAndStageImage = useCallback(
    async (file: File): Promise<boolean> => {
      const generation = ++imagePrepGenerationRef.current;
      setIsPreparingImage(true);
      const prepared = await prepareChatImageFile(file).catch(() => null);
      if (generation !== imagePrepGenerationRef.current) return false;
      setIsPreparingImage(false);
      if (!prepared) {
        setImageUploadError(CHAT_IMAGE_TYPE_MESSAGE);
        return false;
      }
      return stageImage(prepared);
    },
    [stageImage],
  );

  const handleImageSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    void prepareAndStageImage(file).then((staged) => {
      if (!staged) input.value = "";
    });
  };

  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const file = pickClipboardImagePreferringSupported(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      void prepareAndStageImage(file);
    },
    [prepareAndStageImage],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isChatDisabled || isImageUploading || isPreparingImage) return;
    if (ttsComposer && (ttsComposer.overLimit || isTtsDisabled)) return;
    if (chatInput.trim() || pendingImage) {
      setIsSendAnimating(true);
      if (sendAnimationTimeoutRef.current !== null) {
        window.clearTimeout(sendAnimationTimeoutRef.current);
      }
      sendAnimationTimeoutRef.current = window.setTimeout(() => {
        setIsSendAnimating(false);
      }, 240);
      if (pendingImage) {
        isImageUploadingRef.current = true;
        setIsImageUploading(true);
        setImageUploadProgress(0);
        setImageUploadError(null);
        const outcome = await onSendImage(
          pendingImage.file,
          chatInput.trim(),
          setImageUploadProgress,
        ).finally(() => {
          isImageUploadingRef.current = false;
        });
        setIsImageUploading(false);
        if (outcome === "sent") {
          clearPendingImage();
          onInputChange("");
          setDismissedEmbedUrl(null);
        } else if (outcome === "failed") {
          setImageUploadError("Couldn’t send this image. Try again.");
        }
        return;
      }
      const [firstUrl] = extractEmbedUrls(chatInput, 1);
      const suppressEmbeds = Boolean(firstUrl) && firstUrl === dismissedEmbedUrl;
      onSend(chatInput, suppressEmbeds ? { suppressEmbeds: true } : undefined);
      setImageUploadError(null);
      onInputChange("");
      setDismissedEmbedUrl(null);
    }
  };

  const handleSendGif = (gif: ChatGifAttachment) => {
    if (isChatDisabled) return;
    onSendGif(gif);
    setImageUploadError(null);
    onInputChange("");
    setDismissedEmbedUrl(null);
  };

  const applyMentionSuggestion = (index: number) => {
    const suggestion = mentionSuggestions[index];
    if (!suggestion || !mentionMode) return;
    const nextValue =
      mentionMode === "dm"
        ? `/dm ${suggestion.mentionToken} `
        : `@${suggestion.mentionToken} `;
    onInputChange(nextValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      if (replyTarget && onCancelReply) {
        onCancelReply();
        return;
      }
      onClose();
      return;
    }

    if (showConclaveSuggestion && !showMentionSuggestions) {
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        applyConclaveSuggestion();
        return;
      }
    }

    if (showMentionSuggestions) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveMentionIndex((prev) => (prev + 1) % mentionSuggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveMentionIndex((prev) =>
          (prev - 1 + mentionSuggestions.length) % mentionSuggestions.length
        );
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        applyMentionSuggestion(activeMentionIndex);
        return;
      }
    }

    if (showCommandSuggestions) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveCommandIndex((prev) =>
          (prev + 1) % commandSuggestions.length
        );
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveCommandIndex((prev) =>
          (prev - 1 + commandSuggestions.length) % commandSuggestions.length
        );
        return;
      }
      if (isPickingCommand && (e.key === "Tab" || e.key === "Enter")) {
        const command = commandSuggestions[activeCommandIndex];
        const isExactMatch =
          command &&
          chatInput.trim().toLowerCase() === `/${command.label}`;
        if (e.key === "Enter" && isExactMatch) {
          return;
        }
        e.preventDefault();
        if (command) {
          onInputChange(command.insertText);
        }
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit(e);
    }
  };

  const messageAnimations = useMemo(() => {
    const previous = messageAnimationsRef.current;
    const next = new Map<string, boolean>(
      messages.map((message) => {
        const key = getMessageRenderKey(message);
        // Keep the original flag so new messages do not invalidate older rows.
        const animate =
          !settingsOpen && previous !== null && (previous.get(key) ?? true);
        return [key, animate];
      }),
    );
    messageAnimationsRef.current = next;
    return next;
  }, [messages, settingsOpen]);

  return (
    <div
      className="safe-area-pt safe-area-pb fixed right-0 top-0 bottom-0 z-40 flex w-full sm:w-[360px] flex-col border-l border-white/10 bg-[#18181b] animate-panel-in"
      style={{ fontFamily: "'PolySans Trial', sans-serif" }}
    >
      <PanelHeader title="Chat" onClose={onClose} closeLabel="Close chat" closeTitle="Close chat (Esc)">
        {roomAi ? (
          <button
            type="button"
            aria-label="Room AI settings"
            aria-expanded={settingsOpen}
            title="Room AI settings"
            onClick={() => (onOpenAiSettings ? onOpenAiSettings() : setSettingsOpen((open) => !open))}
            className={PANEL_ICON_BUTTON_CLASS}
          >
            <Settings2 size={16} />
          </button>
        ) : null}
      </PanelHeader>
      <PanelNoticeSlot />

      {settingsOpen && roomAi ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <RoomAiSettings
            controller={roomAi}
            onClose={() => setSettingsOpen(false)}
          />
        </div>
      ) : messages.length === 0 ? (
        <div className="web-chat-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-4">
          {(() => {
            const restricted =
              isChatLocked && !isAdmin
                ? {
                    icon: <Lock size={20} strokeWidth={1.75} />,
                    title: "Chat is locked",
                    body: "The host has paused messaging. You'll be able to chat when it reopens.",
                  }
                : null;

            if (restricted) {
              return (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-[#a1a1aa]">
                    {restricted.icon}
                  </div>
                  <div className="max-w-[16rem] space-y-1.5">
                    <p className="text-[14px] font-semibold text-[#fafafa]">
                      {restricted.title}
                    </p>
                    <p className="text-[12.5px] leading-relaxed text-[#a1a1aa]">
                      {restricted.body}
                    </p>
                  </div>
                </div>
              );
            }

            return (
              <div className="flex h-full flex-col items-center justify-center gap-5 px-8 text-center">
                <div
                  aria-hidden="true"
                  className="flex w-full max-w-[14rem] flex-col gap-2 [mask-image:linear-gradient(to_bottom,transparent,#000_55%)]"
                >
                  <div className="flex items-end gap-2">
                    <div className="h-6 w-6 shrink-0 rounded-full bg-white/[0.06]" />
                    <div className="h-7 w-32 rounded-[16px] rounded-bl-md bg-white/[0.05]" />
                  </div>
                  <div className="flex justify-end">
                    <div className="h-7 w-24 rounded-[16px] rounded-br-md bg-[#F95F4A]/25" />
                  </div>
                  <div className="flex items-end gap-2">
                    <div className="h-6 w-6 shrink-0 rounded-full bg-white/[0.06]" />
                    <div className="flex h-7 items-center gap-1 rounded-[16px] rounded-bl-md bg-white/[0.05] px-3">
                      <span className="web-chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#a1a1aa]/70" />
                      <span className="web-chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#a1a1aa]/70" />
                      <span className="web-chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#a1a1aa]/70" />
                    </div>
                  </div>
                </div>
                <div className="max-w-[15rem] space-y-1.5">
                  <p className="text-[14px] font-semibold text-[#fafafa]">
                    No messages yet
                  </p>

                </div>
                {assistantEnabled && !isChatDisabled ? (
                  <div className="flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      onClick={startConclavePrompt}
                      className="inline-flex items-center gap-2 rounded-full border border-[#F95F4A]/30 bg-[#F95F4A]/[0.08] px-3 py-1.5 text-[12.5px] font-medium text-[#fafafa] transition-colors hover:bg-[#F95F4A]/[0.14]"
                    >
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#F95F4A] text-[10px] font-semibold text-white">
                        C
                      </span>
                      Ask Conclave AI anything
                    </button>

                  </div>
                ) : null}
              </div>
            );
          })()}
        </div>
      ) : (
        <Conversation className="min-h-0 flex-1">
          <ConversationContent className="gap-0 px-4 py-4">
            {messages.map((message, index) => {
              const renderKey = getMessageRenderKey(message);
              const isAssistant =
                (message as AssistantChatMessage).isAssistant ||
                message.userId === CONCLAVE_ASSISTANT_USER_ID;
              return (
                <ChatMessageRow
                  key={renderKey}
                  message={message}
                  previousMessage={messages[index - 1] ?? null}
                  currentUserId={currentUserId}
                  animateOnMount={messageAnimations.get(renderKey) ?? false}
                  isHighlighted={highlightedMessageId === message.id}
                  isSpeaking={activeTtsMessageId === message.id}
                  onMessageNode={setMessageNode}
                  scrollToMessage={scrollToMessage}
                  onReply={replyToMessage}
                  onToggleReaction={toggleReaction}
                  onViewReactions={setReactionViewerMessageId}
                  resolveReactorName={
                    message.reactions?.length ? resolveReactorName : undefined
                  }
                  onReplayTtsMessage={
                    message.isTts && !isTtsDisabled ? onReplayTtsMessage : undefined
                  }
                  onStopTts={message.isTts ? onStopTts : undefined}
                  onAssistantToolApproval={
                    isAssistant ? onAssistantToolApproval : undefined
                  }
                />
              );
            })}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
      )}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="shrink-0 border-t border-white/10 px-3 py-3"
      >
        <div className="relative">
          {(showConclaveSuggestion || showMentionSuggestions) && (
            <div className="absolute bottom-full left-0 right-0 z-10 mb-2 max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-[#232327] p-1">
              {showConclaveSuggestion && (
                <button
                  type="button"
                  onClick={applyConclaveSuggestion}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F95F4A] text-[11px] font-semibold text-white">
                    C
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[13px] font-medium text-[#fafafa]">
                      {CONCLAVE_ASSISTANT_NAME}
                    </span>
                    <span className="truncate text-[11px] text-[#a1a1aa]">
                      Ask the meeting AI · everyone sees the reply
                    </span>
                  </span>
                </button>
              )}
              {showMentionSuggestions &&
                mentionSuggestions.map((participant, index) => {
                const isActive = index === activeMentionIndex;
                return (
                  <button
                    key={participant.userId}
                    type="button"
                    onClick={() => applyMentionSuggestion(index)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
                      isActive ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"
                    }`}
                  >
                    <Avatar
                      name={participant.displayName}
                      id={participant.userId}
                      size={24}
                    />
                    <span className="truncate text-[13px] font-medium text-[#fafafa]">
                      {participant.displayName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {showCommandSuggestions && (
            <div className="absolute bottom-full left-0 right-0 z-10 mb-2 max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-[#232327] p-1">
              {commandSuggestions.map((command, index) => {
                const isActive = index === activeCommandIndex;
                return (
                  <button
                    key={command.id}
                    type="button"
                    onClick={() => onInputChange(command.insertText)}
                    className={`w-full rounded-lg px-2.5 py-2 text-left transition-colors ${
                      isActive ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[#fafafa]">
                        /{command.label}
                      </span>
                      <span className="shrink-0 text-[11px] text-[#a1a1aa]">
                        {command.usage}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] leading-snug text-[#a1a1aa]">
                      {command.description}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
          {assistantApiKeyPrompt.visible && !isChatDisabled && !settingsOpen && (
            <div className="mb-2 max-h-[55vh] overflow-y-auto rounded-2xl border border-white/10 bg-white/[0.04] p-3">
              <div className="mb-2.5 flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-semibold text-[#fafafa]">
                      Connect assistant
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={cancelAssistantApiKey}
                  className="shrink-0 rounded-md p-1 text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-[#fafafa]"
                  aria-label="Dismiss Conclave AI key prompt"
                >
                  <X size={14} strokeWidth={1.8} />
                </button>
              </div>

              <div className="mb-3">
                <AiModelSelect
                  value={assistantModel}
                  onChange={(value) => {
                    if (isConclaveAssistantModel(value)) {
                      if (
                        getResponseProvider(value) !==
                        getResponseProvider(assistantModel)
                      )
                        setAssistantApiKeyInput("");
                      setAssistantModel(value);
                    }
                  }}
                  models={assistantCatalog.models}
                  loading={assistantCatalog.loading}
                  error={assistantCatalog.error}
                  onRefresh={assistantCatalog.refresh}
                  label="Model"
                  disabled={assistantKeyPending}
                />
              </div>
              <div className="flex gap-2">
                {roomAi?.state[getResponseProvider(assistantModel)].source && !assistantApiKeyPrompt.replacePersonalKey ? <span className="flex flex-1 items-center gap-1.5 text-[11px] text-[#91cbb0]"><CheckCircle2 size={13} />{roomAi.state[getResponseProvider(assistantModel)].source === "deployment" ? "Conclave key" : "Room key"}</span> : (
                <input
                  type="password"
                  disabled={assistantKeyPending}
                  value={assistantApiKeyInput}
                  onChange={(event) =>
                    setAssistantApiKeyInput(event.target.value)
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void submitAssistantApiKey();
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      cancelAssistantApiKey();
                    }
                  }}
                  aria-label={`${AI_PROVIDERS[getResponseProvider(assistantModel)].label} ${roomAi ? "room" : "session"} API key`}
                  placeholder={
                    getResponseProvider(assistantModel) === "anthropic"
                      ? "sk-ant-…"
                      : "sk-…"
                  }
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/25 px-2.5 py-1.5 text-[12.5px] text-[#fafafa] outline-none transition-colors placeholder:text-[#71717a] focus:border-[#F95F4A]/60"
                />
                )}
                <button
                  type="button"
                  onClick={submitAssistantApiKey}
                    disabled={
                      assistantKeyPending ||
                      (roomAi && (!roomAi.connected || !roomAi.ready)) ||
                      (!assistantApiKeyInput.trim() &&
                        !roomAi?.state[getResponseProvider(assistantModel)]
                          .source)
                    }
                    className="shrink-0 rounded-lg bg-[#F95F4A] px-3 py-1.5 text-[12px] font-semibold text-white transition-[background-color,opacity] hover:bg-[#ff725f] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {roomAi?.state[getResponseProvider(assistantModel)]
                      .source && !assistantApiKeyInput.trim()
                      ? "Continue"
                      : assistantKeyPending
                        ? "Connecting…"
                        : roomAi
                          ? "Share & connect"
                          : "Connect"}
                  </button>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              {roomAi ? (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="mt-2 text-[11px] text-[#d4d4d8] hover:text-white"
                >
                  Room settings
                </button>
              ) : null}

              {assistantKeyError || assistantApiKeyPrompt.error ? (
                <p role="alert" className="mt-2 text-[11.5px] text-red-300">
                  {assistantKeyError || assistantApiKeyPrompt.error}
                </p>
              ) : (
                <a
                  href={AI_PROVIDERS[getResponseProvider(assistantModel)].keysUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#a1a1aa]/70 transition-colors hover:text-[#a1a1aa]"
                >
                  Get key
                  <ExternalLink size={11} strokeWidth={1.9} />
                </a>
              )}              </div>

            </div>
          )}
          {replyTarget && !isChatDisabled && (
            <div className="mb-2 flex items-stretch gap-2.5 overflow-hidden rounded-xl bg-white/[0.04] pr-1.5">
              <span
                className="w-[3px] shrink-0 bg-[#F95F4A]"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 py-1.5">
                <p className="truncate text-[11.5px] text-[#a1a1aa]">
                  Replying to{" "}
                  <span className="font-semibold text-[#F95F4A]">
                    {replyTarget.userId === currentUserId
                      ? "yourself"
                      : formatDisplayName(replyTarget.displayName)}
                  </span>
                </p>
                <p className="flex min-w-0 items-center gap-1 truncate text-[12.5px] text-[#fafafa]/70">
                  {replyTarget.hasGif || replyTarget.hasImage ? (
                    <ImageIcon size={12} strokeWidth={1.75} className="shrink-0" />
                  ) : null}
                  <span className="min-w-0 flex-1 truncate">
                    {replyTarget.hasGif
                      ? "GIF"
                      : replyTarget.hasImage
                        ? "Image"
                        : replyTarget.content}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={onCancelReply}
                aria-label="Cancel reply"
                title="Cancel reply"
                className="my-1.5 shrink-0 self-center rounded-md p-1 text-[#a1a1aa] transition-colors hover:bg-white/[0.08] hover:text-[#fafafa]"
              >
                <X size={14} strokeWidth={2} />
              </button>
            </div>
          )}
          {composerEmbedUrl &&
          dismissedEmbedUrl !== composerEmbedUrl &&
          !pendingImage &&
          !isChatDisabled ? (
            <ChatComposerLinkPreview
              url={composerEmbedUrl}
              onDismiss={() => setDismissedEmbedUrl(composerEmbedUrl)}
            />
          ) : null}
          {isPreparingImage && !pendingImage && !isChatDisabled ? (
            <p role="status" className="mb-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[11.5px] text-[#a1a1aa]">
              Preparing image…
            </p>
          ) : null}
          {pendingImage && !isChatDisabled ? (
            <div className="mb-2 overflow-hidden rounded-xl border border-white/10 bg-white/[0.04]">
              <div className="flex items-center gap-3 p-2">
                <img
                  src={pendingImage.previewUrl}
                  alt="Selected attachment preview"
                  className="h-14 w-14 shrink-0 rounded-lg bg-black/30 object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-medium text-[#fafafa]">
                    {pendingImage.file.name}
                  </p>
                  <p role="status" className="mt-0.5 text-[11px] text-[#a1a1aa]">
                    {formatChatImageSize(pendingImage.file.size)}
                    {isImageUploading && imageUploadProgress > 0
                      ? ` · Uploading ${imageUploadProgress}%`
                      : " · Ready to send"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearPendingImage}
                  disabled={isImageUploading}
                  aria-label="Remove selected image"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#a1a1aa] transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
                >
                  <X size={15} strokeWidth={1.9} />
                </button>
              </div>
              {isImageUploading ? (
                <div className="h-0.5 bg-white/[0.06]">
                  <div
                    className="h-full w-full origin-left bg-[#F95F4A] transition-transform duration-150"
                    style={{
                      transform: `scaleX(${Math.max(2, imageUploadProgress) / 100})`,
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {imageUploadError ? (
            <p role="alert" className="mb-2 px-1 text-[11.5px] text-red-300">
              {imageUploadError}
            </p>
          ) : null}
          {ttsComposer && !isChatDisabled ? (
            <div className="mb-2 flex items-center gap-2 rounded-xl bg-white/[0.04] px-2.5 py-1.5">
              <AudioLines
                size={13}
                strokeWidth={2}
                className="shrink-0 text-[#F95F4A]"
              />
              <p className="min-w-0 flex-1 truncate text-[11.5px] text-[#a1a1aa]">
                {isTtsDisabled ? (
                  "TTS is disabled by the host in this room."
                ) : (
                  <>
                    Spoken aloud to everyone
                    <span className="text-[#a1a1aa]/60">
                      {" · "}
                      {hasClonedTtsVoice ? "your voice" : "system voice"}
                    </span>
                  </>
                )}
              </p>
              {!isTtsDisabled ? (
                <span
                  className={`shrink-0 text-[11px] tabular-nums ${
                    ttsComposer.overLimit
                      ? "font-semibold text-[#f97066]"
                      : "text-[#a1a1aa]/70"
                  }`}
                >
                  {ttsComposer.length} / {TTS_MAX_TEXT_LENGTH}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="relative flex items-end gap-2 rounded-2xl border border-white/10 bg-white/[0.04] py-2 pl-3 pr-2 transition-colors focus-within:border-white/20 focus-within:bg-white/[0.055]">
            {privateRecipient ? (
              <p
                id={privateLabelId}
                className="pointer-events-none absolute -top-2 left-3 isolate max-w-[calc(100%-1.5rem)] truncate px-1 text-[11px] font-medium leading-4 text-amber-300/80 before:absolute before:inset-x-0 before:top-0 before:-z-10 before:h-2 before:bg-[#18181b]"
              >
                Private to {privateRecipient.displayName}
              </p>
            ) : null}
            <input
              ref={imageInputRef}
              type="file"
              accept={CHAT_IMAGE_ACCEPT}
              onChange={handleImageSelected}
              className="sr-only"
              tabIndex={-1}
              aria-label="Attach an image"
            />
            <button
              type="button"
              onClick={() => {
                if (roomAi?.ready && !roomAi.state.openai.source)
                  setSettingsOpen(true);
                else imageInputRef.current?.click();
              }}
              disabled={isImagePickerDisabled}
              aria-label={imagePickerLabel}
              title={imagePickerLabel}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-[#fafafa] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Paperclip size={17} strokeWidth={1.8} />
            </button>
            <GifPicker disabled={isChatDisabled || privateRecipient !== null} showHint={!isCallStruggling && !assistantApiKeyPrompt.visible && !settingsOpen} onSelect={handleSendGif} />
            <textarea
              ref={textareaRef}
              value={chatInput}
              aria-describedby={privateRecipient ? privateLabelId : undefined}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                isChatLocked && !isAdmin
                    ? "Chat locked by host"
                    : "Send a message"
              }
              maxLength={1000}
              disabled={isChatDisabled}
              rows={1}
              className="max-h-28 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1 text-[13.5px] leading-5 text-[#fafafa] placeholder:text-[#a1a1aa] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={
                isChatDisabled ||
                isImageUploading ||
                isPreparingImage ||
                (!chatInput.trim() && !pendingImage) ||
                Boolean(ttsComposer && (ttsComposer.overLimit || isTtsDisabled))
              }
              aria-label="Send message"
              title="Send message"
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F95F4A] text-white transition-[background-color,filter,opacity] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-[#a1a1aa] disabled:brightness-100 ${
                isSendAnimating ? "web-chat-send-active" : ""
              }`}
            >
              <Send size={18} strokeWidth={1.75} />
            </button>
          </div>
          {!areImageAttachmentsEnabled && !isChatDisabled ? (
            <p className="mt-1.5 px-1 text-[11px] text-[#a1a1aa]">
              Image attachments are disabled by the host.
            </p>
          ) : null}
        </div>
      </form>

      {reactionViewerMessageId ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Message reactions"
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget)
              setReactionViewerMessageId(null);
          }}
        >
          <ChatReactionViewer
            reactions={toRenderableReactions(
              messages.find((message) => message.id === reactionViewerMessageId)
                ?.reactions,
              currentUserId,
            )}
            currentUserId={currentUserId}
            resolveDisplayName={resolveReactorName}
            onClose={() => setReactionViewerMessageId(null)}
          />
        </div>
      ) : null}
    </div>
  );
}

export default ChatPanel;
