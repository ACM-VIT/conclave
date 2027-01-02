import { Headphones, MonitorUp } from "lucide-react";
import InCallNoticeCard from "./InCallNoticeCard";

export default function AudioOnlyNotice({
  hiddenPresenterName,
  isStageTaken,
  onShowScreen,
  onTurnOff,
}: {
  hiddenPresenterName: string | null;
  isStageTaken: boolean;
  onShowScreen: () => void;
  onTurnOff: () => void;
}) {
  return hiddenPresenterName && !isStageTaken ? (
    <InCallNoticeCard
      icon={MonitorUp}
      title={`Audio-only mode is on. ${hiddenPresenterName} is presenting.`}
      actionLabel="Show screen"
      onAction={onShowScreen}
    />
  ) : (
    <InCallNoticeCard icon={Headphones} title="Audio-only mode is on" actionLabel="Turn off" onAction={onTurnOff} />
  );
}
