const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const readDirectUrl = (value: string | undefined): string => {
  const configured = value?.trim().replace(/\/+$/, "") ?? "";
  if (!configured) return "";
  const url = URL.canParse(configured) ? new URL(configured) : null;
  const isAllowed =
    url?.protocol === "https:" || (url?.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  if (!isAllowed || url.origin !== configured.toLowerCase()) {
    throw new Error("SFU_DIRECT_URL must be an https origin, such as https://sfu-a-direct.example.com.");
  }
  return url.origin;
};
