import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import path from "path";
import { fileURLToPath } from "url";
import { sourceMapUploadRequested } from "./scripts/posthog-sourcemaps-policy.mjs";
import {
  buildSecurityHeaders,
  buildViewerPageHostRules,
  SANDBOXED_ROUTE_HEADERS,
  SANDBOXED_ROUTE_SOURCES,
} from "./src/lib/security-headers";
import { FAVICON_URL } from "./src/lib/site-icons";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(currentDir, "../..");
const readGitSha = (): string | null => {
  try {
    return execSync("git rev-parse HEAD", {
      cwd: workspaceRoot,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return null;
  }
};
const conclaveClientVersion =
  process.env.NEXT_PUBLIC_CONCLAVE_CLIENT_VERSION ||
  process.env.CF_PAGES_COMMIT_SHA ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  readGitSha() ||
  "local";
// Browser source maps are built only by `cf:build`, which uploads them to
// PostHog error tracking and then deletes them in
// scripts/upload-posthog-sourcemaps.mjs, so they are never served.
const uploadPostHogSourceMaps =
  process.env.POSTHOG_SOURCEMAPS === "upload" && sourceMapUploadRequested(process.env);
const yjsTurbopackAlias = "./node_modules/yjs/dist/yjs.mjs";
const yProtocolsTurbopackAlias = "./node_modules/y-protocols";
const yjsWebpackAlias = path.resolve(
  workspaceRoot,
  "node_modules/yjs/dist/yjs.mjs",
);
const yProtocolsWebpackAlias = path.resolve(
  workspaceRoot,
  "node_modules/y-protocols",
);
const longLivedPublicAssetCacheControl =
  "public, max-age=31536000, immutable";
const longLivedPublicCacheHeaders = [
  {
    key: "Cache-Control",
    value: longLivedPublicAssetCacheControl,
  },
];
const longLivedSameOriginAssetHeaders = [
  ...longLivedPublicCacheHeaders,
  {
    key: "Cross-Origin-Resource-Policy",
    value: "same-origin",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
];
const noStoreResponseHeaders = [
  {
    key: "Cache-Control",
    value: "private, no-store, max-age=0, must-revalidate",
  },
];

const nextConfig: NextConfig = {
  agentRules: false,
  // posthog-js posts to /ingest/e/ (app/ingest), and a redirect to drop the
  // slash would cost each batch a round trip and can lose a page-close beacon.
  skipTrailingSlashRedirect: true,
  reactStrictMode: true,
  reactCompiler: true,
  productionBrowserSourceMaps: uploadPostHogSourceMaps,
  deploymentId:
    conclaveClientVersion === "local" ? undefined : conclaveClientVersion,
  env: {
    NEXT_PUBLIC_CONCLAVE_CLIENT_VERSION: conclaveClientVersion,
  },
  images: {
    unoptimized: true,
  },
  transpilePackages: [
    "@conclave/ai",
    "@conclave/apps-sdk",
    "@conclave/meeting-core",
    "@conclave/ui-tokens",
  ],
  turbopack: {
    root: workspaceRoot,
    resolveAlias: {
      yjs: yjsTurbopackAlias,
      "yjs/dist/yjs.mjs": yjsTurbopackAlias,
      "yjs/dist/yjs.cjs": yjsTurbopackAlias,
      "y-protocols": yProtocolsTurbopackAlias,
    },
  },
  async redirects() {
    return [
      {
        source: "/favicon.ico",
        destination: FAVICON_URL,
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path((?!_next/static(?:/|$)).*)",
        headers: noStoreResponseHeaders,
      },
      {
        source: "/:path*",
        headers: buildSecurityHeaders({
          env: process.env,
          isDevelopment: process.env.NODE_ENV === "development",
        }),
      },
      ...buildViewerPageHostRules({
        env: process.env,
        isDevelopment: process.env.NODE_ENV === "development",
      }).map((rule) => ({ source: "/:path*", ...rule })),
      ...SANDBOXED_ROUTE_SOURCES.map((source) => ({
        source,
        headers: SANDBOXED_ROUTE_HEADERS,
      })),
      {
        source: "/transcript-pcm-processor.js",
        headers: [
          {
            key: "Cache-Control",
            value: longLivedPublicAssetCacheControl,
          },
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cross-Origin-Resource-Policy",
            value: "same-origin",
          },
        ],
      },
      {
        source: "/mediapipe/:path*",
        headers: longLivedSameOriginAssetHeaders,
      },
      {
        source: "/effects/:path*",
        headers: longLivedSameOriginAssetHeaders,
      },
      {
        source: "/assets/:path*",
        headers: longLivedSameOriginAssetHeaders,
      },
      {
        source: "/reactions/:path*",
        headers: longLivedSameOriginAssetHeaders,
      },
      {
        source: "/_/rtcvidproc/release/:path*",
        headers: longLivedSameOriginAssetHeaders,
      },
      {
        source:
          "/:asset(apple-touch-icon|favicon|klipy|logo|og|pow-by-klipy|roblox-logo).:extension(svg|png)",
        headers: longLivedPublicCacheHeaders,
      },
      {
        source: "/conclave-animation.lottie",
        headers: longLivedPublicCacheHeaders,
      },
      {
        source: "/conclave-lock.mp3",
        headers: longLivedPublicCacheHeaders,
      },
    ];
  },
  async rewrites() {
    return {
      fallback: [
        {
          source: "/_/rtcvidproc/release/assets/:path*",
          destination: "https://www.gstatic.com/video_effects/assets/:path*",
        },
        {
          source: "/_/rtcvidproc/release/:release/:path*",
          destination:
            "https://www.gstatic.com/video_effects/effects/:release/brotli/:path*",
        },
      ],
    };
  },
  webpack: (config) => {
    config.resolve = config.resolve ?? {};
    config.resolve.alias = {
      ...(config.resolve.alias ?? {}),
      yjs: yjsWebpackAlias,
      "yjs/dist/yjs.mjs": yjsWebpackAlias,
      "yjs/dist/yjs.cjs": yjsWebpackAlias,
      "y-protocols": yProtocolsWebpackAlias,
    };
    return config;
  },
};

export default nextConfig;
