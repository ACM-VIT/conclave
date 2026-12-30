import { ContainerManager } from "./ContainerManager.js";
import { defaultConfig, type BrowserManager, type BrowserServiceConfig } from "./types.js";

export const createBrowserManager = (
    config: BrowserServiceConfig = defaultConfig,
): BrowserManager => {
    if (process.env.BROWSER_PROVIDER?.trim().toLowerCase() === "kitesurf") {
        throw new Error("Kitesurf runs inside the SFU. Remove BROWSER_PROVIDER from this service.");
    }
    return new ContainerManager(config);
};
