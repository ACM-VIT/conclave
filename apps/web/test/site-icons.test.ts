import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import {
  APPLE_TOUCH_ICON_URL,
  APP_ICON_URL,
  FAVICON_URL,
} from "../src/lib/site-icons";

describe("site icons", () => {
  it.each([FAVICON_URL, APPLE_TOUCH_ICON_URL, APP_ICON_URL])(
    "gives %s a new address whenever the picture changes",
    (url) => {
      const [name, version] = url.split("?v=");
      const picture = readFileSync(
        new URL(`../public${name}`, import.meta.url),
      );
      const digest = createHash("sha256").update(picture).digest("hex");
      expect(version).toBe(digest.slice(0, 8));
    },
  );

  it("sends old favicon links to the current picture without browsers remembering where", async () => {
    const redirects = await nextConfig.redirects?.();
    expect(redirects).toContainEqual({
      source: "/favicon.ico",
      destination: FAVICON_URL,
      permanent: false,
    });
  });
});
