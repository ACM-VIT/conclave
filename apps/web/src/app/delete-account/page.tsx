import type { Metadata } from "next";
import LegalDocumentView from "../components/LegalDocumentView";
import { LEGAL_DOCUMENTS } from "../lib/legal-documents.generated";
import { legalPageMetadata } from "../lib/legal-page-metadata";
import DeleteAccountClient from "./delete-account-client";

export const metadata: Metadata = legalPageMetadata({
  path: "/delete-account",
  title: "Delete your account",
  description: "Delete your Conclave account, and see what we delete and what stays.",
});

export default function DeleteAccountPage() {
  return (
    <LegalDocumentView
      document={LEGAL_DOCUMENTS["delete-account"]}
      after={{ heading: "delete-it-now", content: <DeleteAccountClient /> }}
    />
  );
}
