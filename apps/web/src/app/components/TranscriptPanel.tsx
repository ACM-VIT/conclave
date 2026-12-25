"use client";

import { AI_PROVIDERS, getResponseProvider, getTranscriptResponseModelConfig, type AiTextProvider } from "@conclave/ai/models";

import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Copy,
  Download,
  FileText,
  HelpCircle,
  ListChecks,
  ListTodo,
  Loader2,
  Lock,
  MessageSquareText,
  Pause,
  Play,
  RefreshCw,
  Send,
  Settings2,
  Square,
  Tag,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  MeetingTranscriptController,
  TranscriptQaMessage,
} from "../hooks/useMeetingTranscript";
import {
  getTranscriptTranscriptionProvider,
  LIVE_TRANSCRIPT_TRANSCRIPTION_MODELS,
} from "../lib/transcript-models";
import type { TranscriptMinutesEntry, TranscriptSegment } from "../lib/types";
import {
  captionLanguageCode,
  captionLanguageLabel,
  captionLanguagesFor,
  captionProviderCode,
  defaultCaptionLanguageLabel,
  readCaptionLanguage,
  saveCaptionLanguage,
} from "../lib/caption-languages";
import { formatTranscriptTimestamp } from "../lib/transcript-reducer";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "./ai-elements/conversation";
import { Loader } from "./ai-elements/loader";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
} from "./ai-elements/message";
import {
  PromptInput,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputToolbar,
  PromptInputTools,
} from "./ai-elements/prompt-input";
import { Response } from "./ai-elements/response";
import { Shimmer } from "./ai-elements/shimmer";
import { Suggestion, Suggestions } from "./ai-elements/suggestion";
import {
  Task,
  TaskContent,
  TaskItem,
  TaskItemFile,
  TaskTrigger,
} from "./ai-elements/task";

import AiModelSelect from "./AiModelSelect";
import { useAiModels } from "../hooks/useAiModels";
import RoomAiSettings from "./RoomAiSettings";
import { configureRoomAiForFeature, type RoomAiController } from "../hooks/useRoomAi";
import PanelNoticeSlot from "./PanelNoticeSlot";
import type { ConfirmAiUse } from "../hooks/useAiConsent";
import type { AssistantOutcome } from "../hooks/useMeetChat";
import { recapProblemText } from "../hooks/useMeetingRecap";
import {
  hasSeparateNotesProfiles,
  liveNotesCompanies,
  notesQuestionCompanies,
  notesTextProfiles,
} from "../lib/ai-consent";

interface TranscriptPanelProps {
  roomAi?: RoomAiController;
  confirmAiUse: ConfirmAiUse;
  onOpenAiSettings?: () => void;
  transcript: MeetingTranscriptController;
  onClose: () => void;
  initialTab?: TranscriptTab;
  onPostRecap?: () => Promise<AssistantOutcome>;
}

type TranscriptTab = "transcript" | "ask" | "minutes";

type TranscriptGroup = {
  key: string;
  speakerUserId: string;
  speakerDisplayName: string;
  segments: TranscriptSegment[];
};

const groupSegments = (segments: TranscriptSegment[]): TranscriptGroup[] => {
  const groups: TranscriptGroup[] = [];
  for (const segment of segments) {
    const previous = groups[groups.length - 1];
    const previousSegment = previous?.segments.at(-1);
    const previousEndMs =
      previousSegment?.endMs ??
      previousSegment?.updatedAt ??
      previousSegment?.startMs ??
      0;
    if (
      previous &&
      previous.speakerUserId === segment.speakerUserId &&
      segment.startMs - previousEndMs < 90_000
    ) {
      previous.segments.push(segment);
      continue;
    }
    groups.push({
      key: `${segment.speakerUserId}-${segment.sequence}`,
      speakerUserId: segment.speakerUserId,
      speakerDisplayName: segment.speakerDisplayName,
      segments: [segment],
    });
  }
  return groups;
};

const downloadMarkdown = (filename: string, markdown: string) => {
  const url = URL.createObjectURL(
    new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

const copyMarkdown = async (markdown: string): Promise<void> => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(markdown);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = markdown;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!copied) {
    throw new Error("Clipboard copy failed.");
  }
};

const hasMinutesContent = (
  minutes: MeetingTranscriptController["minutes"],
): boolean =>
  Boolean(minutes.summary.trim()) ||
  minutes.topics.length > 0 ||
  minutes.decisions.length > 0 ||
  minutes.actionItems.length > 0 ||
  minutes.openQuestions.length > 0 ||
  minutes.followUps.length > 0;

const formatRelativeTime = (timestamp: number, now: number): string => {
  const diff = Math.max(0, now - timestamp);
  if (diff < 5_000) return "just now";
  if (diff < 60_000) return `${Math.floor(diff / 1_000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  return `${Math.floor(diff / 3_600_000)}h ago`;
};

function MinutesStatusBar({
  transcript,
}: {
  transcript: MeetingTranscriptController;
}) {
  const [now, setNow] = useState(() => Date.now());
  const status = transcript.minutesStatus;
  const isWorking = status === "pending" || status === "generating";

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(interval);
  }, []);

  const updatedAt = transcript.minutes.updatedAt;
  return (
    <div className="flex items-center justify-between gap-2 px-0.5 text-[11.5px] text-[#71717a]">
      <span className="flex min-w-0 items-center gap-1.5">
        {isWorking ? (
          <>
            <Loader2 size={11} className="animate-spin text-[#4F9CF9]" />
            <Shimmer as="span" className="text-[11.5px]">
              Updating minutes
            </Shimmer>
          </>
        ) : (
          <span className="truncate">
            {updatedAt ? `Updated ${formatRelativeTime(updatedAt, now)}` : "Up to date"}
          </span>
        )}
      </span>
      {transcript.canRefreshMinutes ? (
        <button
          type="button"
          onClick={() => {
            void transcript.refreshMinutes();
          }}
          disabled={isWorking}
          aria-label="Refresh minutes now"
          title="Refresh minutes now"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-white/[0.06] hover:text-[#d4d4d8] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RefreshCw size={12} strokeWidth={1.8} />
        </button>
      ) : null}
    </div>
  );
}

const useCurrentNotes = (startedAt: number | null) => {
  const signalRef = useRef<AbortSignal | undefined>(undefined);
  useEffect(() => {
    const notes = new AbortController();
    signalRef.current = notes.signal;
    return () => notes.abort();
  }, [startedAt]);
  return signalRef;
};

const START_ACCENT = "#4F9CF9";

function CaptionLanguageSelect({
  id,
  value,
  provider,
  defaultLabel,
  onChange,
  className,
}: {
  id: string;
  value: string;
  provider: ReturnType<typeof getTranscriptTranscriptionProvider>;
  defaultLabel?: string;
  onChange: (code: string) => void;
  className: string;
}) {
  const languages = captionLanguagesFor(provider);
  const unlisted = value && !languages.some(({ code }) => code === value) ? value : null;
  return (
    <select
      id={id}
      value={value}
      onChange={(event) => {
        saveCaptionLanguage(event.target.value);
        onChange(event.target.value);
      }}
      className={className}
    >
      {defaultLabel ? <option value="">{defaultLabel}</option> : null}
      {unlisted ? <option value={unlisted}>{captionLanguageLabel(unlisted) ?? unlisted}</option> : null}
      {languages.map(({ code, label }) => (
        <option key={code} value={code}>
          {label}
        </option>
      ))}
    </select>
  );
}

function StartStage({
  transcript,
  roomAi,
  confirmAiUse,
  onOpenSettings,
}: {
  transcript: MeetingTranscriptController;
  roomAi?: RoomAiController;
  confirmAiUse: ConfirmAiUse;
  onOpenSettings: () => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [textKeys, setTextKeys] = useState<Partial<Record<AiTextProvider, string>>>({});
  const [transcriptModel, setTranscriptModel] = useState(
    transcript.session.transcriptModel,
  );
  const defaultQaModel = roomAi?.state.features?.questions?.model ?? roomAi?.state.assistantModel ?? transcript.session.qaModel;
  const [qaModel, setQaModel] = useState(defaultQaModel);
  const [savedLanguage] = useState(readCaptionLanguage);
  const [chosenLanguage, setChosenLanguage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const needsTakeover = transcript.session.status === "takeover_needed";
  const provider = getTranscriptTranscriptionProvider(transcriptModel);
  const isSarvam = provider === "sarvam";
  const offered = (code: string | null | undefined): code is string =>
    Boolean(code) && captionLanguagesFor(provider).some((language) => language.code === code);
  const resumedLanguage = needsTakeover ? captionLanguageCode(transcript.session.language) : undefined;
  const resumesOnSameProvider =
    provider === getTranscriptTranscriptionProvider(transcript.session.transcriptModel);
  const keepsResumedLanguage =
    offered(resumedLanguage) &&
    (transcript.session.languageChosen === true || resumesOnSameProvider);
  const untouchedLanguage = needsTakeover
    ? (keepsResumedLanguage ? resumedLanguage : "")
    : (offered(savedLanguage) ? savedLanguage : "");
  const language =
    chosenLanguage === null
      ? untouchedLanguage
      : (offered(chosenLanguage) ? chosenLanguage : "");
  const defaultCode = transcript.supportsCaptionLanguage
    ? transcript.captionLanguageDefaults[provider] ?? undefined
    : undefined;
  const resumedCode = transcript.session.providerLanguage;
  const sentLanguage: { language?: string | null; providerLanguage?: string } =
    needsTakeover && chosenLanguage === null && keepsResumedLanguage && resumesOnSameProvider
      ? (resumedCode ? { providerLanguage: resumedCode } : {})
      : language
        ? { language, providerLanguage: captionProviderCode(provider, language) }
        : { language: null, providerLanguage: defaultCode };
  const defaultLanguageLabel = transcript.supportsCaptionLanguage
    ? defaultCaptionLanguageLabel(defaultCode)
    : "";
  const assistantProvider = getResponseProvider(qaModel);
  const available = (name: typeof provider | typeof assistantProvider) =>
    transcript.globalProviderKeysAvailable[name] === true ||
    Boolean(roomAi?.ready && roomAi.state[name].source);
  const needsProviderKey = !available(provider);
  const assistantApiKey = textKeys[assistantProvider] ?? "";
  const setTextKey = (name: AiTextProvider, value: string) => setTextKeys(current => ({...current, [name]: value}));
  const separateTextProfiles = hasSeparateNotesProfiles(roomAi?.state);
  const textProfiles = notesTextProfiles(qaModel, roomAi?.state);
  const requiredTextProviders = [...new Set(textProfiles.filter(({settings}) => settings.enabled).map(({settings}) => getResponseProvider(settings.model)))];
  const currentNotesRef = useCurrentNotes(transcript.session.startedAt);
  const missingTextProviders = requiredTextProviders.filter(name => !available(name) && name !== provider);
  const needsAssistantKey = missingTextProviders.includes(assistantProvider);
  const assistantCatalog = useAiModels(roomAi, {
    enabled: !separateTextProfiles,
    provider: assistantProvider,
    apiKey: needsAssistantKey ? assistantApiKey : needsProviderKey && assistantProvider === provider ? apiKey : "",
  });
  const canSubmit = needsTakeover
    ? transcript.canTakeover
    : transcript.canStart;
  const hasRequiredKeys =
    (!needsProviderKey || Boolean(apiKey.trim())) &&
    missingTextProviders.every(name => Boolean(textKeys[name]?.trim()));
  const canStartNow =
    canSubmit && hasRequiredKeys && (!roomAi || (roomAi.connected && roomAi.ready));
  const sourceLabel = (name: typeof provider | typeof assistantProvider) =>
    transcript.globalProviderKeysAvailable[name] ||
    roomAi?.state[name].source === "deployment"
      ? "Conclave key"
      : "Room key";
  useEffect(() => {
    setTranscriptModel(roomAi?.state.features?.transcription?.model ?? transcript.session.transcriptModel);
  }, [roomAi?.state.features?.transcription?.model, transcript.session.transcriptModel]);
  useEffect(() => {
    setQaModel(defaultQaModel);
  }, [defaultQaModel]);
  useEffect(() => {
    setApiKey("");
  }, [provider]);
  const startNotes = async () => {
    if (!canStartNow) return;
    if (roomAi) {
      const sharedKeys = {
        ...(needsProviderKey ? { [provider]: apiKey } : {}),
        ...Object.fromEntries(missingTextProviders.map(name => [name, textKeys[name] ?? ""])),
      };
      const saveTextModels = !separateTextProfiles && (qaModel !== defaultQaModel || Boolean(sharedKeys[assistantProvider]?.trim()));
      const error = await configureRoomAiForFeature(
        roomAi,
        sharedKeys,
        qaModel,
        saveTextModels ? ["minutes", "questions"] : [],
      );
      if (error) {
        setSetupError(error);
        return;
      }
      const savedTranscriptModel = roomAi.state.features?.transcription?.model ?? transcript.session.transcriptModel;
      if (savedTranscriptModel !== transcriptModel) {
        const failure = await roomAi.configureFeature?.("transcription", {model: transcriptModel});
        if (failure) { setSetupError(failure); return; }
      }
    }
    const options = {
      apiKey: !roomAi && needsProviderKey ? apiKey : undefined,
      assistantApiKey:
        !roomAi && needsAssistantKey ? assistantApiKey : undefined,
      transcriptModel,
      qaModel,
      transportMode: "sfu" as const,
      ...(transcript.supportsCaptionLanguage ? sentLanguage : {}),
    };
    const ok = needsTakeover
      ? await transcript.takeover(options)
      : await transcript.start(options);
    if (ok) {
      setApiKey("");
      setTextKeys({});
    }
  };
  const latestRef = useRef({ transcriptModel, qaModel, startNotes });
  useEffect(() => {
    latestRef.current = { transcriptModel, qaModel, startNotes };
  });
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canStartNow || isSubmitting) return;
    setIsSubmitting(true);
    setSetupError(null);
    try {
      const accepted = await confirmAiUse(
        "liveNotes",
        (room) => liveNotesCompanies(latestRef.current, room),
        currentNotesRef.current,
      );
      if (accepted) await latestRef.current.startNotes();
    } finally {
      setIsSubmitting(false);
    }
  };
  const keyInput = (
    name: typeof provider | typeof assistantProvider,
    value: string,
    onChange: (value: string) => void,
  ) => (
    <label className="block text-[11px] text-[#a1a1aa]">
      <span className="flex items-center justify-between gap-2">{AI_PROVIDERS[name].label} key<span className="text-[10px] text-[#71717a]">{roomAi ? "Room" : "Session"}</span></span>
      <input
        type="password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        disabled={isSubmitting}
        placeholder={name === "anthropic" ? "sk-ant-…" : name === "openai" ? "sk-…" : "API key"}
        className="mt-1.5 h-10 w-full rounded-lg border border-white/10 bg-black/20 px-3 text-[12px] text-[#fafafa] outline-none focus:border-[#4F9CF9]/60 disabled:opacity-60"
      />
    </label>
  );
  const covered = (name: typeof provider | typeof assistantProvider) => (
    <p className="flex items-center gap-1.5 text-[11px] text-[#91cbb0]">
      <CheckCircle2 size={12} className="shrink-0" />
      {sourceLabel(name)}
    </p>
  );
  return (
    <div className="relative min-h-0 flex-1 overflow-y-auto px-5 py-6">
      <div
        aria-hidden="true"
        data-notes-spotlight={provider}
        className="pointer-events-none absolute left-1/2 top-[6%] h-72 w-72 -translate-x-1/2 rounded-full opacity-20 blur-[72px]"
        style={{ background: isSarvam ? "linear-gradient(90deg, #FF9933 0%, #FFFFFF 50%, #138808 100%)" : START_ACCENT }}
      />
      <div className="relative z-10 mx-auto flex min-h-full w-full max-w-[300px] flex-col items-center justify-center text-center">
        <span
          className="text-[13px] font-medium"
          style={isSarvam ? {
            background: "linear-gradient(90deg, #FF9933 0%, #f5f5f5 50%, #138808 100%)",
            WebkitBackgroundClip: "text", backgroundClip: "text", WebkitTextFillColor: "transparent", color: "transparent",
          } : { color: START_ACCENT }}
        >Live notes</span>
        <h3 className="mt-2.5 max-w-[280px] text-[26px] font-medium leading-[1.12] text-[#fafafa]">{needsTakeover ? "Pick up the live notes" : "Turn on live notes"}</h3>
        {transcript.isViewOnly ? (
          <p className="mt-6 flex items-center gap-2 text-[12px] text-[#d4d4d8]">
            <Lock size={14} />
            View only
          </p>
        ) : (
          <form onSubmit={submit} className="mt-6 w-full space-y-4 text-left">
            <fieldset disabled={isSubmitting} className="space-y-2.5">
              <legend className="mb-2 text-[12px] font-semibold text-[#fafafa]">
                Audio transcription
              </legend>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-black/20 p-1">
                {LIVE_TRANSCRIPT_TRANSCRIPTION_MODELS.map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    aria-pressed={provider === model.provider}
                    onClick={() => {
                      setTranscriptModel(model.id);
                      setApiKey("");
                    }}
                    className={`h-9 rounded-md text-[12px] font-semibold transition-colors disabled:opacity-60 ${provider === model.provider ? "bg-[#F95F4A] text-white" : "text-[#a1a1aa] hover:bg-white/[0.04] hover:text-white"}`}
                  >
                    {AI_PROVIDERS[model.provider].label}
                  </button>
                ))}
              </div>
              {needsProviderKey
                ? keyInput(provider, apiKey, setApiKey)
                : covered(provider)}
            </fieldset>
            <fieldset
              disabled={isSubmitting}
              className="space-y-2.5 border-t border-white/10 pt-4"
            >
              <legend className="sr-only">Questions and minutes</legend>
              {separateTextProfiles ? textProfiles.map(({feature, settings}) => (
                <button key={feature} type="button" onClick={onOpenSettings} className="flex w-full items-center justify-between gap-3 py-1 text-left text-[11px]">
                  <span className="text-[#a1a1aa]">{feature === "minutes" ? "Notes" : "Questions"}</span>
                  <span className="min-w-0 truncate text-[#d4d4d8]">{settings.enabled ? getTranscriptResponseModelConfig(settings.model).label : "Off"}</span>
                </button>
              )) : <AiModelSelect
                value={qaModel}
                onChange={(value) => {
                  setQaModel(value);
                }}
                models={assistantCatalog.models}
                loading={assistantCatalog.loading}
                error={assistantCatalog.error}
                onRefresh={assistantCatalog.refresh}
                disabled={isSubmitting}
                label="Assistant"
              />}
              {requiredTextProviders.map(name => missingTextProviders.includes(name)
                ? <div key={name}>{keyInput(name, textKeys[name] ?? "", value => setTextKey(name, value))}</div>
                : available(name) ? <div key={name}>{covered(name)}</div> : null)}
            </fieldset>
            {transcript.supportsCaptionLanguage ? (
              <fieldset
                disabled={isSubmitting}
                className="space-y-2 border-t border-white/10 pt-4"
              >
                <label
                  htmlFor="captions-language-start"
                  className="block text-[12px] font-semibold text-[#fafafa]"
                >
                  Meeting language
                </label>
                <CaptionLanguageSelect
                  id="captions-language-start"
                  value={language}
                  provider={provider}
                  defaultLabel={defaultLanguageLabel}
                  onChange={setChosenLanguage}
                  className="h-10 w-full rounded-lg border border-white/10 bg-[#18181b] px-3 text-[12px] text-[#fafafa] outline-none focus:border-[#4F9CF9]/60"
                />
              </fieldset>
            ) : null}
            <div className="space-y-2.5">
              <button
                type="submit"
                disabled={!canStartNow || isSubmitting}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#F95F4A] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#ff735f] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-[#71717a]"
              >
                {isSubmitting ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : null}
                {isSubmitting
                  ? "Starting…"
                  : needsTakeover
                    ? "Resume notes"
                    : roomAi && (needsProviderKey || missingTextProviders.length > 0) ? "Share & start notes" : "Start notes"}
              </button>
              {setupError ? <p role="alert" className="text-[11.5px] text-red-300">{setupError}</p> : null}
              {roomAi ? (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex w-full items-center justify-center gap-1.5 py-1 text-[11.5px] text-[#d4d4d8] hover:text-white"
                >
                  <Settings2 size={13} />
                  Room AI settings
                </button>
              ) : null}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function FallbackState({
  preview,
  title,
  description,
  rootClassName = "h-full",
}: {
  preview: React.ReactNode;
  title: React.ReactNode;
  description: string;
  rootClassName?: string;
}) {
  return (
    <div
      className={`flex min-h-0 flex-col items-center justify-center gap-5 px-8 text-center ${rootClassName}`}
    >
      <div
        aria-hidden="true"
        className="w-full max-w-[15rem] [mask-image:linear-gradient(to_bottom,transparent,#000_58%)]"
      >
        {preview}
      </div>
      <div className="max-w-[15rem] space-y-1.5">
        <p className="text-[14px] font-semibold text-[#fafafa]">{title}</p>
        <p className="text-[12.5px] leading-relaxed text-[#a1a1aa]">
          {description}
        </p>
      </div>
    </div>
  );
}

function Waveform({
  bars = 7,
  height = 14,
}: {
  bars?: number;
  height?: number;
}) {
  return (
    <span
      className="flex items-end gap-[3px]"
      style={{ color: START_ACCENT, height }}
    >
      {Array.from({ length: bars }).map((_, i) => (
        <span
          key={i}
          className="w-[2.5px] rounded-full"
          style={{
            height: "100%",
            background: "currentColor",
            opacity: 0.8,
            transformOrigin: "center bottom",
            animation: `acm-voice-activity 820ms ease-in-out ${i * 90}ms infinite`,
          }}
        />
      ))}
    </span>
  );
}

const Bar = ({ className }: { className: string }) => (
  <div className={`rounded-full bg-white/[0.07] ${className}`} />
);

function TranscriptFallback() {
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-5 px-8 text-center">
      <div
        className="inline-flex items-center justify-center rounded-full border px-6 py-3.5"
        style={{
          background: `${START_ACCENT}0f`,
          borderColor: `${START_ACCENT}33`,
        }}
      >
        <Waveform bars={11} height={22} />
      </div>
      <div className="max-w-[15rem] space-y-1.5">
        <p className="text-[14px] font-semibold text-[#fafafa]">
          Listening for the room
        </p>
        <p className="text-[12.5px] leading-relaxed text-[#a1a1aa]">
          As people speak, their words appear here live, captioned for everyone.
        </p>
      </div>
    </div>
  );
}

function AskFallback() {
  return (
    <FallbackState
      rootClassName="min-h-0 flex-1"
      title="Ask the meeting"
      description="Get a private answer drawn from everything that's been said. Only you see it."
      preview={
        <div className="flex flex-col gap-2.5">
          <div className="flex justify-end">
            <div className="h-7 w-32 rounded-2xl rounded-br-md bg-[#F95F4A]/25" />
          </div>
          <div className="space-y-1.5 rounded-2xl rounded-bl-md border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left">
            <Bar className="h-2 w-full bg-white/[0.07]" />
            <Bar className="h-2 w-5/6 bg-white/[0.07]" />
            <div className="flex gap-1 pt-0.5">
              <span className="web-chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#a1a1aa]/70" />
              <span className="web-chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#a1a1aa]/70" />
              <span className="web-chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#a1a1aa]/70" />
            </div>
          </div>
        </div>
      }
    />
  );
}

const MinutesFadedPreview = (
  <div className="space-y-3.5 text-left">
    {[
      { label: "w-16", lines: ["w-full", "w-3/4"] },
      { label: "w-20", lines: ["w-5/6"] },
    ].map((section, index) => (
      <div key={index} className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="h-3.5 w-3.5 rounded bg-white/[0.07]" />
          <Bar className={`h-2.5 ${section.label}`} />
          <div className="ml-auto h-4 w-5 rounded-full bg-white/[0.05]" />
        </div>
        <div className="space-y-1.5 border-l-2 border-white/10 pl-3">
          {section.lines.map((line, lineIndex) => (
            <Bar key={lineIndex} className={`h-2 ${line} bg-white/[0.06]`} />
          ))}
        </div>
      </div>
    ))}
  </div>
);

function MinutesFallback() {
  return (
    <FallbackState
      title="Minutes build as you talk"
      description="Topics, decisions, action items, and open questions fill in on their own."
      preview={MinutesFadedPreview}
    />
  );
}

function MinutesBuilding() {
  return (
    <FallbackState
      title={
        <span className="inline-flex items-center gap-2">
          <Loader2 size={13} className="animate-spin text-[#4F9CF9]" />
          <Shimmer as="span" className="text-[14px] font-semibold">
            Cooking up minutes
          </Shimmer>
        </span>
      }
      description="We'll lay out topics, decisions, and action items once there's enough of the conversation to summarize."
      preview={MinutesFadedPreview}
    />
  );
}

const TRANSCRIPT_PAUSE_MARKER_MS = 3 * 60 * 1000;

function TranscriptView({ segments }: { segments: TranscriptSegment[] }) {
  const rows = useMemo(() => {
    const groups = groupSegments(segments);
    let previousEndMs: number | null = null;
    return groups.map((group) => {
      const first = group.segments[0];
      const last = group.segments[group.segments.length - 1];
      const pauseBefore =
        previousEndMs != null &&
        first.startMs - previousEndMs >= TRANSCRIPT_PAUSE_MARKER_MS;
      previousEndMs = last.endMs ?? last.updatedAt ?? last.startMs;
      return { group, pauseBefore };
    });
  }, [segments]);

  if (segments.length === 0) {
    return <TranscriptFallback />;
  }

  return (
    <Conversation>
      <ConversationContent className="gap-4">
        {rows.map(({ group, pauseBefore }) => {
          const isLive = group.segments.some((segment) => !segment.isFinal);
          return (
            <Fragment key={group.key}>
              {pauseBefore ? (
                <div className="flex items-center gap-3 px-1" aria-hidden="true">
                  <span className="h-px flex-1 bg-white/[0.06]" />
                  <span className="text-[10px] tabular-nums text-[#52525b]">
                    {formatTranscriptTimestamp(group.segments[0].startMs)}
                  </span>
                  <span className="h-px flex-1 bg-white/[0.06]" />
                </div>
              ) : null}
              <Message
                from="assistant"
                className="max-w-full animate-[acm-fade-in_220ms_ease-out] gap-1.5"
              >
                <div className="flex w-full items-baseline justify-between gap-3">
                  <span className="truncate text-[12px] font-semibold text-[#fafafa]">
                    {group.speakerDisplayName}
                  </span>
                  <span className="shrink-0 text-[10.5px] tabular-nums text-[#52525b]">
                    {formatTranscriptTimestamp(group.segments[0].startMs)}
                  </span>
                </div>
                <MessageContent
                  className={[
                    "w-full gap-1 transition-colors duration-300",
                    isLive ? "border-[#4F9CF9]/35 bg-[#4F9CF9]/[0.06]" : "",
                  ].join(" ")}
                >
                  {group.segments.map((segment) => (
                    <p
                      key={segment.itemId}
                      className={`leading-relaxed transition-colors duration-300 ${
                        segment.isFinal ? "text-[#e4e4e7]" : "text-[#a1a1aa]"
                      }`}
                    >
                      {segment.text}
                      {!segment.isFinal ? (
                        <span className="ml-1 inline-block h-3 w-[2px] rounded-full bg-[#4F9CF9]/80 align-middle" />
                      ) : null}
                    </p>
                  ))}
                </MessageContent>
              </Message>
            </Fragment>
          );
        })}
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
  );
}

const ASK_SUGGESTIONS = [
  "Summarize the discussion so far",
  "What decisions were made?",
  "List the action items",
  "What's still unresolved?",
];

function AnswerActions({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyMarkdown(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
    }
  };
  return (
    <MessageActions>
      <MessageAction label={copied ? "Copied" : "Copy answer"} onClick={copy}>
        {copied ? (
          <Check size={14} strokeWidth={2} />
        ) : (
          <Copy size={14} strokeWidth={1.8} />
        )}
      </MessageAction>
    </MessageActions>
  );
}

function AskView({
  messages,
  onAsk,
}: {
  messages: TranscriptQaMessage[];
  onAsk: (question: string) => boolean | Promise<boolean>;
}) {
  const [input, setInput] = useState("");
  const isStreaming = messages.some(
    (message) => message.role === "assistant" && message.status === "streaming",
  );

  const sendQuestion = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || isStreaming) return;
    const ok = await onAsk(trimmed);
    if (ok) setInput("");
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    void sendQuestion(input);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {messages.length === 0 ? (
        <AskFallback />
      ) : (
        <Conversation className="min-h-0 flex-1">
          <ConversationContent className="gap-3">
            {messages.map((message) => (
              <Message key={message.id} from={message.role}>
                <MessageContent>
                  {message.role === "assistant" && !message.content ? (
                    message.error ? (
                      <span className="text-[#ffb4ad]">{message.error}</span>
                    ) : (
                      <Shimmer className="text-[13px]">Thinking</Shimmer>
                    )
                  ) : message.role === "assistant" ? (
                    <Response>{message.content || message.error || ""}</Response>
                  ) : (
                    message.content
                  )}
                  {message.role === "assistant" && message.content && message.error ? (
                    <p role="status" className="mt-2 text-[11.5px] text-[#ffb4ad]">{message.error}</p>
                  ) : null}
                </MessageContent>
                {message.role === "assistant" &&
                message.content &&
                message.status === "done" ? (
                  <AnswerActions content={message.content} />
                ) : null}
              </Message>
            ))}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
      )}
      <div className="shrink-0 space-y-2 border-t border-white/10 bg-[#18181b] p-3">
        {messages.length === 0 ? (
          <Suggestions>
            {ASK_SUGGESTIONS.map((suggestion) => (
              <Suggestion
                key={suggestion}
                suggestion={suggestion}
                onClick={sendQuestion}
              />
            ))}
          </Suggestions>
        ) : null}
        <PromptInput onSubmit={submit}>
          <PromptInputTextarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Ask about the meeting"
          />
          <PromptInputToolbar>
            <PromptInputTools />
            <PromptInputSubmit
              status={isStreaming ? "submitted" : "ready"}
              disabled={!input.trim() || isStreaming}
              aria-label="Ask transcript"
            />
          </PromptInputToolbar>
        </PromptInput>
      </div>
    </div>
  );
}

function MinutesTask({
  title,
  icon,
  items,
}: {
  title: string;
  icon: React.ReactNode;
  items: TranscriptMinutesEntry[];
}) {
  if (items.length === 0) return null;
  return (
    <Task>
      <TaskTrigger title={title} icon={icon} count={items.length} />
      <TaskContent>
        {items.map((item) => (
          <TaskItem key={item.id}>
            <span className="text-[#e4e4e7]">{item.text}</span>
            {item.owner || item.due ? (
              <span className="mt-1.5 flex flex-wrap gap-1.5">
                {item.owner ? <TaskItemFile>{item.owner}</TaskItemFile> : null}
                {item.due ? <TaskItemFile>{item.due}</TaskItemFile> : null}
              </span>
            ) : null}
          </TaskItem>
        ))}
      </TaskContent>
    </Task>
  );
}

function MinutesView({
  transcript,
  onPostRecap,
}: {
  transcript: MeetingTranscriptController;
  onPostRecap?: () => Promise<AssistantOutcome>;
}) {
  const minutes = transcript.minutes;
  const hasMinutes = hasMinutesContent(minutes);
  const status = transcript.session.status;
  const isRunning = status === "live" || status === "paused";
  const [isPostingRecap, setIsPostingRecap] = useState(false);
  const [recapOutcome, setRecapOutcome] = useState<AssistantOutcome | null>(null);
  const recapPosted = recapOutcome === "posted";
  const recapProblem = recapProblemText(recapOutcome);

  useEffect(() => {
    if (!recapPosted) return;
    const timer = window.setTimeout(() => setRecapOutcome(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [recapPosted]);

  if (!hasMinutes) {
    return isRunning ? <MinutesBuilding /> : <MinutesFallback />;
  }

  const canPostRecap = Boolean(onPostRecap) && !transcript.isViewOnly;
  const isRecapDisabled = isPostingRecap || recapPosted;
  const handlePostRecap = async () => {
    if (!onPostRecap || isRecapDisabled) return;
    setIsPostingRecap(true);
    setRecapOutcome(null);
    try {
      setRecapOutcome(await onPostRecap());
    } finally {
      setIsPostingRecap(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
      <MinutesStatusBar transcript={transcript} />
      {minutes.summary.trim() ? (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
          <div className="mb-1.5 flex items-center gap-2 text-[12.5px] font-semibold text-[#e4e4e7]">
            <FileText size={14} strokeWidth={1.8} className="text-[#71717a]" />
            Summary
          </div>
          <Response>{minutes.summary}</Response>
        </div>
      ) : null}
      <MinutesTask
        title="Topics"
        icon={<Tag size={14} strokeWidth={1.8} />}
        items={minutes.topics}
      />
      <MinutesTask
        title="Decisions"
        icon={<CheckCircle2 size={14} strokeWidth={1.8} />}
        items={minutes.decisions}
      />
      <MinutesTask
        title="Action items"
        icon={<ListTodo size={14} strokeWidth={1.8} />}
        items={minutes.actionItems}
      />
      <MinutesTask
        title="Open questions"
        icon={<HelpCircle size={14} strokeWidth={1.8} />}
        items={minutes.openQuestions}
      />
      <MinutesTask
        title="Follow-ups"
        icon={<ListChecks size={14} strokeWidth={1.8} />}
        items={minutes.followUps}
      />
      {canPostRecap ? (
        <div className="border-t border-white/[0.06] pt-3">
          <button
            type="button"
            disabled={isRecapDisabled}
            onClick={() => void handlePostRecap()}
            className={`flex w-full items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] font-medium transition-colors ${
              isRecapDisabled
                ? "border-white/[0.06] bg-white/[0.02] text-[#a1a1aa]"
                : "border-white/10 bg-white/[0.03] text-[#fafafa] hover:bg-white/[0.07]"
            }`}
          >
            {recapPosted ? (
              <>
                <Check size={14} strokeWidth={1.8} className="text-[#22A578]" />
                Recap posted to chat
              </>
            ) : (
              <>
                <Send size={13} strokeWidth={1.8} className="text-[#71717a]" />
                {isPostingRecap ? "Posting recap" : "Post recap to chat"}
              </>
            )}
          </button>
          <p
            role={recapProblem ? "alert" : undefined}
            className={`mt-2 text-center text-[11px] leading-snug ${
              recapProblem ? "text-[#a1a1aa]" : "text-[#71717a]"
            }`}
          >
            {recapProblem ?? "Conclave writes a short recap in the room chat for everyone."}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default function TranscriptPanel({
  transcript,
  onClose,
  initialTab,
  onPostRecap,
  roomAi,
  confirmAiUse,
  onOpenAiSettings,
}: TranscriptPanelProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<TranscriptTab>(
    initialTab ?? "transcript",
  );
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const session = transcript.session;
  const hasExportContent =
    transcript.allSegments.length > 0 || hasMinutesContent(transcript.minutes);
  const canExport = hasExportContent && !transcript.isViewOnly;
  const isRunning =
    session.status === "starting" ||
    session.status === "live" ||
    session.status === "paused" ||
    session.status === "stopping";
  const sessionProvider = getTranscriptTranscriptionProvider(session.transcriptModel);
  const keysOutliveTakeover = Boolean(roomAi) || session.keySource === "global";
  const switchProvider = getTranscriptTranscriptionProvider(
    roomAi?.state.features?.transcription?.model ?? session.transcriptModel,
  );
  const shownLanguage = transcript.supportsCaptionLanguage
    ? captionLanguageCode(session.language)
    : undefined;
  const canSwitchLanguage =
    transcript.supportsCaptionLanguage &&
    session.status === "live" &&
    transcript.isController &&
    transcript.canTakeover &&
    keysOutliveTakeover &&
    switchProvider === sessionProvider;
  const tabs = useMemo<TranscriptTab[]>(
    () =>
      transcript.isViewOnly
        ? ["transcript", "minutes"]
        : ["transcript", "ask", "minutes"],
    [transcript.isViewOnly],
  );

  useEffect(() => {
    if (!tabs.includes(activeTab)) {
      setActiveTab("transcript");
    }
  }, [activeTab, tabs]);

  const { ask } = transcript;
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const currentNotesRef = useCurrentNotes(session.startedAt);
  const askAboutNotes = useCallback(
    async (question: string) =>
      (await confirmAiUse(
        "assistant",
        (room) => notesQuestionCompanies(sessionRef.current, room),
        currentNotesRef.current,
      )) && ask(question),
    [ask, confirmAiUse, currentNotesRef],
  );

  const handleCopy = async () => {
    if (!canExport) return;
    const markdown = transcript.exportMarkdown();
    try {
      await copyMarkdown(markdown);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    window.setTimeout(() => setCopyState("idle"), 1200);
  };

  const handleDownload = () => {
    if (!canExport) return;
    downloadMarkdown(
      `conclave-${session.roomId}-transcript.md`,
      transcript.exportMarkdown(),
    );
  };

  return (
    <div
      className="safe-area-pt safe-area-pb fixed right-0 top-0 bottom-0 z-40 flex w-full flex-col border-l border-white/10 bg-[#18181b] animate-panel-in sm:w-[360px]"
      style={{ fontFamily: "'PolySans Trial', sans-serif" }}
    >
      <div className="shrink-0 border-b border-white/10 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#fafafa]">
              Transcript
              <span className="inline-flex shrink-0 items-center rounded-md border border-[#F95F4A]/30 bg-[#F95F4A]/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#F95F4A]">
                Beta
              </span>
            </h2>
            {isRunning && session.controller ? (
              <p className="mt-0.5 truncate text-[11.5px] text-[#a1a1aa]">
                Hosted by {session.controller.displayName}
                {session.keySource === "global" ? "" : ""}
              </p>
            ) : transcript.isViewOnly ? (
              <p className="mt-0.5 truncate text-[11.5px] text-[#a1a1aa]">
                View only
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            {roomAi && !transcript.isViewOnly ? (
              <button
                type="button"
                onClick={() => (onOpenAiSettings ? onOpenAiSettings() : setSettingsOpen((open) => !open))}
                aria-label="Room AI settings"
                aria-expanded={settingsOpen}
                title="Room AI settings"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#a1a1aa] hover:bg-white/[0.06] hover:text-white"
              >
                <Settings2 size={16} />
              </button>
            ) : null}
            <button
              onClick={onClose}
              aria-label="Close transcript"
              title="Close transcript"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-[#fafafa]"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {isRunning ? (
          <div className="mt-3 flex items-center gap-2">
            {tabs.map((tab) => {
              const Icon =
                tab === "transcript"
                  ? FileText
                  : tab === "ask"
                    ? MessageSquareText
                    : ListChecks;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={[
                    "inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[12px] font-semibold capitalize transition-colors",
                    activeTab === tab
                      ? "bg-white/[0.10] text-[#fafafa]"
                      : "text-[#a1a1aa] hover:bg-white/[0.05] hover:text-[#fafafa]",
                  ].join(" ")}
                >
                  <Icon size={14} strokeWidth={1.8} />
                  {tab}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <PanelNoticeSlot />

      {settingsOpen && roomAi ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <RoomAiSettings
            controller={roomAi}
            onClose={() => setSettingsOpen(false)}
          />
        </div>
      ) : null}

      <div className={settingsOpen ? "hidden" : "contents"}>
      {(transcript.error || session.error) && (
        <div className="shrink-0 border-b border-[#f97066]/20 bg-[#f97066]/10 px-4 py-2 text-[12px] leading-relaxed text-[#ffb4ad]">
          {transcript.error || session.error}
        </div>
      )}

      {transcript.isServiceUpdateAvailable ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#F95F4A]/20 bg-[#F95F4A]/[0.08] px-4 py-2 text-[12px] text-[#fafafa]">
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#F95F4A]" />
            <span className="min-w-0 truncate">
              New transcript version ready
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              void transcript.reconnect();
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-[#F95F4A]/15 px-2.5 text-[11.5px] font-semibold text-[#fafafa] transition-colors hover:bg-[#F95F4A]/25"
          >
            <RefreshCw size={12} strokeWidth={1.8} />
            Reconnect
          </button>
        </div>
      ) : null}

      {isRunning ? (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
            <div className="flex min-w-0 items-center gap-2 text-[11.5px] text-[#a1a1aa]">
              {session.status === "paused" ? (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#fbbf24]" />
              ) : session.status === "live" ? (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#32d583]" />
              ) : (
                <Loader size={12} />
              )}
              <span className="truncate">
                {session.status === "paused"
                  ? "Paused"
                  : session.status !== "live"
                    ? "Connecting"
                    : session.transportMode === "sfu"
                      ? transcript.isController
                        ? "Listening to the room"
                        : "Following live"
                      : transcript.isController
                      ? transcript.isStreamingAudio
                        ? "Listening to the room"
                        : "Connecting audio"
                      : "Following live"}
              </span>
              {transcript.supportsCaptionLanguage && isRunning && !canSwitchLanguage ? (
                <span className="shrink-0 text-[#d4d4d8]">
                  {captionLanguageLabel(shownLanguage) ?? "Auto-detect"}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canSwitchLanguage ? (
                <>
                  <label htmlFor="captions-language-live" className="sr-only">
                    Meeting language
                  </label>
                  <CaptionLanguageSelect
                    id="captions-language-live"
                    value={shownLanguage ?? ""}
                    defaultLabel={shownLanguage ? undefined : "Auto-detect"}
                    provider={sessionProvider}
                    onChange={(code) => {
                      void transcript.takeover({
                        language: code,
                        providerLanguage: captionProviderCode(sessionProvider, code),
                        transcriptModel: session.transcriptModel,
                        qaModel: session.qaModel,
                      });
                    }}
                    className="h-7 max-w-[7.5rem] rounded-lg border border-white/10 bg-[#18181b] px-1.5 text-[11.5px] text-[#d4d4d8] outline-none hover:text-[#fafafa] focus:border-[#4F9CF9]/60"
                  />
                </>
              ) : null}
              {transcript.canPause &&
              (session.status === "live" || session.status === "paused") ? (
                <button
                  onClick={
                    transcript.isPaused ? transcript.resume : transcript.pause
                  }
                  aria-label={
                    transcript.isPaused
                      ? "Resume transcription"
                      : "Pause transcription"
                  }
                  title={
                    transcript.isPaused
                      ? "Resume transcription"
                      : "Pause transcription"
                  }
                  className={[
                    "inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-semibold transition-colors",
                    transcript.isPaused
                      ? "bg-[#fbbf24]/15 text-[#fbbf24] hover:bg-[#fbbf24]/25"
                      : "text-[#a1a1aa] hover:bg-white/[0.06] hover:text-[#fafafa]",
                  ].join(" ")}
                >
                  {transcript.isPaused ? (
                    <Play size={13} strokeWidth={2} />
                  ) : (
                    <Pause size={13} strokeWidth={2} />
                  )}
                  {transcript.isPaused ? "Resume" : "Pause"}
                </button>
              ) : null}
              {transcript.canStop ? (
                <button
                  onClick={transcript.stop}
                  aria-label="Stop transcript"
                  title="Stop transcript"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#ffb4ad] transition-colors hover:bg-[#f97066]/10 hover:text-[#ffd2cf]"
                >
                  <Square size={13} strokeWidth={1.8} />
                </button>
              ) : null}
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            {activeTab === "transcript" ? (
              <TranscriptView segments={transcript.allSegments} />
            ) : activeTab === "ask" && !transcript.isViewOnly ? (
              <AskView messages={transcript.qaMessages} onAsk={askAboutNotes} />
            ) : (
              <MinutesView transcript={transcript} onPostRecap={onPostRecap} />
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 border-t border-white/10 bg-[#18181b] px-3 py-3">
            <button
              onClick={handleCopy}
              disabled={!canExport}
              className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[12px] font-semibold text-[#d4d4d8] transition-colors hover:bg-white/[0.08] hover:text-[#fafafa] disabled:cursor-not-allowed disabled:bg-white/[0.02] disabled:text-[#71717a]"
            >
              <ClipboardCopy size={14} strokeWidth={1.8} />
              {copyState === "copied"
                ? "Copied"
                : copyState === "failed"
                  ? "Failed"
                  : "Copy"}
            </button>
            <button
              onClick={handleDownload}
              disabled={!canExport}
              className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[12px] font-semibold text-[#d4d4d8] transition-colors hover:bg-white/[0.08] hover:text-[#fafafa] disabled:cursor-not-allowed disabled:bg-white/[0.02] disabled:text-[#71717a]"
            >
              <Download size={14} strokeWidth={1.8} />
              Export
            </button>
          </div>
        </>
      ) : (
        <StartStage
          transcript={transcript}
          roomAi={roomAi}
          confirmAiUse={confirmAiUse}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}
      </div>
    </div>
  );
}
