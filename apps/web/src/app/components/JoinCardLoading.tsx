"use client";

import { Headphones, Mic, Plus, ScanFace, Video } from "lucide-react";
import { useParams } from "next/navigation";
import { useId } from "react";
import { roomIdFromMeetingPath } from "@/lib/meeting-links";
import { READY_TO_JOIN, joinCardWords } from "../lib/join-card";
import {
  CARD_FIELD,
  CARD_GHOST,
  CARD_JOIN_BAR,
  CARD_JOIN_INLINE,
  CARD_LABEL,
  CARD_PREVIEW,
  CARD_PRIMARY,
  CardHeading,
  CardPage,
  WideCard,
} from "./CardFrame";
import DeviceSelect from "./DeviceSelect";
import { AccountRow, GuestRows } from "./JoinCardWho";

type Account = { name?: string | null; email?: string | null };

const PREVIEW_CONTROLS = [Mic, Video, ScanFace, Headphones];
const nothing = () => {};
const revealNothing = async () => {};

function PreviewLoading() {
  return (
    <div className={CARD_PREVIEW}>
      <div className="flex min-h-0 flex-1 flex-col justify-end p-3 pb-4">
        <div className="flex shrink-0 items-center justify-center gap-2.5">
          {PREVIEW_CONTROLS.map((Icon, index) => (
            <span
              key={index}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#232327] text-[#fafafa]/35"
            >
              <Icon size={18} />
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function JoinCardLoading({
  roomCode,
  account = null,
  isSignedIn = Boolean(account),
}: {
  roomCode: string | null;
  account?: Account | null;
  isSignedIn?: boolean;
}) {
  const nameInputId = useId();
  const isRoutedRoom = roomCode !== null;
  const { title, detail } = joinCardWords(READY_TO_JOIN, {
    isRoutedRoom,
    isSlow: false,
    showsWhoToWaitFor: false,
  });
  const mainButton = (
    <button type="button" disabled className={CARD_PRIMARY}>
      {isRoutedRoom ? null : <Plus size={18} aria-hidden="true" />}
      {isRoutedRoom ? "Join" : "New meeting"}
    </button>
  );
  return (
    <CardPage>
      <p role="status" className="sr-only">
        Loading.
      </p>
      <WideCard
        agreeBy={isRoutedRoom ? "joining" : "starting or joining"}
        left={<PreviewLoading />}
      >
        <CardHeading title={title} detail={detail} />
        {isSignedIn ? (
          <AccountRow name={account?.name ?? ""} detail={account?.email ?? null} />
        ) : (
          <GuestRows
            nameInputId={nameInputId}
            name=""
            placeholder=""
            isLocked
            waitingFor={null}
            signIn={
              <button type="button" disabled className={CARD_GHOST}>
                Sign in
              </button>
            }
          />
        )}
        <div className="space-y-2">
          <DeviceSelect
            icon={Video}
            label="Camera"
            emptyLabel=" "
            isOn
            devices={[]}
            deviceId={undefined}
            onSelect={nothing}
            onReveal={revealNothing}
          />
          <DeviceSelect
            icon={Mic}
            label="Microphone"
            emptyLabel=" "
            isOn
            devices={[]}
            deviceId={undefined}
            onSelect={nothing}
            onReveal={revealNothing}
          />
        </div>
        {isRoutedRoom ? null : mainButton}
        <div className="space-y-1.5">
          <div className="flex min-h-[16px] items-center">
            <span className={CARD_LABEL}>{isRoutedRoom ? "Room" : "Join with a code"}</span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              readOnly
              value={roomCode ?? ""}
              aria-label={isRoutedRoom ? "Room" : "Join with a code"}
              className={`${CARD_FIELD} min-w-0 flex-1`}
            />
            {isRoutedRoom ? null : (
              <button type="button" disabled className={CARD_JOIN_INLINE}>
                Join
              </button>
            )}
          </div>
        </div>
        {isRoutedRoom ? <div className={CARD_JOIN_BAR}>{mainButton}</div> : null}
      </WideCard>
    </CardPage>
  );
}

export default function RouteJoinCardLoading({ isSignedIn }: { isSignedIn: boolean }) {
  const { code } = useParams<{ code?: string }>();
  return (
    <JoinCardLoading
      roomCode={code === undefined ? null : roomIdFromMeetingPath(decodeURIComponent(code))}
      isSignedIn={isSignedIn}
    />
  );
}
