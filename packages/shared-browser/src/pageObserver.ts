import type { BrowserAgentObservation } from "./types.js";

type Control = HTMLElement & {
    href?: string;
    type?: string;
    form?: HTMLFormElement | null;
};

type AgentState = { ids: WeakMap<Element, string>; nextId: number };

const observePage = (searchFormSelector: string): BrowserAgentObservation => {
    const MAX_TEXT_LENGTH = 12000;
    const MAX_ELEMENTS = 120;
    const interactiveSelector = [
        "a[href]",
        "button",
        "input",
        "textarea",
        "select",
        "[role='button']",
        "[role='link']",
        "[contenteditable='true']",
    ].join(",");
    const isVisible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 &&
            style.visibility !== "hidden" && style.display !== "none";
    };
    const clean = (value: string | null | undefined, max = 180) =>
        value?.replace(/\s+/g, " ").trim().slice(0, max) || undefined;
    const stateKey = Symbol.for("@conclave/shared-browser/agent-elements");
    const pageState = globalThis as unknown as Record<symbol, AgentState | undefined>;
    let agentState = pageState[stateKey];
    if (!agentState || !(agentState.ids instanceof WeakMap)) {
        agentState = { ids: new WeakMap(), nextId: 1 };
        pageState[stateKey] = agentState;
    }
    const { ids } = agentState;

    const elements = Array.from(document.querySelectorAll<Control>(interactiveSelector))
        .filter(isVisible)
        .slice(0, MAX_ELEMENTS)
        .map((element) => {
            let id = ids.get(element);
            if (!id) {
                id = `e${agentState.nextId++}`;
                ids.set(element, id);
            }
            element.setAttribute("data-conclave-agent-id", id);
            const form = element.form || element.closest("form");
            return {
                id,
                tag: element.tagName.toLowerCase(),
                role: clean(element.getAttribute("role"), 60),
                text: clean(element.innerText || element.textContent),
                label: clean(
                    element.getAttribute("aria-label") ||
                    element.getAttribute("placeholder") ||
                    element.getAttribute("title"),
                ),
                href: clean(element.href, 500),
                inputType: clean(element.type, 40),
                formMethod: clean(form?.method, 16),
                isSearchForm: Boolean(form?.closest(searchFormSelector)),
            };
        });

    return {
        url: window.location.href,
        title: document.title,
        text: clean(document.body?.innerText, MAX_TEXT_LENGTH) ?? "",
        elements,
    };
};

export const observePageExpression = (searchFormSelector: string): string => `(() => {
    const __name = (value) => value;
    return (${observePage.toString()})(${JSON.stringify(searchFormSelector)});
})()`;
