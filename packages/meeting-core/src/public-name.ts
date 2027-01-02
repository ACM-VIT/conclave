const EMAIL_ADDRESS = /[^\s@]@[^\s@]+\.[^\s@]/;

export const UNNAMED_PARTICIPANT = "Participant";
export const UNNAMED_GUEST = "Guest";

export interface PresenterName {
  userId: string;
  displayName: string;
}

export const holdsEmailAddress = (text: string): boolean => EMAIL_ADDRESS.test(text);

export const publicName = (name: string | null | undefined): string => {
  const trimmed = name?.trim().replace(/\s+/g, " ") ?? "";
  return holdsEmailAddress(trimmed) ? "" : trimmed;
};

export const cutName = (name: string, limit: number): string =>
  holdsEmailAddress(name) ? name : name.slice(0, limit);
