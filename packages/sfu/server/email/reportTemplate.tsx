import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Section,
  Text,
  render,
} from "react-email";
import { color, font, radius, space } from "@conclave/ui-tokens";
import type { CSSProperties } from "react";

export type ReportEmailRow = {
  label: string;
  value: string;
};

export type ReportEmailInput = {
  heading: string;
  rows: ReportEmailRow[];
};

const palette = {
  page: "#f1f1f2",
  card: "#ffffff",
  border: "#e7e7ea",
  ink: "#15151a",
  inkSoft: "#5d5d66",
} as const;

const styles = {
  body: {
    margin: 0,
    padding: `${space.xl}px ${space.lg}px`,
    backgroundColor: palette.page,
    color: palette.ink,
    fontFamily: font.sans,
  },
  card: {
    maxWidth: "560px",
    margin: "0 auto",
    padding: `${space.xl}px`,
    border: `1px solid ${palette.border}`,
    borderTop: `3px solid ${color.accent}`,
    borderRadius: `${radius.lg}px`,
    backgroundColor: palette.card,
  },
  heading: {
    margin: `0 0 ${space.md}px`,
    fontSize: "20px",
    lineHeight: "1.3",
    fontWeight: 700,
  },
  row: {
    padding: `${space.sm}px 0`,
    borderTop: `1px solid ${palette.border}`,
  },
  label: {
    margin: 0,
    color: palette.inkSoft,
    fontSize: "12px",
    lineHeight: "1.4",
  },
  value: {
    margin: "2px 0 0",
    fontSize: "14px",
    lineHeight: "1.5",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
} satisfies Record<string, CSSProperties>;

function ReportEmail({ heading, rows }: ReportEmailInput) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{heading}</Preview>
      <Body style={styles.body}>
        <Container style={styles.card}>
          <Heading as="h1" style={styles.heading}>
            {heading}
          </Heading>
          {rows.map((row) => (
            <Section key={row.label} style={styles.row}>
              <Text style={styles.label}>{row.label}</Text>
              <Text style={styles.value}>{row.value}</Text>
            </Section>
          ))}
        </Container>
      </Body>
    </Html>
  );
}

export default function ReportEmailPreview() {
  return (
    <ReportEmail
      heading="Report: Harassment or bullying"
      rows={[
        { label: "About", value: "Sam (guest-4f2a#tab-1), guest" },
        { label: "Reported by", value: "Asha (asha@example.com#tab-2), account" },
        { label: "Meeting", value: "abc-defg-hij" },
      ]}
    />
  );
}

export const renderReportHtml = (input: ReportEmailInput): Promise<string> =>
  render(<ReportEmail {...input} />);
