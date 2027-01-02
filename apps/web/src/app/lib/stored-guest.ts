const GUEST_USER_STORAGE_KEY = "conclave:guest-user";

export const readStoredGuest = (): string | null => {
  try {
    return window.localStorage.getItem(GUEST_USER_STORAGE_KEY);
  } catch {
    return null;
  }
};

export const storeGuest = (guest: { id?: string } | null): void => {
  try {
    if (guest) {
      window.localStorage.setItem(GUEST_USER_STORAGE_KEY, JSON.stringify(guest));
    } else {
      window.localStorage.removeItem(GUEST_USER_STORAGE_KEY);
    }
  } catch {}
};
