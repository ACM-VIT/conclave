const EMAIL_ADDRESS = /[^\s@]@[^\s@]+\.[^\s@]/;

export const UNNAMED_PARTICIPANT = "Participant";

export const holdsEmailAddress = (text: string): boolean => EMAIL_ADDRESS.test(text);

export const publicName = (name: string | null | undefined): string => {
  const trimmed = name?.trim().replace(/\s+/g, " ") ?? "";
  return holdsEmailAddress(trimmed) ? "" : trimmed;
};
