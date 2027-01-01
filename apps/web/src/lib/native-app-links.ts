import type { Metadata } from "next";
import { getPublicSiteUrl } from "./site-url";

const APP_STORE_ID = "6758411334";
const ANDROID_PACKAGE = "com.acmvit.conclave";
export const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

export const meetingAppBanner = (meetingPath: string | null): Metadata =>
  meetingPath
    ? { itunes: { appId: APP_STORE_ID, appArgument: `${getPublicSiteUrl()}${meetingPath}` } }
    : {};

export const androidMeetingHref = (meetingPath: string): string =>
  `intent:/${meetingPath}#Intent;scheme=conclave;package=${ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(PLAY_STORE_URL)};end`;
