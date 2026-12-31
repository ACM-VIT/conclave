import type { MetadataRoute } from "next";
import { APPLE_TOUCH_ICON_URL, FAVICON_URL } from "@/lib/site-icons";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "c0nclav3",
    short_name: "c0nclav3",
    description: "A video conferencing platform for meetings, webinars, and collaboration.",
    start_url: "/",
    display: "standalone",
    background_color: "#131316",
    theme_color: "#131316",
    icons: [
      {
        src: FAVICON_URL,
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: APPLE_TOUCH_ICON_URL,
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
