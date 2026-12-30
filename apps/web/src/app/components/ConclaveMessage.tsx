"use client";

import {
  BrainIcon,
  ChevronDownIcon,
  FileTextIcon,
  CircleDotIcon,
  GlobeIcon,
  ListTreeIcon,
  PencilLineIcon,
  PanelsTopLeftIcon,
  type LucideIcon,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import {
  type AssistantCardAnswer,
  type AssistantChatMessage,
  type AssistantTask,
  CONCLAVE_ASSISTANT_NAME,
} from "../lib/conclave-assistant";
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtHeader,
  ChainOfThoughtSearchResult,
  ChainOfThoughtSearchResults,
  ChainOfThoughtStep,
} from "./ai-elements/chain-of-thought";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ai-elements/collapsible";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "./ai-elements/reasoning";
import ChatMessageActions from "./ChatMessageActions";
import { Response } from "./ai-elements/response";
import { Shimmer } from "./ai-elements/shimmer";
import RemovePersonCard from "./RemovePersonCard";

const TASK_META: Record<
  AssistantTask["kind"],
  { icon: LucideIcon; running: string; done: string }
> = {
  reasoning: {
    icon: BrainIcon,
    running: "Thinking through the request",
    done: "Thought through the request",
  },
  web_search: {
    icon: GlobeIcon,
    running: "Searching the web",
    done: "Searched the web",
  },
  transcript: {
    icon: FileTextIcon,
    running: "Reading the transcript",
    done: "Read the meeting transcript",
  },
  github_issue: {
    icon: CircleDotIcon,
    running: "Preparing a GitHub issue",
    done: "Finished the GitHub issue request",
  },
  browser: {
    icon: PanelsTopLeftIcon,
    running: "Using the shared browser",
    done: "Used the shared browser",
  },
  answer: {
    icon: PencilLineIcon,
    running: "Writing the answer",
    done: "Wrote the answer",
  },
};

const TaskStep = ({ task }: { task: AssistantTask }) => {
  const meta = TASK_META[task.kind];
  const Icon = meta.icon;
  return (
    <ChainOfThoughtStep
      icon={<Icon className="size-3.5" />}
      label={task.status === "done" ? meta.done : meta.running}
      status={task.status === "done" ? "complete" : "active"}
    >
      {task.query ? (
        <ChainOfThoughtSearchResults>
          <ChainOfThoughtSearchResult>{task.query}</ChainOfThoughtSearchResult>
        </ChainOfThoughtSearchResults>
      ) : null}
    </ChainOfThoughtStep>
  );
};

interface ConclaveMessageProps {
  message: AssistantChatMessage;
  isNew: boolean;
  onToolApproval?: (
    answerId: string,
    decision: AssistantCardAnswer,
  ) => void;
  onReport?: () => void;
}

function ConclaveMessage({
  message,
  isNew,
  onToolApproval,
  onReport,
}: ConclaveMessageProps) {
  const status = message.assistantStatus ?? "done";
  const isStreaming = status === "streaming";
  const isError = status === "error";
  const approval = message.toolApproval;
  const removal = message.removal;
  const [approvalChecked, setApprovalChecked] = useState(false);

  useEffect(() => {
    setApprovalChecked(false);
  }, [approval?.id]);

  const tasks = message.tasks ?? [];
  const visibleTasks = tasks.filter(
    (task) =>
      task.kind === "web_search" ||
      task.kind === "transcript" ||
      task.kind === "github_issue" ||
      task.kind === "browser",
  );
  const reasoning = message.reasoning?.trim() ?? "";
  const answer = message.content.trim();
  const hasAnswer = answer.length > 0;
  const hasReasoning = reasoning.length > 0;
  const reasoningStreaming =
    isStreaming &&
    hasReasoning &&
    (message.reasoningStatus ?? "streaming") === "streaming";
  const hasRunningTask = visibleTasks.some((task) => task.status !== "done");
  const isProcessRunning = reasoningStreaming || hasRunningTask;
  const hasProcess = !isError && (visibleTasks.length > 0 || hasReasoning);

  const keepProcessOpen = isStreaming || isProcessRunning;
  const [reasoningOpen, setReasoningOpen] = useState(keepProcessOpen);
  const [actionsOpen, setActionsOpen] = useState(keepProcessOpen);
  const wasOpenForWorkRef = useRef(keepProcessOpen);
  useEffect(() => {
    if (keepProcessOpen) {
      setReasoningOpen(true);
      setActionsOpen(true);
      wasOpenForWorkRef.current = true;
      return;
    }
    if (wasOpenForWorkRef.current) {
      wasOpenForWorkRef.current = false;
      const timer = setTimeout(() => {
        setReasoningOpen(false);
        setActionsOpen(false);
      }, 700);
      return () => clearTimeout(timer);
    }
  }, [keepProcessOpen]);

  return (
    <div
      className={`group mt-4 flex justify-start gap-3 first:mt-0 ${
        isNew ? "web-chat-message-new-peer" : ""
      }`}
    >
      <div className="w-9 shrink-0">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F95F4A] text-[13px] font-semibold text-white">
          C
        </span>
      </div>
      <div className="min-w-0 max-w-[84%] flex-1">
        <div className="mb-1 flex items-baseline gap-2">
          <span className="truncate text-[13px] font-medium text-[#fafafa]">
            {CONCLAVE_ASSISTANT_NAME}
          </span>
          <span className="shrink-0 rounded-full bg-white/[0.08] px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wide text-[#a1a1aa]">
            AI
          </span>
        </div>
        <div className="relative flex max-w-full items-end">
          <div
            className={`inline-block min-w-0 max-w-full overflow-hidden rounded-[18px] rounded-tl-md px-3.5 py-2.5 ${
              isError
                ? "bg-red-500/[0.08] ring-1 ring-red-500/20"
                : "bg-white/[0.05] ring-1 ring-[#F95F4A]/20"
            }`}
          >
            {hasReasoning ? (
              <Reasoning
                className={
                  visibleTasks.length > 0 || hasAnswer || removal ? "mb-2.5" : ""
                }
                isStreaming={reasoningStreaming}
                open={reasoningOpen}
                onOpenChange={setReasoningOpen}
              >
                <ReasoningTrigger />
                <ReasoningContent>{reasoning}</ReasoningContent>
              </Reasoning>
            ) : null}

            {visibleTasks.length > 0 ? (
              <ChainOfThought
                className="mb-2.5"
                open={actionsOpen}
                onOpenChange={setActionsOpen}
              >
                <ChainOfThoughtHeader icon={<ListTreeIcon className="size-3.5" />}>
                  {isProcessRunning ? (
                    <Shimmer as="span">Working</Shimmer>
                  ) : (
                    "Actions"
                  )}
                </ChainOfThoughtHeader>
                <ChainOfThoughtContent>
                  {visibleTasks.map((task) => (
                    <TaskStep key={task.id} task={task} />
                  ))}
                </ChainOfThoughtContent>
              </ChainOfThought>
            ) : null}

            {status === "approval_required" && approval ? (
              <div className="mb-1 overflow-hidden rounded-xl border border-white/10 bg-black/25">
                <div className="px-3.5 py-3">
                  <div className="flex items-center gap-2 text-[12px] font-semibold text-[#fafafa]">
                    <CircleDotIcon className="size-3.5 text-[#F95F4A]" />
                    Create GitHub issue
                  </div>
                  <p className="mt-1.5 text-[13px] font-medium leading-snug text-[#f4f4f5]">
                    {approval.title}
                  </p>
                </div>
                <Collapsible className="border-t border-white/[0.08]">
                  <CollapsibleTrigger className="group/body flex w-full items-center gap-1.5 px-3.5 py-2 text-left text-[11px] font-medium text-[#a1a1aa] transition-colors hover:text-[#d4d4d8]">
                    <ChevronDownIcon className="size-3 transition-transform group-data-[state=open]/body:rotate-180" />
                    Issue body
                  </CollapsibleTrigger>
                  <CollapsibleContent className="web-collapsible overflow-hidden outline-none">
                    <div className="max-h-44 overflow-y-auto px-3.5 pb-3">
                      <Response className="web-markdown-compact text-[11.5px] leading-normal text-[#d4d4d8]">
                        {approval.body}
                      </Response>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
                <div className="border-t border-white/[0.08] px-3.5 py-3">
                  <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-relaxed text-[#d4d4d8]">
                    <input
                      type="checkbox"
                      checked={approvalChecked}
                      onChange={(event) =>
                        setApprovalChecked(event.currentTarget.checked)
                      }
                      className="mt-[3px] size-3.5 shrink-0 accent-[#F95F4A]"
                    />
                    I reviewed this issue and approve creating it.
                  </label>
                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => onToolApproval?.(message.id, "deny")}
                      className="inline-flex h-8 items-center rounded-full px-3.5 text-[12px] font-medium text-[#a1a1aa] transition-colors duration-[120ms] hover:bg-white/[0.06] hover:text-[#fafafa]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!approvalChecked}
                      onClick={() => onToolApproval?.(message.id, "approve")}
                      className="inline-flex h-8 items-center rounded-full bg-[#F95F4A] px-4 text-[12px] font-semibold text-white transition-[filter] duration-[120ms] hover:brightness-105 disabled:cursor-not-allowed disabled:bg-[#232327] disabled:text-[#fafafa]/40"
                    >
                      Create issue
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {removal && removal.state !== "settled" ? (
              <RemovePersonCard
                people={removal.people}
                isRemoving={removal.state === "removing"}
                onRemove={(removeUserId) =>
                  onToolApproval?.(message.id, { removeUserId })
                }
                onCancel={() => onToolApproval?.(message.id, "deny")}
              />
            ) : null}

            {isStreaming && !hasAnswer && !hasProcess ? (
              <Shimmer className="text-[13px]">Thinking</Shimmer>
            ) : isError ? (
              <p className="text-[13px] leading-relaxed text-red-300">
                {message.content}
              </p>
            ) : removal?.state === "settled" ? (
              <p className="text-[13px] leading-relaxed text-[#fafafa] [overflow-wrap:anywhere]">
                {message.content}
              </p>
            ) : hasAnswer ? (
              <Response>{message.content}</Response>
            ) : null}
            {isStreaming && hasAnswer ? (
              <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-[#F95F4A] align-text-bottom" />
            ) : null}
          </div>
          <ChatMessageActions
            isOwn={false}
            reactions={[]}
            onReport={
              status === "done" &&
              hasAnswer &&
              !removal &&
              !message.isMissingFromRoom
                ? onReport
                : undefined
            }
          />
        </div>
      </div>
    </div>
  );
}

export default memo(ConclaveMessage);
