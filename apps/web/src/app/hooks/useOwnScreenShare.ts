"use client";

import { useMemo, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { PresenterName } from "@conclave/meeting-core/public-name";
import type { Socket } from "socket.io-client";
import { presentingNow } from "../lib/screen-share-taken";
import type { MeetError, Producer } from "../lib/types";

interface OwnScreenShareOptions {
  socketRef: RefObject<Socket | null>;
  screenProducerRef: RefObject<Producer | null>;
  screenAudioProducerRef: RefObject<Producer | null>;
  screenShareStreamRef: RefObject<MediaStream | null>;
  stopLocalTrack: (track: MediaStreamTrack) => void;
  setIsScreenSharing: (value: boolean) => void;
  setActiveScreenShareId: Dispatch<SetStateAction<string | null>>;
  setMeetError: (error: MeetError) => void;
}

const shareIdOf = new WeakMap<MediaStream, string>();

export function useOwnScreenShare({
  socketRef,
  screenProducerRef,
  screenAudioProducerRef,
  screenShareStreamRef,
  stopLocalTrack,
  setIsScreenSharing,
  setActiveScreenShareId,
  setMeetError,
}: OwnScreenShareOptions) {
  return useMemo(() => {
    const close = (producer: Producer | null) => {
      if (!producer) return;
      for (const ref of [screenProducerRef, screenAudioProducerRef]) {
        if (ref.current?.id === producer.id) ref.current = null;
      }
      if (producer.track) producer.track.onended = null;
      socketRef.current?.emit("closeProducer", { producerId: producer.id }, () => {});
      try {
        producer.close();
      } catch {}
    };

    const forgetOnTransportClose = (ref: RefObject<Producer | null>, producer: Producer) =>
      producer.on("transportclose", () => {
        if (ref.current?.id === producer.id) ref.current = null;
      });

    const end = (capture = screenShareStreamRef.current): boolean => {
      for (const track of capture?.getTracks() ?? []) {
        track.onended = null;
        stopLocalTrack(track);
      }
      if (capture !== screenShareStreamRef.current) return false;
      const ownShareId = capture ? shareIdOf.get(capture) : undefined;
      screenShareStreamRef.current = null;
      close(screenProducerRef.current);
      close(screenAudioProducerRef.current);
      setIsScreenSharing(false);
      setActiveScreenShareId((active) => (active === ownShareId ? null : active));
      return true;
    };

    return {
      begin: (producer: Producer, capture: MediaStream) => {
        shareIdOf.set(capture, producer.id);
        screenShareStreamRef.current = capture;
        screenProducerRef.current = producer;
        forgetOnTransportClose(screenProducerRef, producer);
        if (producer.track) producer.track.onended = () => void end(capture);
        setIsScreenSharing(true);
        setActiveScreenShareId(producer.id);
      },
      addSound: (producer: Producer, capture: MediaStream) => {
        const isPictureLive = capture.getVideoTracks().some(({ readyState }) => readyState === "live");
        if (!isPictureLive) end(capture);
        if (capture !== screenShareStreamRef.current) {
          close(producer);
          return;
        }
        screenAudioProducerRef.current = producer;
        forgetOnTransportClose(screenAudioProducerRef, producer);
        if (producer.track) producer.track.onended = () => close(producer);
      },
      end,
      endTaken: (presenter: PresenterName, capture?: MediaStream) => {
        if (end(capture)) setMeetError(presentingNow(presenter));
      },
    };
  }, [
    screenAudioProducerRef,
    screenProducerRef,
    screenShareStreamRef,
    setActiveScreenShareId,
    setIsScreenSharing,
    setMeetError,
    socketRef,
    stopLocalTrack,
  ]);
}
