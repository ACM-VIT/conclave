"use client";

import {
  pageSizeForStage,
  type SharedBrowserPage as PageState,
} from "@conclave/meeting-core/shared-browser";
import { Globe } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { siteOf } from "../lib/shared-browser/address";
import type { SharedBrowserLink } from "../lib/shared-browser/page-link";
import SharedBrowserBar, { type Sharer } from "./SharedBrowserBar";
import SharedBrowserPage from "./SharedBrowserPage";
import StageNotice from "./StageNotice";

const RESIZE_AFTER_MS = 250;
const SAY_RECONNECTING_AFTER_MS = 1_000;

interface SharedBrowserStageProps {
  address: string;
  page: PageState;
  sharer: Sharer;
  canUse: boolean;
  isHost: boolean;
  youId: string;
  nameOf: (userId: string) => string;
  link: SharedBrowserLink;
  onClose: () => void;
}

const useLasting = (isTrue: boolean, afterMs: number): boolean => {
  const [hasLasted, setHasLasted] = useState(false);
  useEffect(() => {
    if (!isTrue) return;
    const timer = setTimeout(() => setHasLasted(true), afterMs);
    return () => {
      clearTimeout(timer);
      setHasLasted(false);
    };
  }, [afterMs, isTrue]);
  return isTrue && hasLasted;
};

function SharedBrowserStage({
  address,
  page,
  sharer,
  canUse,
  isHost,
  youId,
  nameOf,
  link,
  onClose,
}: SharedBrowserStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef<HTMLTextAreaElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [picture, setPicture] = useState<"waiting" | "shown" | "failed">("waiting");
  const showPicture = useCallback(() => setPicture("shown"), []);
  const failPicture = useCallback(() => setPicture("failed"), []);
  const isReconnecting = useLasting(page.status === "reconnecting", SAY_RECONNECTING_AFTER_MS);

  useEffect(() => {
    const stage = stageRef.current;
    if (!sharer.isYou || !stage) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isFirst = true;
    const tellSize = () => {
      const { clientWidth: width, clientHeight: height } = stage;
      if (width > 0 && height > 0) link.resize(pageSizeForStage({ width, height }, window.devicePixelRatio));
    };
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(tellSize, isFirst ? 0 : RESIZE_AFTER_MS);
      isFirst = false;
    });
    observer.observe(stage);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [link, sharer.isYou]);

  const reload = () => void link.control("reload");
  const showAgain = () => {
    setPicture("waiting");
    setAttempt((value) => value + 1);
  };

  const notice =
    page.status === "failed" ? (
      <StageNotice
        icon={Globe}
        role="alert"
        title="Couldn't reach the page"
        action={canUse ? { label: "Try again", onClick: reload } : undefined}
      />
    ) : picture === "failed" ? (
      <StageNotice
        icon={Globe}
        role="alert"
        title="Couldn't show the page"
        action={{ label: "Try again", onClick: showAgain }}
      />
    ) : isReconnecting ? (
      <StageNotice busy role="status" title="Reconnecting" />
    ) : picture === "waiting" ? (
      <StageNotice busy role="status" title="Opening page" />
    ) : null;

  return (
    <div
      className="absolute inset-0 flex flex-col bg-[#131316]"
      role="region"
      aria-label="Shared browser"
      data-shared-browser-stage
    >
      <SharedBrowserBar
        address={address}
        page={page}
        sharer={sharer}
        canUse={canUse}
        keyboardRef={keyboardRef}
        onOpen={async (url) => !("error" in (await link.navigate(url)))}
        onControl={(action) => void link.control(action)}
        onAccess={isHost ? (access) => void link.setAccess(access) : undefined}
        onClose={isHost ? onClose : undefined}
      />
      <div ref={stageRef} className="relative min-h-0 flex-1 overflow-hidden">
        {page.renderer && picture !== "failed" ? (
          <SharedBrowserPage
            key={`${page.renderer}:${attempt}`}
            link={link}
            rendererSha256={page.renderer}
            label={page.title || siteOf(address)}
            canUse={canUse}
            isCovered={notice !== null}
            keyboardRef={keyboardRef}
            youId={youId}
            nameOf={nameOf}
            onShown={showPicture}
            onFailed={failPicture}
          />
        ) : null}
        {notice}
      </div>
    </div>
  );
}

export default memo(SharedBrowserStage);
