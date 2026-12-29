import { z } from "zod";
import { randomUuid } from "./random-uuid";

const ID_COOKIE = "conclave_telemetry_id";
const MAX_AGE_SECONDS = 365 * 24 * 3600;
const SDK_STORE = /^ph_.+_posthog/;
const VisitorId = z.uuid();

const cookieEntries = (): Array<{ name: string; value: string }> =>
  document.cookie.split("; ").map((entry) => {
    const [name, ...value] = entry.split("=");
    return { name, value: value.join("=") };
  });

const removeSdkCookies = (): void => {
  const labels = window.location.hostname.split(".");
  const domains = labels.map((_, index) => `; Domain=${labels.slice(index).join(".")}`);
  for (const { name } of cookieEntries()) {
    if (!SDK_STORE.test(name)) continue;
    for (const domain of ["", ...domains]) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
  }
};

const removeSdkLocalStorage = (): void => {
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? "");
  for (const key of keys) if (SDK_STORE.test(key)) localStorage.removeItem(key);
};

const keepVisitorId = (): string => {
  const stored = VisitorId.safeParse(cookieEntries().find(({ name }) => name === ID_COOKIE)?.value);
  const id = stored.success ? stored.data : randomUuid();
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ID_COOKIE}=${id}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
  return id;
};

const attempt = <T>(run: () => T): T | null => {
  try {
    return run();
  } catch {
    return null;
  }
};

export const startVisit = (): string => {
  attempt(removeSdkLocalStorage);
  attempt(removeSdkCookies);
  return attempt(keepVisitorId) ?? randomUuid();
};
