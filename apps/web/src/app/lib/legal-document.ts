export interface LegalSpan {
  text: string;
  bold?: boolean;
  href?: string;
}

export type LegalBlock =
  | { kind: "heading"; id: string; text: string }
  | { kind: "paragraph"; lines: LegalSpan[][] }
  | { kind: "list"; ordered: boolean; items: LegalSpan[][] }
  | { kind: "table"; header: string[]; rows: LegalSpan[][][] };

export interface LegalDocument {
  title: string;
  blocks: LegalBlock[];
}
