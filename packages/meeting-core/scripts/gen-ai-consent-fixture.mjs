#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AI_CONSENT_COMPANIES,
  NOTES_CONSENT_REQUIRED,
  agreedCompaniesSchema,
  aiConsentRefusal,
  aiConsentRefusalSchema,
  notesConsentRefusalSchema,
} from "../src/ai-consent.ts";

const OUTPUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../apps/conclave-skip/Tests/ConclaveTests/Resources/AIConsentWire.json",
);

const refusal = aiConsentRefusal(["anthropic", "sarvam"], ["openai"]);
const isRefusal = (value) => notesConsentRefusalSchema.safeParse(value).success;
const withoutId = ["session.resume", "minutes.refresh"];
const notes = { ...refusal, type: NOTES_CONSENT_REQUIRED, request: "qa.ask", requestId: "request-1" };
const unreadable = [
  { ...notes, companies: [] },
  { ...notes, companies: ["somebody-new"] },
  { ...notes, companies: "sarvam" },
  { ...notes, code: "something_else" },
  { ...notes, companies: undefined },
];
if (unreadable.some(isRefusal)) throw new Error("The schema reads a refusal that names no known company");

const fixture = {
  companies: AI_CONSENT_COMPANIES,
  agreedLists: [[], ...AI_CONSENT_COMPANIES.map((company) => [company]), [...AI_CONSENT_COMPANIES]].map((list) =>
    agreedCompaniesSchema.parse(list),
  ),
  assistantRefusal: aiConsentRefusalSchema.parse(refusal),
  notesRefusals: notesConsentRefusalSchema.shape.request.options.map((request) =>
    notesConsentRefusalSchema.parse({
      ...notes,
      request,
      requestId: withoutId.includes(request) ? undefined : notes.requestId,
    }),
  ),
  unreadableRefusals: unreadable,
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
