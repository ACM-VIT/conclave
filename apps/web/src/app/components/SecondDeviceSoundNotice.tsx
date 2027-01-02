"use client";

import { VolumeX } from "lucide-react";
import { useMeetVolume } from "../hooks/useMeetVolume";
import { DEFAULT_MEET_VOLUME } from "../lib/meet-volume";
import InCallNotice from "./InCallNotice";
import InCallNoticeCard from "./InCallNoticeCard";

export default function SecondDeviceSoundNotice({
  isSecondDevice,
  onDismiss,
}: {
  isSecondDevice: boolean;
  onDismiss: () => void;
}) {
  const { meetVolume, setMeetVolume } = useMeetVolume();
  return (
    <InCallNotice show={isSecondDevice && meetVolume === 0}>
      <InCallNoticeCard
        icon={VolumeX}
        title="Sound is off here so the call doesn't echo"
        actionLabel="Turn on sound"
        onAction={() => setMeetVolume(DEFAULT_MEET_VOLUME)}
        onDismiss={onDismiss}
      />
    </InCallNotice>
  );
}
