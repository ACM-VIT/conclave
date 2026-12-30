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
  Pause,
  Play,
  RefreshCw,
  Send,
  Settings2,
  Square,
  Tag,
} from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Avatar } from "@conclave/ui-tokens/web";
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
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "./ai-elements/conversation";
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
import PanelHeader, { PANEL_ICON_BUTTON_CLASS } from "./PanelHeader";
import PanelTabs from "./PanelTabs";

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

const TRANSCRIPT_TABS: readonly { id: TranscriptTab; label: string }[] = [
  { id: "transcript", label: "Transcript" },
  { id: "ask", label: "Ask" },
  { id: "minutes", label: "Minutes" },
];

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
            <Loader2 size={11} className="animate-spin text-[#a1a1aa]" />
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

const NOTES_ABOUT = [
  { icon: FileText, title: "Transcript", detail: "Who said what, as they speak" },
  { icon: HelpCircle, title: "Ask", detail: "Answers from the meeting so far" },
  { icon: ListTodo, title: "Minutes", detail: "Summary, decisions and action items" },
] as const;

function NotesAbout({ canAsk }: { canAsk: boolean }) {
  return (
    <ul className="divide-y divide-white/[0.06] rounded-xl bg-white/[0.04]">
      {NOTES_ABOUT.filter(({ title }) => canAsk || title !== "Ask").map(({ icon: Icon, title, detail }) => (
        <li key={title} className="flex items-center gap-3 px-3.5 py-2.5">
          <Icon aria-hidden size={17} strokeWidth={1.75} className="shrink-0 text-[#fafafa]/60" />
          <span className="min-w-0">
            <span className="block text-[13px] font-medium text-[#fafafa]">{title}</span>
            <span className="block text-[12px] leading-snug text-[#fafafa]/55">{detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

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
        className="mt-1.5 h-10 w-full rounded-lg border border-white/10 bg-black/20 px-3 text-[12px] text-[#fafafa] outline-none focus:border-[#F95F4A]/60 disabled:opacity-60"
      />
    </label>
  );
  const covered = (name: typeof provider | typeof assistantProvider) => (
    <p className="flex items-center gap-1.5 text-[11.5px] text-[#a1a1aa]">
      <CheckCircle2 size={12} className="shrink-0" />
      {sourceLabel(name)}
    </p>
  );
  if (transcript.isViewOnly) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-1">
          <NotesAbout canAsk={false} />
        </div>
        <p className="flex min-h-[68px] shrink-0 items-center justify-center border-t border-white/10 px-4 py-3 text-center text-[13px] text-[#a1a1aa]">
          Waiting for the host to start notes
        </p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col text-left">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-5 pt-1">
        {needsTakeover ? null : <NotesAbout canAsk />}
            <fieldset disabled={isSubmitting} className="space-y-2.5">
              <legend className="mb-2 text-[12px] font-semibold text-[#fafafa]">
                Audio transcription
              </legend>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1">
                {LIVE_TRANSCRIPT_TRANSCRIPTION_MODELS.map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    aria-pressed={provider === model.provider}
                    onClick={() => {
                      setTranscriptModel(model.id);
                      setApiKey("");
                    }}
                    className={`h-9 rounded-lg text-[12px] font-semibold transition-colors disabled:opacity-60 ${provider === model.provider ? "bg-white/[0.12] text-white" : "text-[#a1a1aa] hover:bg-white/[0.04] hover:text-white"}`}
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
              className="space-y-2.5"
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
                className="space-y-2"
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
                  className="h-10 w-full rounded-lg border border-white/10 bg-[#18181b] px-3 text-[12px] text-[#fafafa] outline-none focus:border-[#F95F4A]/60"
                />
              </fieldset>
            ) : null}
      </div>
      <div className="shrink-0 space-y-2 border-t border-white/10 px-4 py-3">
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
  );
}

function EmptyState({ title, detail }: { title: ReactNode; detail: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-8 text-center">
      <p className="text-[14px] font-semibold text-[#fafafa]">{title}</p>
      <p className="max-w-[15rem] text-[12.5px] leading-relaxed text-[#fafafa]/55">{detail}</p>
    </div>
  );
}

function TranscriptFallback() {
  return <EmptyState title="Listening" detail="Words appear here as people speak." />;
}

function AskFallback() {
  return <EmptyState title="Ask the meeting" detail="Only you see the answers." />;
}

function MinutesFallback() {
  return <EmptyState title="No minutes yet" detail="They fill in as people talk." />;
}

function MinutesBuilding() {
  return (
    <EmptyState
      title={<Shimmer as="span" className="text-[14px] font-semibold">Writing minutes</Shimmer>}
      detail="They fill in as people talk."
    />
  );
}

const TRANSCRIPT_PAUSE_MARKER_MS = 3 * 60 * 1000;

const formatSpokenAt = (value: number) =>
  new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const isSameGroup = (
  previous: { group: TranscriptGroup },
  next: { group: TranscriptGroup },
) =>
  previous.group.speakerDisplayName === next.group.speakerDisplayName &&
  previous.group.segments.length === next.group.segments.length &&
  previous.group.segments.every((segment, index) => segment === next.group.segments[index]);

const TranscriptGroupRow = memo(function TranscriptGroupRow({ group }: { group: TranscriptGroup }) {
  return (
    <div className="flex w-full gap-2.5">
      <Avatar name={group.speakerDisplayName} id={group.speakerUserId} size={28} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-semibold text-[#fafafa]">{group.speakerDisplayName}</span>
          <span className="shrink-0 text-[11px] tabular-nums text-[#fafafa]/45">
            {formatSpokenAt(group.segments[0].startMs)}
          </span>
        </div>
        {group.segments.map((segment) => (
          <p
            key={segment.itemId}
            className={`break-words text-[13.5px] leading-relaxed ${segment.isFinal ? "text-[#e4e4e7]" : "text-[#a1a1aa]"}`}
          >
            {segment.text}
          </p>
        ))}
      </div>
    </div>
  );
}, isSameGroup);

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
      <ConversationContent className="gap-5">
        {rows.map(({ group, pauseBefore }) => {
          return (
            <Fragment key={group.key}>
              {pauseBefore ? (
                <div className="flex items-center gap-3 px-1" aria-hidden="true">
                  <span className="h-px flex-1 bg-white/[0.06]" />
                  <span className="text-[10px] tabular-nums text-[#52525b]">
                    {formatSpokenAt(group.segments[0].startMs)}
                  </span>
                  <span className="h-px flex-1 bg-white/[0.06]" />
                </div>
              ) : null}
              <TranscriptGroupRow group={group} />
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
  isWaiting,
  onAsk,
}: {
  messages: TranscriptQaMessage[];
  isWaiting: boolean;
  onAsk: (question: string) => boolean | Promise<boolean>;
}) {
  const [input, setInput] = useState("");
  const isBusy =
    isWaiting ||
    messages.some(
      (message) => message.role === "assistant" && message.status === "streaming",
    );

  const sendQuestion = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || isBusy) return;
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
              status={isBusy ? "submitted" : "ready"}
              disabled={!input.trim() || isBusy}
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
  const statusText =
    session.status === "paused"
      ? "Paused"
      : session.status !== "live"
        ? "Connecting"
        : session.transportMode !== "sfu" && transcript.isController && !transcript.isStreamingAudio
          ? "Connecting audio"
          : null;
  const tabs = useMemo(
    () =>
      transcript.isViewOnly
        ? TRANSCRIPT_TABS.filter((tab) => tab.id !== "ask")
        : TRANSCRIPT_TABS,
    [transcript.isViewOnly],
  );

  useEffect(() => {
    if (!tabs.some((tab) => tab.id === activeTab)) {
      setActiveTab("transcript");
    }
  }, [activeTab, tabs]);

  const { ask } = transcript;
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const currentNotesRef = useCurrentNotes(session.startedAt);
  const isAskWaitingRef = useRef(false);
  const [isAskWaiting, setIsAskWaiting] = useState(false);
  const askAboutNotes = useCallback(
    async (question: string) => {
      if (isAskWaitingRef.current) return false;
      isAskWaitingRef.current = true;
      setIsAskWaiting(true);
      try {
        const accepted = await confirmAiUse(
          "assistant",
          (room) => notesQuestionCompanies(sessionRef.current, room),
          currentNotesRef.current,
        );
        return accepted && (await ask(question));
      } finally {
        isAskWaitingRef.current = false;
        setIsAskWaiting(false);
      }
    },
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
      <PanelHeader
        title="Live notes"
        note={isRunning ? statusText ?? (transcript.isViewOnly ? "View only" : undefined) : undefined}
        onClose={onClose}
        closeLabel="Close transcript"
        closeTitle="Close transcript"
      >
        {isRunning && transcript.canPause && (session.status === "live" || session.status === "paused") ? (
          <button
            type="button"
            onClick={transcript.isPaused ? transcript.resume : transcript.pause}
            aria-label={transcript.isPaused ? "Resume transcription" : "Pause transcription"}
            title={transcript.isPaused ? "Resume transcription" : "Pause transcription"}
            className={PANEL_ICON_BUTTON_CLASS}
          >
            {transcript.isPaused ? <Play size={16} strokeWidth={1.75} /> : <Pause size={16} strokeWidth={1.75} />}
          </button>
        ) : null}
        {isRunning && transcript.canStop ? (
          <button
            type="button"
            onClick={transcript.stop}
            aria-label="Stop transcript"
            title="Stop transcript"
            className={PANEL_ICON_BUTTON_CLASS}
          >
            <Square size={15} strokeWidth={1.75} />
          </button>
        ) : null}
        {roomAi && !transcript.isViewOnly ? (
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
      {isRunning ? (
        <PanelTabs tabs={tabs} active={activeTab} onChange={setActiveTab} idPrefix="transcript" />
      ) : null}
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
          {transcript.supportsCaptionLanguage ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-2 text-[12.5px] text-[#a1a1aa]">
              {canSwitchLanguage ? (
                <>
                  <label htmlFor="captions-language-live">Meeting language</label>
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
                    className="h-7 max-w-[9rem] rounded-lg border border-white/10 bg-[#18181b] px-1.5 text-[12px] text-[#d4d4d8] outline-none hover:text-[#fafafa] focus:border-[#F95F4A]/60"
                  />
                </>
              ) : (
                <>
                  <span>Meeting language</span>
                  <span className="flex h-7 items-center text-[#d4d4d8]">
                    {captionLanguageLabel(shownLanguage) ?? "Auto-detect"}
                  </span>
                </>
              )}
            </div>
          ) : null}

          <div
            id={`transcript-tabpanel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`transcript-tab-${activeTab}`}
            className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            {activeTab === "transcript" ? (
              <TranscriptView segments={transcript.allSegments} />
            ) : activeTab === "ask" && !transcript.isViewOnly ? (
              <AskView
                messages={transcript.qaMessages}
                isWaiting={isAskWaiting}
                onAsk={askAboutNotes}
              />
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
