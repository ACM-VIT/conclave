# Architecture decision records

An ADR records one decision the code cannot express: why the code is shaped this way, what we rejected, or an outside constraint (a protocol, browser, vendor or platform rule) the code has to obey. A careful new maintainer who has not read it would get the code wrong.

New code takes no comments. `conclave/no-comments` and the comment ratchet (`scripts/quality/comments/`) block new ones, so these records are where the reasons live. Older files still hold thousands of grandfathered comments, counted per file in `oxlint-suppressions.json`, `apps/web/oxlint-suppressions.json` and `scripts/quality/comments/baseline.json`; a file's count may fall but never rise.

## When to write one

Write an ADR when:

- you would otherwise need a comment to stop someone undoing a choice;
- a constraint comes from outside our code, such as a mediasoup, WebRTC, Safari, Android or App Store rule;
- you rejected an alternative that looks obviously better;
- a comment audit classifies a comment as a decision record.

Do not write one for:

- what the code already says through names, types or tests;
- a temporary hack. File an issue with the `comment-excuse` label instead, and fix the hack.

## Numbering and files

- Files are `NNNN-kebab-case-title.md`, numbered from `0001` in the order they are written. `0000-template.md` is the template.
- Numbers are never reused or changed. A replaced decision keeps its file, sets its status to `Superseded by NNNN`, and links to the new record.
- Status is one of `Proposed`, `Accepted`, `Superseded by NNNN` or `Deprecated`.
- One decision per file. Merge related comments into one record by topic, not one record per comment.

## Template

Copy [`0000-template.md`](0000-template.md). It is MADR-lite:

- **Context:** the forces and constraints, with links to specs, bugs or measurements.
- **Decision:** what we do, stated plainly.
- **Consequences:** what gets easier, what gets harder, and what would make us revisit it.
- **Alternatives considered:** each one with the reason we rejected it.
- **Code:** the files and symbols that carry the decision.

## Replacing comments

A comment stops working the moment the code next to it changes. A record works when someone can reach it from the code and reach the code from it.

From the code, without a comment:

- Name the decision in an identifier, such as `connectWebRtcTransportOnce` or `shouldExplicitlyRequestConsumerKeyFrame`, so the name states the rule.
- Put the decision in a test that names it, as the assertion messages starting `ADR 0022:` in `VideoRenderingTests.kt` do. The test enforces the decision and `git grep "ADR 0022"` finds it.
- Prefer a type that makes the wrong state unrepresentable over a sentence that warns against it.

From the record, list every file and symbol in its **Code** section and in the index below. Then each of these finds the record:

```sh
grep -rn "packages/sfu/server/rooms.ts" docs/adr
grep -rn "connectWebRtcTransportOnce" docs/adr
```

When you rename a symbol or move a file named in a record, update the record in the same change. `node scripts/check-agent-docs.mjs` fails when a record's Code section names a path or a camelCase or CamelCase symbol that no longer exists, when two records share a number, or when the index below misses a record.

## Index

Keep this table sorted by number. Code lists the paths and symbols, so a search by file or symbol lands here.

| ADR | Title | Status | Code |
| --- | --- | --- | --- |
| [0001](0001-workspace-lint-is-a-set-of-bug-catching-rules.md) | Workspace lint is a set of bug-catching rules | Accepted | `oxlint.config.mts`: `baseRules`, `typedRules`; `packages/sfu/utilities/untrusted.ts`: `asRecord`, `readString`, `readCoercedNumber` |
| [0002](0002-a-client-host-claim-never-grants-host.md) | A client host claim never grants host | Accepted | `packages/meeting-core/src/host-grant.ts`: `resolveHostGrant`, `HostGrantInput`; `packages/meeting-core/test/host-grant.test.ts` |
| [0003](0003-ai-credentials-stay-on-trusted-servers.md) | AI credentials stay on trusted servers | Accepted | `packages/ai/src/room-server.ts`: `roomAiEnvironment`, `fetchRoomAiEnvironment`, `describeRoomAiLookupFailure`; `packages/ai/src/catalog-server.ts`: model discovery fetches; `packages/ai/src/errors.ts`: `describeAiError`; `packages/sfu/server/roomAiSettings.ts`: `roomAiFeatureDefaults`; `packages/sfu/server/roomAiCredentials.ts`: `RoomAiCredentials` |
| [0004](0004-ai-model-discovery-and-provider-adaptation.md) | AI model discovery admits known families and adapts provider output | Accepted | `packages/ai/src/models.ts`: `responseModelProfile`; `packages/ai/src/catalog-server.ts`; `packages/ai/src/providers/anthropic.ts`: `anthropicSchema`, structured output with web search; `packages/ai/src/providers/openai.ts`: Responses input replay |
| [0005](0005-typescript-sources-drive-generated-native-code.md) | TypeScript sources drive generated native code | Accepted | `packages/meeting-core/scripts/gen-swift-events.mjs`; `packages/ui-tokens/scripts/gen-native-tokens.mjs`: `renderNativeTokens`; `scripts/gen-native-emoji-shortcodes.mjs`; `package.json`: `check:swift-events`, `check:native-tokens`, `check:native-emoji` |
| [0006](0006-one-flat-design-token-source.md) | One flat design token source, with platform semantics in native adapters | Accepted | `packages/ui-tokens/src/tokens.ts`: `color`, `space`, `font`, `motion`, `native`; `packages/ui-tokens/src/tokens.css`; `packages/ui-tokens/scripts/gen-native-tokens.mjs`: `renderNativeTokens`; `packages/ui-tokens/src/web/controls.tsx`: `SwitchVisual`, `SwitchRow`, `Switch` |
| [0007](0007-one-script-owns-native-icon-and-brand-assets.md) | One script owns the native icon and brand assets | Accepted | `packages/ui-tokens/scripts/gen-native-icons.py`: `DRAWABLES`, `APP_ICON`, `ADDITIVE_24PX`, `WHITE`, `GENERATED_MARK`; `packages/ui-tokens/scripts/gen-native-icons.test.py`; `scripts/quality/comments/policy.mjs`: `iconProvenanceIndexes`, `generatedIconOutput` |
| [0008](0008-portrait-video-framing-in-grid-tiles.md) | Portrait video framing in grid tiles | Accepted | `apps/web/src/app/lib/tile-video-framing.ts`: `PORTRAIT_VISIBLE_HEIGHT`, `PORTRAIT_ASPECTS`, `LANDSCAPE_ASPECTS`, `PORTRAIT_BACKDROP_STYLE` |
| [0009](0009-mediapipe-telemetry-is-patched-out.md) | MediaPipe telemetry is patched out of the vendored bundle | Accepted | `scripts/check-mediapipe-privacy.mjs`; `package.json`: `check:mediapipe-privacy` |
| [0010](0010-the-web-worker-build-inlines-nextjs-manifests.md) | The web Worker build inlines every Next.js manifest | Accepted | `scripts/cloudflare-manifests.test.mjs`; `package.json`: `test:cloudflare-manifests` |
| [0011](0011-video-quality-harness-measures-against-browser-behavior.md) | The video quality harness measures against real browser behavior and calibrated floors | Accepted | `scripts/quality/browser-fixture.mjs`: `handleVideoFrame`; `scripts/quality/media-latency.mjs`: `summarizeCaptureToDisplayLatency`; `scripts/quality/rtc-summary.mjs`; `scripts/quality/dynamic-network-transition.mjs`: `selectedCandidatePairIsUsable`; `scripts/quality/dynamic-network-runner.mjs`: `sleepUntil`; `scripts/quality/run-headless-video-quality.mjs`; `scripts/quality/profiles.mjs`; `scripts/quality/scoring.mjs`: `linearScore`, `qualityDensityTarget`, `latencyScorePenalty`; `scripts/quality/visual-metrics.mjs`: `createVisualMetricToolkit` |
| [0012](0012-sfu-deployment-compatibility-and-tenant-boundaries.md) | SFU deployment compatibility and tenant boundaries | Accepted | `packages/sfu/server/clientIds.ts`: `canMigrateClientNamespace`; `packages/sfu/server/cors.ts`: `resolveCorsOrigins`; `packages/sfu/server/inviteCodeVersion.ts`: `newInviteCodeVersion`; `packages/sfu/utilities/untrusted.ts`: `readCoercedNumber`, `readCoercedBoolean`; `packages/sfu/server/browserServiceClient.ts`: capabilities fallback |
| [0013](0013-operator-access-and-room-moderation.md) | Operator access and room moderation | Accepted | `packages/sfu/server/socket/handlers/adminHandlers.ts`: `canSeeOtherRooms`, `adminHandlersRegistered`, `ensureAdminRoom`; `packages/sfu/server/admin/moderation.ts`: `isSuperAdminClient`; `packages/sfu/server/admin/adminAudit.ts`: `recordAdminAudit` |
| [0014](0014-scheduled-webinar-link-codes-belong-to-their-room.md) | Scheduled webinar link codes belong to their room | Accepted | `packages/sfu/server/socket/handlers/webinarHandlers.ts`: the link code update, `setCustomWebinarLinkSlug`; `packages/sfu/server/controlPlane/webinarCommands.ts`: `webinarBySlug` |
| [0015](0015-webcam-codec-and-upload-capacity-policy.md) | Webcam codec and upload capacity policy | Accepted | `packages/sfu/server/webcamCodecPolicy.ts`: `selectRoomWebcamCodec`, `participantsSupportWebcamCodec`, `buildWebcamCodecPolicy`; `packages/sfu/config/classes/Client.ts`: `updateMediaCapabilities`; `packages/sfu/server/producerTransportNetworkProfile.ts`: `PRODUCER_TRANSPORT_EMERGENCY_MAX_INCOMING_BITRATE_BPS`, `getProducerTransportMaxIncomingBitrate`; `apps/web/src/app/lib/microphone-send-estimate.ts`: `stepMicrophoneSendEstimate` |
| [0016](0016-consumer-handoff-transport-connect-and-keyframes.md) | Consumer handoff, transport connect and keyframe recovery | Accepted | `packages/sfu/config/classes/Client.ts`: `reserveConsumerHandoff`, `abortConsumerHandoff`, `MAX_CONSUMER_HANDOFF_RECORDS`, `MAX_LIVE_CONSUMER_GENERATIONS`; `packages/sfu/server/socket/transportConnect.ts`: `connectWebRtcTransportOnce`; `packages/sfu/test/transport-connect.test.ts`; `packages/sfu/server/mediaPolicy.ts`: `WEBCAM_KEY_FRAME_REQUEST_DELAY_MS`, `SCREEN_KEY_FRAME_REQUEST_DELAY_MS`, `shouldExplicitlyRequestConsumerKeyFrame` |
| [0017](0017-chat-and-assistant-relay-wire-contracts.md) | Chat and assistant relay wire contracts | Accepted | `packages/sfu/server/socket/handlers/chatHandlers.ts`: `normalizeReplyTo`, `normalizeChatGifAttachment`, `normalizeConclaveTasks`, `normalizeConclaveAnswer`, `registerChatHandlers` |
| [0018](0018-server-authoritative-game-sessions.md) | Server-authoritative game sessions and projections | Accepted | `packages/sfu/server/games/types.ts`: `GameModule`, `GameContext`, `reconnectingPlayers`, `GameMoveError`, `spectatable`, `lateJoinPhases`, `selfId`, `showWhen`; `packages/sfu/server/games/engine.ts`: `GameSession`, `applyMove`, `GameMoveResult`, `updateRoomMembership`, `seatPendingIfBoundary`; `packages/sfu/server/games/roundLoop.ts`: `allActivePlayersActed`, `createRoundLoop`; `packages/sfu/server/games/rng.ts`: `createSeed`, `createRng`; `packages/sfu/server/games/modules/reaction.ts`; `packages/sfu/server/games/modules/imposter.ts`: `everyoneVoted`; `packages/sfu/server/games/modules/trivia.ts`: `everyoneAnswered`; `packages/sfu/server/games/modules/longShot.ts`: `everyoneLocked`; `packages/sfu/server/games/modules/zip.ts`: `allPlayersFinished`; `packages/sfu/server/games/modules/wordle.ts`: `playerView`; `packages/sfu/server/socket/handlers/gameHandlers.ts`: `broadcastGame`, `collectReconnectingIds`; `packages/sfu/test/game-runtime-contracts.test.ts`; `packages/sfu/test/game-move-handler.test.ts` |
| [0019](0019-game-analytics-are-server-observed-and-pseudonymous.md) | Game analytics are server-observed and pseudonymous | Accepted | `packages/sfu/server/socket/handlers/gameHandlers.ts`: `TEXT_TOPIC_OPTION_ID`, `stableDistinctId`, `maybeCaptureGameFinished`, `playAnalyticsBySession`; `packages/sfu/server/analytics/identity.ts`: `analyticsDistinctId`, `analyticsRoomKey`; `packages/sfu/server/analytics/posthog.ts`: `captureGameEvent` |
| [0020](0020-chess-bot-endgame-search.md) | Chess bot endgame search | Accepted | `packages/sfu/server/games/chessBot.ts`: `evaluate`, `pickBotMove`; `packages/sfu/scripts/bot-strength.ts` |
| [0021](0021-scheduling-email-uses-a-light-layout.md) | Scheduling email uses a light layout | Accepted | `packages/sfu/server/email/schedulingTemplates.tsx` |
| [0022](0022-android-surface-teardown-cuts-off-render-work.md) | Android surface teardown cuts render work off instead of waiting for it | Accepted | `apps/conclave-skip/Sources/Conclave/Skip/VideoTileRenderer.kt`: `WindowLease`, `LeasedWindowBackend`, `abandonSurface`; `apps/conclave-skip/Sources/Conclave/Skip/VideoHosts.kt`: `VideoDetachWait`; `apps/conclave-skip/Sources/Conclave/Skip/VideoRenderLoop.kt`; `apps/conclave-skip/Tests/ConclaveTests/Skip/VideoRenderingTests.kt` |
| [0023](0023-telemetry-outbox-settlement-before-handoff.md) | Apply telemetry settlement before handing a batch to another tab | Accepted | `apps/web/src/app/lib/telemetry-outbox.ts`: `createOutbox`, `createBatchStore`, `mergeFacts`; `apps/web/test/telemetry-outbox-model.test.ts` |
| [0024](0024-one-atomic-control-plane-store.md) | One atomic control-plane store for scheduling, meetings and webinars | Accepted | `packages/sfu/server/controlPlane/tx.ts`: `execute`, `query`; `packages/sfu/server/controlPlane/backends/redis.ts`: `createRedisBackend`; `packages/sfu/server/controlPlane/calendarTaskCommands.ts`; `packages/sfu/server/controlPlane/legacyImport.ts`: `runLegacyImport`; `packages/sfu/server/controlPlane/open.ts`: `openControlPlane` |
| [0025](0025-media-recovery-state-records-what-happened.md) | Media recovery state records what happened, not what was planned | Accepted | `apps/web/src/app/lib/media-path-recovery.ts`: `DirectionRecovery`, `pathCarriesWhatIsSent`, `failingStreamsAfter`, `advanceMediaPathRecovery`; `apps/web/src/app/lib/reconnect-request-policy.ts`: `planScopedRebuild`; `apps/web/src/app/hooks/useMeetSocket.ts`: `escalateMediaPathFailure` |
| [0026](0026-join-card-hands-live-media-to-the-in-call-device-reducer.md) | The join card hands live media to the in-call device reducer with one dispatch | Accepted | `apps/web/src/app/components/JoinScreen.tsx`: `commitPrejoinMedia`; `apps/web/src/app/meets-client.tsx`: `handlePrejoinMediaCommit`; `apps/web/src/app/lib/device-intent.ts`; `apps/web/src/app/lib/picked-device.ts`; `apps/web/src/app/lib/rejoin-intent.ts` |
| [0027](0027-one-lifecycle-model-for-a-meeting-room.md) | One lifecycle model for a meeting room | Accepted | `packages/sfu/config/classes/Room.ts`: `publishRoles`, `grantHost`, `mayGrantHost`; `packages/sfu/server/admin/controlPlane.ts`: `applyHostGrant`, `ensureHost`; `packages/sfu/server/rooms.ts`: `writeSharedRoomState`, `settleOwnership`, `cleanupRoom`; `packages/sfu/server/roomLease.ts`: `holdsRoomLease`; `packages/sfu/test/room-lifecycle-model.test.ts` |
| [0028](0028-stage-placement-owns-overlays-and-download-hints.md) | One stage placement owns tiles, the self-view overlay and the download hints | Accepted | `apps/web/src/app/lib/stage-overlay.ts`: `placeStageOverlay`; `apps/web/src/app/lib/meeting-stage-layout.ts`: `resolveMeetingStageLayout`; `apps/web/src/app/hooks/usePublishStagePlacement.ts`: `usePublishStagePlacement` |
| [0029](0029-one-sarvam-socket-per-turn.md) | Every Sarvam turn gets its own socket | Accepted | `apps/web/transcript-worker/src/transcription/sarvam.ts`: `SarvamTurn`, `SarvamTranscriptionSession`; `apps/web/transcript-worker/src/transcription/socket-budget.ts`: `SocketBudget`; `apps/web/transcript-worker/src/room.ts` |
| [0030](0030-lint-runs-on-oxlint.md) | Lint runs on Oxlint, with type-aware rules and a forgiving suppression check | Accepted | `oxlint.config.mts`; `apps/web/oxlint.config.mts`: `callSafetyRestrictions`, `mediaOwnershipRestrictions`; `scripts/quality/oxlint-plugin.mjs`: `noComments`, `noRestrictedSyntax`; `scripts/quality/oxlint.mjs`: `verdict`, `STALE_SUPPRESSIONS` |
| [0031](0031-a-late-device-result-writes-only-while-its-claim-is-current.md) | A late device result writes only while its claim is current | Accepted | `apps/web/src/app/lib/device-claim.ts`: `deviceClaims`; `apps/web/src/app/lib/media-acquisition.ts`: `fillEmptySlots`; `apps/web/src/app/hooks/useMeetMedia.ts`: `requestMediaPermissions`, `toggleCamera`; `apps/web/src/app/hooks/useMeetSocket.ts`: `claimRequiredJoinMedia`, `produce` |
| [0032](0032-android-release-shrinking.md) | Shrink Android releases while preserving crash frame names | Accepted | `apps/conclave-skip/Android/app/build.gradle.kts` (`CrashCodeManifestTask`, `VerifyCrashCodeFramesTask`), `apps/conclave-skip/Android/app/proguard-rules.pro` |
| [0033](0033-vp8-picture-ids-across-simulcast-switches.md) | Keep VP8 picture IDs distinct across simulcast switches | Accepted | `apps/web/src/app/lib/video-encodings.ts` (`buildWebcamSimulcastEncodings`), `apps/web/src/app/lib/webcam-codec.ts` (`produceWebcamTrack`), `apps/web/test/webcam-codec.test.ts` |
| [0036](0036-account-deletion.md) | Delete the signed-in person’s data before clearing the session | Accepted | `apps/web/src/lib/account-deletion.ts`, `packages/sfu/server/controlPlane/deleteAccount.ts`, `packages/sfu/server/accountCleanup.ts` |
| [0037](0037-a-seat-id-never-shows-the-account-behind-it.md) | A seat ID never shows the account behind it | Accepted | `packages/meeting-core/src/meeting-identity.server.ts`: `publicUserKey`; `packages/meeting-core/src/public-name.ts`: `publicName`; `packages/sfu/config/classes/Room.ts`: `publicUserKey`, `namedUserKey`; `packages/sfu/server/admin/controlPlane.ts`: `resolveUserKeys`; `packages/sfu/test/meeting-privacy.test.ts`; `packages/sfu/test/meeting-rights.test.ts` |
| [0043](0043-journald-deletes-server-logs-after-30-days.md) | journald deletes server logs after 30 days | Accepted | `docker-compose.sfu.yml`, `docker-compose.sfu-staging.yml`, `docker-compose.browser.yml`: `logging`; `scripts/logs/journald-conclave.conf`; `scripts/logs/rsyslog-conclave.conf`; `scripts/deploy-sfu-preflight.test.mjs` |
| [0044](0044-the-browser-telemetry-id-lives-only-in-our-cookie.md) | The browser telemetry ID lives only in our cookie | Accepted | `apps/web/src/app/lib/telemetry-visitor-id.ts`: `startVisit`; `apps/web/src/app/lib/telemetry.ts`: `initPostHog`; `apps/web/test/telemetry-visitor-id.test.ts` |
| [0045](0045-android-sends-audio-first.md) | Android negotiates a silent audio section before its first producer | Accepted | `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `SendSessionListener.negotiateAudioFirst`, `SendSessionListener.canSendLayers`, `produceWebcamVideo`; `apps/conclave-skip/Tests/ConclaveTests/Skip/VideoProducerRefreshTests.kt` |
| [0046](0046-a-session-acts-only-as-an-address-its-provider-verified.md) | A session acts only as an address its provider verified | Accepted | `apps/web/src/lib/proven-email.ts`: `provenEmail`, `provenSessionEmail`, `signInAddress`; `apps/web/src/lib/auth.ts`; `apps/web/src/lib/account-deletion.ts`; `apps/web/test/proven-session-email.test.ts` |
| [0047](0047-the-canary-lets-the-kernel-choose-its-media-source.md) | The canary lets the kernel choose its media source address | Accepted | `packages/sfu/scripts/canary-call.ts`: `installPolyfill`; `packages/sfu/test/canary-media-address.test.ts` |
| [0048](0048-only-speech-and-people-keep-live-notes.md) | Only speech and people's actions keep live notes | Accepted | `apps/web/transcript-worker/src/room.ts`: `noteActivity`, `tabTakesOwnNotesBack`, `expireSnapshot`; `apps/web/test/live-notes-retention.test.ts` |
| [0052](0052-the-deploy-fuzz-reuses-a-pass-on-the-same-inputs.md) | The deploy fuzz reuses a pass on the same inputs | Accepted | `scripts/ci/pass-once.mjs`: `inputsOf`, `markerName`, `earlierPass`; `scripts/ci/jobs.mjs`: `deployFuzz`; `scripts/ci/run.mjs`; `.github/workflows/ci.yml`: `test-deploy-fuzz`, `test-result`; `scripts/test-support/docker-stand-in.mjs`; `scripts/ci/pass-once.test.mjs` |
| [0053](0053-a-push-the-merge-queue-tested-runs-no-second-ci.md) | A push the merge queue tested runs no second CI | Accepted | `.github/workflows/after-push.yml`, `.github/workflows/ci.yml`, `scripts/ci/after-push.mjs`: `reasonForFullRun`, `startFullRun`, `REQUIRED_CHECKS`; `scripts/ci/after-push.test.mjs` |
| [0054](0054-a-deploy-removes-images-nothing-can-return-to.md) | A deploy removes the SFU images nothing can return to | Accepted | `scripts/sfu-images.mjs`: `planRemoval`; `scripts/deploy-sfu.sh`; `scripts/sfu-images.test.mjs` |
| [0055](0055-pnpm-check-waits-for-a-slot-held-by-a-process.md) | `pnpm check` waits for a slot held by a process | Accepted | `scripts/slots.mjs`; `scripts/ci/slots.test.mjs` |
| [0056](0056-a-camera-parks-its-top-layer-by-bitrate.md) | A camera parks its top layer by bitrate, on a lease from the server | Accepted | `packages/sfu/server/webcamTopLayerDemand.ts`, `packages/sfu/config/classes/Room.ts`: `isWebcamTopLayerWanted`; `apps/web/src/app/lib/webcam-top-layer-parking.ts`; `apps/web/src/app/lib/webcam-codec.ts`: `setWebcamTopLayerParked` |
| [0058](0058-one-sfu-commits-to-a-busy-record-one-at-a-time.md) | One SFU commits to a busy record one at a time | Accepted | `packages/sfu/server/controlPlane/backends/redis.ts`: `Turns`, `firstNeed`, `CONTENTION_LIMIT_MS`, `retryWaitMs`; `packages/sfu/server/socket/handlers/joinRoom.ts`; `packages/sfu/test/webinar-join-count.test.ts` |
| [0060](0060-the-chess-bot-thinks-in-a-worker.md) | The chess bot thinks in a worker | Accepted | `packages/sfu/server/games/engine.ts`: `GameSession`; `packages/sfu/server/games/types.ts`: `GameBackgroundTask`; `packages/sfu/server/games/chessThinker.ts`: `createChessThinker`; `packages/sfu/server/games/chessWorker.ts`; `packages/sfu/server/games/chessBot.ts`: `withMove`, `searchMove`, `pickQuickMove`; `packages/sfu/server/games/modules/chess.ts`: `BOT_PATIENCE_MS`; `packages/sfu/test/chess-thinker.test.ts` |
| [0061](0061-a-rejoin-to-an-ended-call-is-told-it-ended.md) | A rejoin to an ended call is told it ended | Accepted | `packages/sfu/server/endRoom.ts`: `endRoomForEveryone`; `packages/sfu/server/socket/handlers/joinRoom.ts`: `endedRefusal`; `packages/sfu/server/roomRecoveryPass.ts`: `isRecoveryPassUpTo`; `apps/web/src/app/hooks/useMeetSocket.ts`: `finishRoomEnded` |
| [0062](0062-a-listeners-audio-is-paused-only-at-their-request.md) | A listener's audio is paused only at their request | Accepted | `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `applyConsumerPreferences` |
| [0063](0063-an-arrow-end-stores-the-shape-it-is-attached-to.md) | An arrow end stores the shape it is attached to | Accepted | `packages/apps-sdk/src/apps/whiteboard/core/tools/arrowSnap.ts`: `followAttachedArrows`, `detachArrowsFrom`; `packages/apps-sdk/src/apps/whiteboard/core/doc/index.ts`: `getPageElements`, `removeElement`; `apps/web/test/whiteboard-attached-arrows.test.ts` |
