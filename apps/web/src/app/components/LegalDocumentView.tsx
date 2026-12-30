import { Fragment, type ReactNode } from "react";
import type { LegalBlock, LegalDocument, LegalSpan } from "../lib/legal-document";
import SiteFooter from "./SiteFooter";

const LINK =
  "break-words text-[#fafafa] underline decoration-[#fafafa]/40 underline-offset-[3px] transition-colors duration-150 hover:decoration-[#fafafa] print:text-black print:decoration-black";

const Spans = ({ spans }: { spans: LegalSpan[] }) =>
  spans.map(({ text, bold, href }, index) => {
    const content = bold ? (
      <strong className="font-medium text-[#fafafa] print:font-bold print:text-black">{text}</strong>
    ) : (
      text
    );
    return href ? (
      <a key={index} href={href} className={LINK}>
        {content}
      </a>
    ) : (
      <Fragment key={index}>{content}</Fragment>
    );
  });

const Table = ({ header, rows }: Extract<LegalBlock, { kind: "table" }>) => (
  <table
    role="table"
    className="my-6 block w-full border-collapse text-left text-[15px] leading-normal sm:table print:table print:text-[10pt]"
  >
    <thead role="rowgroup" className="sr-only sm:not-sr-only sm:table-header-group print:not-sr-only print:table-header-group">
      <tr role="row">
        {header.map((label) => (
          <th
            key={label}
            role="columnheader"
            scope="col"
            className="border-b border-white/15 py-2.5 pr-5 font-medium text-[#fafafa] last:pr-0 print:border-black/40 print:text-black"
          >
            {label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody role="rowgroup" className="block sm:table-row-group print:table-row-group">
      {rows.map(([name, ...cells], row) => (
        <tr
          key={row}
          role="row"
          className="block border-b border-white/10 py-3.5 first:border-t sm:table-row sm:py-0 sm:first:border-t-0 print:table-row print:break-inside-avoid print:border-black/20"
        >
          <th
            role="rowheader"
            scope="row"
            className="block pb-0.5 align-top font-medium text-[#fafafa] sm:table-cell sm:w-[26%] sm:py-3 sm:pr-5 print:table-cell print:w-[26%] print:py-2 print:pr-4 print:text-black"
          >
            <Spans spans={name} />
          </th>
          {cells.map((cell, column) => (
            <td
              key={column}
              role="cell"
              className="block align-top sm:table-cell sm:py-3 sm:pr-5 sm:last:pr-0 print:table-cell print:py-2 print:pr-4"
            >
              {cells.length > 1 ? (
                <span aria-hidden="true" className="text-[#fafafa]/50 sm:hidden print:hidden">
                  {header[column + 1]}:{" "}
                </span>
              ) : null}
              <Spans spans={cell} />
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);

const Block = ({ block }: { block: LegalBlock }) => {
  switch (block.kind) {
    case "heading":
      return (
        <h2
          id={block.id}
          className="mt-11 scroll-mt-6 text-balance text-[20px] font-medium leading-snug text-[#fafafa] print:mt-6 print:break-after-avoid print:text-[13pt] print:font-bold print:text-black"
        >
          <a href={`#${block.id}`} className="underline-offset-4 hover:underline">
            {block.text}
          </a>
        </h2>
      );
    case "paragraph":
      return (
        <p className="mt-4">
          {block.lines.map((line, index) => (
            <Fragment key={index}>
              {index > 0 ? <br /> : null}
              <Spans spans={line} />
            </Fragment>
          ))}
        </p>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          className={`mt-4 space-y-2 pl-5 marker:text-[#fafafa]/50 print:marker:text-black ${block.ordered ? "list-decimal" : "list-disc"}`}
        >
          {block.items.map((item, index) => (
            <li key={index} className="pl-1">
              <Spans spans={item} />
            </li>
          ))}
        </List>
      );
    }
    case "table":
      return <Table {...block} />;
  }
};

interface LegalDocumentViewProps {
  document: LegalDocument;
  after?: { heading: string; content: ReactNode };
}

export default function LegalDocumentView({ document, after }: LegalDocumentViewProps) {
  return (
    <div className="min-h-dvh bg-[#0a0a0b] print:min-h-0 print:bg-white">
      <div className="mx-auto flex min-h-dvh w-full max-w-[680px] flex-col px-5 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] sm:px-8 print:block print:min-h-0 print:max-w-none print:p-0">
        <header className="print:hidden">
          <a
            href="/"
            className="-mx-2 inline-flex min-h-11 items-center rounded-lg px-2 text-[14px] text-[#fafafa]/65 transition-colors duration-150 hover:text-[#fafafa]"
          >
            Conclave
          </a>
        </header>
        <main className="flex-1 pb-16 pt-8 text-[16px] leading-[1.65] text-[#fafafa]/80 [overflow-wrap:break-word] sm:pt-12 print:p-0 print:text-[11pt] print:leading-normal print:text-black">
          <h1
            className="text-balance text-[28px] leading-tight text-[#fafafa] sm:text-[36px] print:text-[20pt] print:text-black"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {document.title}
          </h1>
          {document.blocks.map((block, index) => (
            <Fragment key={index}>
              <Block block={block} />
              {after && block.kind === "heading" && block.id === after.heading ? after.content : null}
            </Fragment>
          ))}
        </main>
        <SiteFooter className="border-t border-white/10 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]" />
      </div>
    </div>
  );
}
