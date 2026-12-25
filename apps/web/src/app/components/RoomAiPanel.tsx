"use client";

import type { RoomAiController } from "../hooks/useRoomAi";
import RoomAiSettings from "./RoomAiSettings";
import PanelNoticeSlot from "./PanelNoticeSlot";
import PanelHeader from "./PanelHeader";

export default function RoomAiPanel({
  controller,
  onClose,
}: {
  controller: RoomAiController;
  onClose: () => void;
}) {
  const status = !controller.connected ? "Reconnecting" : !controller.ready ? "Loading" : null;
  return (
    <aside
      aria-label="Room AI"
      className="safe-area-pt safe-area-pb fixed right-0 top-0 bottom-0 z-40 flex w-full sm:w-[360px] flex-col overflow-hidden border-l border-white/10 bg-[#18181b] animate-panel-in"
      style={{ fontFamily: "'PolySans Trial', sans-serif" }}
    >
      <PanelHeader title="Room AI" note={status} onClose={onClose} closeLabel="Close Room AI" />
      <PanelNoticeSlot />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <RoomAiSettings controller={controller} onClose={onClose} embedded />
      </div>
    </aside>
  );
}
