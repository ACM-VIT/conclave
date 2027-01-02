import type { Worker } from "mediasoup/types";
import { config as defaultConfig } from "../config/config.js";
import { Room } from "../config/classes/Room.js";
import type { NextMeetingLobby } from "./nextMeetingLobby.js";
import { unscheduledCodeOf, type WebinarLinkTarget, type WebinarRoomConfig } from "./webinar.js";
import { createWebinarCodeGuesses, type WebinarCodeGuesses } from "./webinarCodeGuesses.js";
import { PutOutViewers, RoomEndings, WebinarLinks } from "./roomEndings.js";
import { createMemoryBackend } from "./controlPlane/backends/memory.js";
import { controlPlaneStore, type ControlPlaneStore } from "./controlPlane/store.js";
import type { LeasedRoom } from "./roomLease.js";
import { createRoomRegistry, type RoomRegistry } from "./roomRegistry.js";
import { createPersistenceFence, fenceControlPlane, type PersistenceFence } from "./persistenceFence.js";
import {
  createMemoryRoomRecoveryStore,
  createRoomRecoveryLedger,
  type RoomRecoveryLedger,
  type RoomRecoveryStore,
} from "./roomRecoveryLedger.js";
import {
  createTranscriptRelayRegistry,
  type TranscriptRelayRegistry,
} from "./transcript/relayRegistry.js";
import {
  createAppDocumentPool,
  MAX_APP_DOCUMENT_BYTES,
  type AppDocumentPool,
} from "./apps/documents/pool.js";
import { createStagingBudget, type StagingBudget } from "./apps/documents/staging.js";
import { RateBuckets } from "./apps/authority/rate.js";
import {
  createAppsAuthorityRuntime,
  type AppsAuthorityRuntime,
} from "./apps/authority/index.js";
import { planWorkers, type WorkerPlan } from "../utilities/workerPlan.js";

const REPORT_BUCKETS_BEFORE_CLEANING = 1000;

export type DeferredRoomWrites = {
  room: LeasedRoom;
  writes: Array<{ label: string; commit: () => Promise<boolean>; settle: (landed: boolean) => void }>;
  releaseAfter: boolean;
};

export type SfuState = {
  workers: Worker[];
  rooms: Map<string, Room>;
  roomCreations: Map<string, Promise<Room>>;
  // By channel: who was still knocking when the meeting there ended. The
  // next meeting at the code shows them to its hosts.
  nextMeetingLobbies: Map<string, NextMeetingLobby>;
  workerRoomReservations: Map<number, number>;
  roomEndings: RoomEndings;
  putOutViewers: PutOutViewers;
  webinarConfigs: Map<string, WebinarRoomConfig>;
  webinarPublicationEpoch: number;
  webinarLinks: Map<string, WebinarLinkTarget>;
  webinarCodeGuesses: WebinarCodeGuesses;
  controlPlane: ControlPlaneStore;
  persistenceFence: PersistenceFence;
  googleAccessTokens: Map<string, { token: string; expiresAt: number }>;
  scheduledWebinarTimer: NodeJS.Timeout | null;
  reminderScanRunning: boolean;
  calendarTasks: { draining: boolean; failed: number };
  roomRegistry: RoomRegistry;
  deferredRoomWrites: Map<string, DeferredRoomWrites>;
  roomCommitsInFlight: Map<string, Set<Promise<boolean>>>;
  roomRecovery: RoomRecoveryLedger;
  transcriptRelays: TranscriptRelayRegistry;
  workerPlan: WorkerPlan;
  appDocuments: AppDocumentPool;
  appChangeStaging: StagingBudget;
  /** Null when this SFU does not run authority apps. */
  appsAuthority: AppsAuthorityRuntime | null;
  reportLimits: RateBuckets;
  isDraining: boolean;
};

export const createSfuState = (options?: {
  isDraining?: boolean;
  roomRegistry?: RoomRegistry;
  appDocuments?: AppDocumentPool;
  appChangeStaging?: StagingBudget;
  roomRecoveryStore?: RoomRecoveryStore;
  appsAuthority?: AppsAuthorityRuntime | null;
  controlPlane?: ControlPlaneStore;
  config?: typeof defaultConfig;
}): SfuState => {
  const config = options?.config ?? defaultConfig;
  const workerPlan = planWorkers(config.workerSettings);
  const persistenceFence = createPersistenceFence();
  const webinarConfigs: SfuState["webinarConfigs"] = new Map();
  const roomEndings = new RoomEndings();
  return {
    workers: [],
    rooms: new Map(),
    roomCreations: new Map(),
    nextMeetingLobbies: new Map(),
    workerRoomReservations: new Map(),
    roomEndings,
    putOutViewers: new PutOutViewers(),
    webinarConfigs,
    webinarPublicationEpoch: 0,
    webinarLinks: new WebinarLinks(roomEndings),
    webinarCodeGuesses: createWebinarCodeGuesses(),
    controlPlane: fenceControlPlane(options?.controlPlane ?? controlPlaneStore(createMemoryBackend()), persistenceFence),
    persistenceFence,
    googleAccessTokens: new Map(),
    scheduledWebinarTimer: null,
    reminderScanRunning: false,
    calendarTasks: { draining: false, failed: 0 },
    roomRegistry: options?.roomRegistry ?? createRoomRegistry(config),
    deferredRoomWrites: new Map(),
    roomCommitsInFlight: new Map(),
    roomRecovery: createRoomRecoveryLedger(
      options?.roomRecoveryStore ?? createMemoryRoomRecoveryStore(),
      (channelId) => unscheduledCodeOf(webinarConfigs.get(channelId)),
    ),
    transcriptRelays: createTranscriptRelayRegistry(config.transcriptRelay),
    workerPlan,
    appDocuments:
      options?.appDocuments ??
      createAppDocumentPool({
        workers: workerPlan.appDocumentWorkers,
        heap: workerPlan.appDocumentHeap,
        deadlineMs: config.appDocuments.deadlineMs,
        maxDocumentBytes: MAX_APP_DOCUMENT_BYTES,
      }),
    appChangeStaging: options?.appChangeStaging ?? createStagingBudget(),
    appsAuthority:
      options?.appsAuthority !== undefined
        ? options.appsAuthority
        : config.appsAuthority.enabled
          ? createAppsAuthorityRuntime()
          : null,
    reportLimits: new RateBuckets(REPORT_BUCKETS_BEFORE_CLEANING),
    isDraining: options?.isDraining ?? config.draining,
  };
};
