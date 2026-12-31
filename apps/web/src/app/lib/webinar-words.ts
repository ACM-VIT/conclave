export interface WebinarDetails {
  title: string;
  hostName: string;
  startsAt: number;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export const webinarStart = (startsAt: number): string =>
  new Date(startsAt).toLocaleString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export const webinarByline = ({ hostName, startsAt }: WebinarDetails): string =>
  [hostName, webinarStart(startsAt)].filter(Boolean).join(", ");

export const webinarCountdown = (msToStart: number): string => {
  const totalSeconds = Math.max(0, Math.floor(msToStart / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  if (days > 0) return days === 1 ? "1 day" : `${days} days`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = pad(totalSeconds % 60);
  return hours > 0 ? `${hours}:${pad(minutes)}:${seconds}` : `${minutes}:${seconds}`;
};

export const gettingReady = (hostName: string | undefined, waiting = 0): string =>
  [
    `${hostName || "The host"} is getting ready.`,
    waiting > 1 ? `${waiting} people are waiting.` : null,
  ]
    .filter(Boolean)
    .join(" ");

export const askForRecording = (hostName: string | undefined): string =>
  `Ask ${hostName || "the host"} for a recording.`;
