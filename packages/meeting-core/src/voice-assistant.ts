export const VOICE_ASSISTANT_SESSION = "agent-session";

export const voiceAssistantSession = (userId: string): string | null => {
  const session = userId.split("#")[1];
  return session?.startsWith(`${VOICE_ASSISTANT_SESSION}-`) ? session : null;
};

export const isVoiceAssistantSeat = (userId: string): boolean =>
  voiceAssistantSession(userId) !== null;
