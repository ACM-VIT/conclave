import { existsSync } from "node:fs";

export const chromePath = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
].find((path): path is string => Boolean(path && existsSync(path)));

export const skipWithoutChrome = chromePath ? false : "no Chrome or Chromium on this machine";
