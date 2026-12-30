import { z } from "zod";
import pageObserver from "../pageObserver.generated.json" with { type: "json" };
import type { BrowserAgentAction, BrowserAgentObservation } from "../types.js";
import type { KitesurfPage } from "./kitesurfPage.js";

const OPEN_TIMEOUT_MS = 20_000;
const SETTLE_MS = 650;

const observation = z.object({
    url: z.string(),
    title: z.string(),
    text: z.string(),
    elements: z.array(
        z.object({
            id: z.string(),
            tag: z.string(),
            role: z.string().optional(),
            text: z.string().optional(),
            label: z.string().optional(),
            href: z.string().optional(),
            inputType: z.string().optional(),
            formMethod: z.string().optional(),
            isSearchForm: z.boolean().optional(),
        }),
    ),
});

export const browserAgentAction: z.ZodType<BrowserAgentAction> = z.discriminatedUnion("type", [
    z.object({ type: z.literal("click"), elementId: z.string() }),
    z.object({
        type: z.literal("type"),
        elementId: z.string(),
        text: z.string(),
        submit: z.boolean().optional(),
    }),
    z.object({ type: z.literal("scroll"), direction: z.enum(["up", "down"]) }),
    z.object({ type: z.literal("navigate"), url: z.string() }),
    z.object({ type: z.literal("wait"), durationMs: z.number().optional() }),
]);

const isPrivateIpv4 = (ipv4: number[]): boolean =>
    ipv4[0] === 0 ||
    ipv4[0] === 10 ||
    ipv4[0] === 127 ||
    (ipv4[0] === 169 && ipv4[1] === 254) ||
    (ipv4[0] === 172 && ipv4[1] >= 16 && ipv4[1] <= 31) ||
    (ipv4[0] === 192 && ipv4[1] === 168);

const mappedIpv4Address = (hostname: string): number[] | null => {
    const dottedMatch = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(hostname);
    if (dottedMatch) {
        const ipv4 = dottedMatch[1].split(".").map(Number);
        return ipv4.every((part) => part >= 0 && part <= 255) ? ipv4 : null;
    }

    const hexadecimalMatch = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(hostname);
    if (!hexadecimalMatch) return null;
    const high = Number.parseInt(hexadecimalMatch[1], 16);
    const low = Number.parseInt(hexadecimalMatch[2], 16);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff];
};

const isPrivateHostname = (rawHostname: string): boolean => {
    const hostname = rawHostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
        hostname === "localhost" ||
        hostname.endsWith(".localhost") ||
        hostname.endsWith(".local")
    ) {
        return true;
    }

    const ipv4 = hostname.split(".").map(Number);
    if (
        ipv4.length === 4 &&
        ipv4.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    ) {
        return isPrivateIpv4(ipv4);
    }

    const mappedIpv4 = mappedIpv4Address(hostname);
    if (mappedIpv4) return isPrivateIpv4(mappedIpv4);

    return (
        hostname === "::" ||
        hostname === "::1" ||
        hostname.startsWith("fc") ||
        hostname.startsWith("fd") ||
        hostname.startsWith("fe8") ||
        hostname.startsWith("fe9") ||
        hostname.startsWith("fea") ||
        hostname.startsWith("feb")
    );
};

export const validateAgentNavigationUrl = (value: string): URL => {
    if (value.length > 2048) throw new Error("The browser agent URL is too long");
    const target = new URL(value);
    if (target.protocol !== "http:" && target.protocol !== "https:") {
        throw new Error("The browser agent can only open HTTP or HTTPS URLs");
    }
    if (target.username || target.password) {
        throw new Error("The browser agent cannot put credentials in a URL");
    }
    if (isPrivateHostname(target.hostname)) {
        throw new Error("The browser agent cannot open private network addresses");
    }
    return target;
};

const SEARCH_FORM_LANDMARK_SELECTOR = "search, [role='search']";

const AGENT_OBSERVATION_SCRIPT = `${pageObserver}(${JSON.stringify(SEARCH_FORM_LANDMARK_SELECTOR)})`;

const agentNavigationLinkScript = (selector: string): string => `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element || element.tagName?.toLowerCase() !== "a") return null;
    const href = element.href;
    if (!href || element.hasAttribute("download")) return null;
    return { href };
})()`;

const navigationLink = z.object({ href: z.string() });

export const validateAgentNavigationLink = (value: unknown): URL => {
    const link = navigationLink.safeParse(value);
    if (!link.success) throw new Error("The browser agent can only follow navigation links");
    return validateAgentNavigationUrl(link.data.href);
};

const searchSubmission = z.object({
    pageUrl: z.string(),
    action: z.string(),
    method: z.literal("get"),
    fieldName: z.string().min(1),
    inputType: z.string(),
    role: z.string(),
    isSearchForm: z.literal(true),
});

const agentSearchSubmissionScript = (selector: string): string => `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const form = element.form || element.closest("form");
    if (!form) return null;
    return {
        pageUrl: window.location.href,
        action: form.getAttribute("action") || "",
        method: (form.getAttribute("method") || "get").toLowerCase(),
        fieldName: element.getAttribute("name") || "",
        inputType: (element.getAttribute("type") || "").toLowerCase(),
        role: (element.getAttribute("role") || "").toLowerCase(),
        isSearchForm: Boolean(
            form.closest(${JSON.stringify(SEARCH_FORM_LANDMARK_SELECTOR)})
        )
    };
})()`;

export const buildAgentSearchUrl = (value: unknown, query: string): URL => {
    const parsed = searchSubmission.safeParse(value);
    if (!parsed.success || (parsed.data.inputType !== "search" && parsed.data.role !== "searchbox")) {
        throw new Error("The browser agent can only submit a semantic GET search form");
    }
    if (query.length > 2000) throw new Error("The browser agent search query is too long");

    const { action, fieldName } = parsed.data;
    const pageUrl = validateAgentNavigationUrl(parsed.data.pageUrl);
    const target = validateAgentNavigationUrl(
        new URL(action || pageUrl.toString(), pageUrl).toString(),
    );
    if (target.origin !== pageUrl.origin) {
        throw new Error("The browser agent cannot submit a search to another site");
    }
    target.searchParams.set(fieldName, query);
    return validateAgentNavigationUrl(target.toString());
};

const wait = (durationMs: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, durationMs));

const selectorFor = (elementId: string): string =>
    `[data-conclave-agent-id="${elementId.replace(/[^a-zA-Z0-9_-]/g, "")}"]`;

const requireElement = async (page: KitesurfPage, selector: string): Promise<void> => {
    if ((await page.evaluate(`document.querySelector(${JSON.stringify(selector)}) !== null`)) !== true) {
        throw new Error("The selected page element is no longer available");
    }
};

export const observeForAgent = async (page: KitesurfPage): Promise<BrowserAgentObservation> =>
    observation.parse(await page.evaluate(AGENT_OBSERVATION_SCRIPT));

export const performAgentAction = async (page: KitesurfPage, action: BrowserAgentAction): Promise<void> => {
    switch (action.type) {
        case "navigate":
            await page.openDocument(validateAgentNavigationUrl(action.url).toString(), OPEN_TIMEOUT_MS);
            return;
        case "wait":
            await wait(Math.max(100, Math.min(action.durationMs ?? 800, 5000)));
            return;
        case "click": {
            const selector = selectorFor(action.elementId);
            await requireElement(page, selector);
            const target = validateAgentNavigationLink(await page.evaluate(agentNavigationLinkScript(selector)));
            await page.openDocument(target.toString(), OPEN_TIMEOUT_MS);
            break;
        }
        case "type": {
            const selector = selectorFor(action.elementId);
            await requireElement(page, selector);
            if (!action.submit) {
                throw new Error("The browser agent cannot safely stage text without submitting");
            }
            const submission = await page.evaluate(agentSearchSubmissionScript(selector));
            await page.openDocument(buildAgentSearchUrl(submission, action.text).toString(), OPEN_TIMEOUT_MS);
            break;
        }
        case "scroll": {
            const sign = action.direction === "down" ? 1 : -1;
            await page.evaluate(
                `window.scrollBy({ top: ${sign} * window.innerHeight * 0.75, behavior: "smooth" })`,
            );
        }
    }
    await wait(SETTLE_MS);
};
