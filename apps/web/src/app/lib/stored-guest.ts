import { readLocal, writeLocal } from "./local-storage";

const GUEST_USER_STORAGE_KEY = "conclave:guest-user";

export const readStoredGuest = (): string | null => readLocal(GUEST_USER_STORAGE_KEY);

export const storeGuest = (guest: { id?: string } | null): void =>
  writeLocal(GUEST_USER_STORAGE_KEY, guest && JSON.stringify(guest));
