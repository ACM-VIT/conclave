import type { MeetingMedia } from "../../src/app/components/JoinScreen";
import { READY_TO_JOIN } from "../../src/app/lib/join-card";

const noop = () => {};

const NO_MEETING_MEDIA: MeetingMedia = {
  stream: null,
  isMicOn: false,
  isCameraOn: false,
  toggleMic: noop,
  toggleCamera: noop,
  setAudioOnly: noop,
};

export const CARD_BEFORE_JOINING = {
  phase: READY_TO_JOIN,
  meetingMedia: NO_MEETING_MEDIA,
  onCancelEntry: noop,
  onDismissEntry: noop,
  onInviteCode: noop,
};
