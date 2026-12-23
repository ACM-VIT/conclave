import type { Metadata } from "next";
import LegalDocumentView from "../components/LegalDocumentView";
import { LEGAL_DOCUMENTS } from "../lib/legal-documents.generated";
import { legalPageMetadata } from "../lib/legal-page-metadata";

export const metadata: Metadata = legalPageMetadata({
  path: "/support",
  title: "Support",
  description: "Get help with Conclave, report someone or delete your account.",
});

export default function SupportPage() {
  return <LegalDocumentView document={LEGAL_DOCUMENTS.support} />;
}
