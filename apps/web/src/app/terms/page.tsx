import type { Metadata } from "next";
import LegalDocumentView from "../components/LegalDocumentView";
import { LEGAL_DOCUMENTS } from "../lib/legal-documents.generated";
import { legalPageMetadata } from "../lib/legal-page-metadata";

export const metadata: Metadata = legalPageMetadata({
  path: "/terms",
  title: "Terms of Use",
  description: "The rules for using Conclave.",
});

export default function TermsPage() {
  return <LegalDocumentView document={LEGAL_DOCUMENTS.terms} />;
}
