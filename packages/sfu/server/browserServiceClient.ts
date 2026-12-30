import { BrowserRunApi } from "@conclave/shared-browser/kitesurf";
import type { EngineSettings } from "./sharedBrowser/engineProtocol.js";
import { KitesurfBrowsers } from "./sharedBrowser/kitesurfBrowsers.js";

const externalServiceUrl = (): string =>
  (process.env.BROWSER_SERVICE_URL || "http://localhost:3040").replace(/\/+$/, "");

const externalServiceToken = (): string => process.env.BROWSER_SERVICE_TOKEN || "";

const MAX_BACKEND_REQUEST_TIMEOUT_MS = 20000;
const BROWSER_CAPABILITIES_CACHE_TTL_MS = 60000;

const requestTimeoutMs = (): number => {
  const parsed = Number(process.env.BROWSER_SERVICE_TIMEOUT_MS || "15000");
  const configured = Number.isFinite(parsed) && parsed > 0 ? parsed : 15000;
  return Math.min(configured, MAX_BACKEND_REQUEST_TIMEOUT_MS);
};

export interface BrowserServiceCapabilities {
  provider: "chromium" | "kitesurf";
  audio: boolean;
  video: boolean;
  agentic: boolean;
}

type BrowserBackendMode = "kitesurf" | "service";

export class BrowserServiceHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "BrowserServiceHttpError";
  }
}

export const isMissingBrowserSessionError = (error: unknown): boolean =>
  error instanceof BrowserServiceHttpError && error.status === 404;

const cloudflareCredentials = (): { accountId: string; apiToken: string } | null => {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || "";
  const apiToken =
    process.env.CLOUDFLARE_BROWSER_RUN_TOKEN?.trim() ||
    process.env.CLOUDFLARE_API_TOKEN?.trim() ||
    "";
  return accountId && apiToken ? { accountId, apiToken } : null;
};

const resolveBackendMode = (): BrowserBackendMode => {
  const configured = process.env.SFU_BROWSER_BACKEND?.trim().toLowerCase();
  if (configured === "service" || configured === "chromium") return "service";
  if (configured === "kitesurf") return "kitesurf";
  return cloudflareCredentials() ? "kitesurf" : "service";
};

const KITESURF_CAPABILITIES: BrowserServiceCapabilities = {
  provider: "kitesurf",
  audio: false,
  video: false,
  agentic: true,
};

let kitesurfBrowsers: KitesurfBrowsers | null = null;
let cachedCapabilities:
  | { capabilities: BrowserServiceCapabilities; expiresAt: number }
  | undefined;
let pendingCapabilities: Promise<BrowserServiceCapabilities> | undefined;

export const parseBrowserInteger = (
  value: string | undefined,
  fallback: number,
  maximum = Number.POSITIVE_INFINITY,
  minimum = 1,
): number => {
  const parsed = Number(value);
  const configured =
    Number.isInteger(parsed) && parsed >= minimum ? parsed : fallback;
  return Math.min(configured, maximum);
};

const kitesurfSettings = (): EngineSettings => {
  const credentials = cloudflareCredentials();
  if (!credentials) {
    throw new Error(
      "Kitesurf is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_BROWSER_RUN_TOKEN.",
    );
  }
  return {
    ...credentials,
    baseUrl: process.env.CLOUDFLARE_BROWSER_RUN_BASE_URL?.trim() || undefined,
    timeoutMs: parseBrowserInteger(
      process.env.CLOUDFLARE_BROWSER_RUN_TIMEOUT_MS,
      15000,
      MAX_BACKEND_REQUEST_TIMEOUT_MS,
    ),
    idleTimeoutMs: parseBrowserInteger(
      process.env.KITESURF_IDLE_TIMEOUT_MS || process.env.CONTAINER_IDLE_TIMEOUT,
      1800000,
    ),
  };
};

export const usesKitesurf = (): boolean => resolveBackendMode() === "kitesurf";

export const getKitesurfBrowsers = (): KitesurfBrowsers =>
  (kitesurfBrowsers ??= new KitesurfBrowsers(kitesurfSettings));

export const callBrowserService = async <T>(
  path: string,
  options: { method?: "GET" | "POST"; payload?: Record<string, unknown> } = {},
): Promise<T> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs());
  const headers: Record<string, string> = {};
  if (options.payload) headers["Content-Type"] = "application/json";
  const token = externalServiceToken();
  if (token) headers["x-browser-service-token"] = token;

  try {
    const response = await fetch(`${externalServiceUrl()}${path}`, {
      method: options.method ?? (options.payload ? "POST" : "GET"),
      headers,
      body: options.payload ? JSON.stringify(options.payload) : undefined,
      signal: controller.signal,
    });
    const result = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) {
      throw new BrowserServiceHttpError(
        result.error || `Browser service request failed with HTTP ${response.status}`,
        response.status,
      );
    }
    return result;
  } finally {
    clearTimeout(timeout);
  }
};

export const getBrowserServiceCapabilities = async (
  options: { verifyBackend?: boolean } = {},
): Promise<BrowserServiceCapabilities> => {
  if (usesKitesurf()) {
    const settings = kitesurfSettings();
    if (options.verifyBackend !== false) await new BrowserRunApi(settings).checkHealth();
    return KITESURF_CAPABILITIES;
  }
  try {
    const response = await callBrowserService<{
      capabilities?: BrowserServiceCapabilities;
    }>("/capabilities");
    if (response.capabilities) return response.capabilities;
    throw new Error("Browser service returned an invalid capabilities response");
  } catch (error) {
    if (!(error instanceof BrowserServiceHttpError) || error.status !== 404) throw error;
  }
  return { provider: "chromium", audio: true, video: true, agentic: false };
};

export const getCachedBrowserServiceCapabilities = async (): Promise<BrowserServiceCapabilities> => {
  const now = Date.now();
  if (cachedCapabilities && cachedCapabilities.expiresAt > now) {
    return cachedCapabilities.capabilities;
  }
  if (pendingCapabilities) return pendingCapabilities;

  pendingCapabilities = getBrowserServiceCapabilities()
    .then((capabilities) => {
      cachedCapabilities = {
        capabilities,
        expiresAt: Date.now() + BROWSER_CAPABILITIES_CACHE_TTL_MS,
      };
      return capabilities;
    })
    .finally(() => {
      pendingCapabilities = undefined;
    });
  return pendingCapabilities;
};

export const describeBrowserServiceError = (error: unknown): string => {
  if (usesKitesurf()) {
    const message = error instanceof Error ? error.message : "";
    return message.includes("not configured")
      ? "The shared browser is not set up on this server."
      : "The shared browser did not start. Try again.";
  }
  return "The Chromium browser service is offline.";
};

export const shutdownBrowserBackend = async (): Promise<void> => {
  const browsers = kitesurfBrowsers;
  kitesurfBrowsers = null;
  cachedCapabilities = undefined;
  pendingCapabilities = undefined;
  await browsers?.shutdown();
};
