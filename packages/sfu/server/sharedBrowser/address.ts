import { SHARED_BROWSER_MAX_ADDRESS_LENGTH } from "@conclave/meeting-core/shared-browser";

const ALLOW_PRIVATE_URLS = process.env.BROWSER_ALLOW_PRIVATE_URLS === "1";

const isPrivateIpv4 = (hostname: string): boolean => {
  const parts = hostname.split(".");
  if (parts.length !== 4) return false;

  const octets = parts.map((part) => Number(part));
  if (
    octets.some(
      (octet, index) =>
        !Number.isInteger(octet) ||
        octet < 0 ||
        octet > 255 ||
        String(octet) !== parts[index]
    )
  ) {
    return false;
  }

  const [first, second, third] = octets;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && third === 0) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    first >= 224
  );
};

const embeddedIpv4 = (ipv6: string): string | null => {
  const match = ipv6.match(/^(?:::ffff:|::|64:ff9b::)(.+)$/);
  if (!match) return null;
  const tail = match[1];
  if (tail.includes(".")) return tail;
  const groups = tail.split(":");
  if (groups.length !== 2 || !groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) {
    return null;
  }
  const high = parseInt(groups[0], 16);
  const low = parseInt(groups[1], 16);
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
};

const isPrivateIpv6 = (ipv6: string): boolean => {
  if (ipv6 === "::" || ipv6 === "::1") return true;
  const embedded = embeddedIpv4(ipv6);
  if (embedded !== null) return isPrivateIpv4(embedded);
  return (
    ipv6.startsWith("fc") ||
    ipv6.startsWith("fd") ||
    /^fe[89ab]/.test(ipv6) ||
    ipv6.startsWith("ff")
  );
};

export const isPrivateHostname = (hostname: string): boolean => {
  const normalized = hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized === "internal" ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".home.arpa")
  ) {
    return true;
  }
  if (isPrivateIpv4(normalized)) {
    return true;
  }
  if (normalized.includes(":") && isPrivateIpv6(normalized)) {
    return true;
  }
  return false;
};

export const normalizeBrowserUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > SHARED_BROWSER_MAX_ADDRESS_LENGTH) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  if (!ALLOW_PRIVATE_URLS && isPrivateHostname(url.hostname)) {
    return null;
  }

  return url.toString();
};
