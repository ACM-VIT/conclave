import type { Metadata } from "next";
import LegalDocumentView from "../components/LegalDocumentView";
import { LEGAL_DOCUMENTS } from "../lib/legal-documents.generated";
import { legalPageMetadata } from "../lib/legal-page-metadata";

export const metadata: Metadata = legalPageMetadata({
  path: "/privacy",
  title: "Privacy Policy",
  description: "What Conclave does with your information, who can see it and how long we keep it.",
});

export default function PrivacyPage() {
  return <LegalDocumentView document={LEGAL_DOCUMENTS.privacy} />;
}
