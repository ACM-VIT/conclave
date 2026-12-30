#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AI_CONSENT_COMPANIES,
  NOTES_CONSENT_ACCEPTED,
  NOTES_CONSENT_REQUIRED,
  agreedCompaniesSchema,
  aiConsentRefusal,
  aiConsentRefusalSchema,
  notesConsentAcceptedSchema,
  notesConsentRefusalSchema,
} from "../src/ai-consent.ts";
import { reportAckSchema } from "../src/report.ts";

const OUTPUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../apps/conclave-skip/Tests/ConclaveTests/Resources/SafetyWire.json",
);

const refusal = aiConsentRefusal(["anthropic", "sarvam"], ["openai"]);
const isRefusal = (value) => notesConsentRefusalSchema.safeParse(value).success;
const withoutId = ["session.resume", "minutes.refresh"];
const notes = {
  ...refusal,
  type: NOTES_CONSENT_REQUIRED,
  request: "qa.ask",
  requestId: "request-1",
  notesStartedAt: 1_766_500_000_000,
};
const unreadable = [
  { ...notes, companies: [] },
  { ...notes, companies: ["somebody-new"] },
  { ...notes, companies: "sarvam" },
  { ...notes, code: "something_else" },
  { ...notes, companies: undefined },
];
if (unreadable.some(isRefusal)) throw new Error("The schema reads a refusal that names no known company");

const accepted = { type: NOTES_CONSENT_ACCEPTED, companies: refusal.companies, notesStartedAt: notes.notesStartedAt };
const unreadableAcceptances = [
  { ...accepted, notesStartedAt: null },
  { ...accepted, companies: [] },
  { ...accepted, companies: ["somebody-new"] },
];
if (unreadableAcceptances.some((value) => notesConsentAcceptedSchema.safeParse(value).success)) {
  throw new Error("The schema reads an acceptance without notes or a known company");
}

const fixture = {
  companies: AI_CONSENT_COMPANIES,
  agreedLists: [[], ...AI_CONSENT_COMPANIES.map((company) => [company]), [...AI_CONSENT_COMPANIES]].map((list) =>
    agreedCompaniesSchema.parse(list),
  ),
  assistantRefusal: aiConsentRefusalSchema.parse(refusal),
  gameQuestionsRefusal: aiConsentRefusalSchema.parse(aiConsentRefusal(["openai", "cloudflare"], [])),
  chatImagesRefusal: aiConsentRefusalSchema.parse(aiConsentRefusal(["openai"], [])),
  notesRefusals: notesConsentRefusalSchema.shape.request.options.map((request) =>
    notesConsentRefusalSchema.parse({
      ...notes,
      request,
      requestId: withoutId.includes(request) ? undefined : notes.requestId,
      notesStartedAt: request === "session.start" ? null : notes.notesStartedAt,
    }),
  ),
  unreadableRefusals: unreadable,
  notesAccepted: notesConsentAcceptedSchema.parse(accepted),
  unreadableAcceptances,
  reportSent: reportAckSchema.parse({ ok: true }),
  reportFailed: reportAckSchema.parse({ error: "Couldn't send the report." }),
  reportLimited: reportAckSchema.parse({ error: "Too many reports right now.", retryAfterMs: 90_001 }),
};
const generated = `${JSON.stringify(fixture, null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (readFileSync(OUTPUT, "utf8") !== generated) {
    console.error(`${OUTPUT} is stale. Rerun without --check to refresh it.`);
    process.exitCode = 1;
  } else {
    console.log(`${OUTPUT} matches the schema.`);
  }
} else {
  writeFileSync(OUTPUT, generated);
  console.log(`Wrote ${OUTPUT}`);
}
