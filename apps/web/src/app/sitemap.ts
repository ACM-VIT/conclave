import type { MetadataRoute } from "next";
import { getPublicSiteUrl } from "@/lib/site-url";

const siteUrl = getPublicSiteUrl();

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: siteUrl,
      changeFrequency: "weekly",
      priority: 1,
    },
    ...["terms", "privacy", "support", "delete-account"].map((page) => ({
      url: `${siteUrl}/${page}`,
      changeFrequency: "monthly" as const,
      priority: 0.4,
    })),
  ];
}
