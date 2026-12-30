import assert from "node:assert/strict";
import test from "node:test";
import { parseLegalPage, readableDate, renderSwift } from "./gen-legal-pages.mjs";

const page = (body) => `# Title\n\n${body}\n`;

test("markdown the pages cannot show stops the generator", () => {
  for (const body of ["### Deep heading", "> quote", "`code`", "*slanted*", "- one\n\n  two", "![image](https://a.test)", "[x](http://a.test)", "---"]) {
    assert.throws(() => parseLegalPage(page(body)), Error, body);
  }
  assert.throws(() => parseLegalPage("No title"), /starts with its title/);
  assert.throws(() => parseLegalPage(page("| A | B |\n| --- | --- |\n| 1 |")), /same number of cells/);
  assert.throws(() => parseLegalPage(page("## Same\n\n## Same")), /share a link/);
  assert.throws(() => parseLegalPage(page("[Go](#nowhere)")), /No heading/);
});

test("the effective date is a real calendar day", () => {
  assert.equal(readableDate("2026-12-23"), "23 December 2026");
  assert.equal(readableDate("2027-01-05"), "5 January 2027");
  for (const bad of ["2026-02-30", "23 December 2026", "2026-1-5", ""]) assert.throws(() => readableDate(bad), /real date/, bad);
});

test("Swift blocks carry the marks, labels, links and quotes of the text", () => {
  const document = parseLegalPage(
    page('Write "go" to conclave@acmvit.in\nor **ask**.\n\n1. First\n2. Second\n\n| Name | Gets |\n| --- | --- |\n| Acme | [All](https://a.test) |'),
  );
  const swift = renderSwift({ privacy: document, terms: document, support: document });
  assert.match(swift, /LegalSpan\(text: "Write \\"go\\" to ", isBold: false, link: ""\)/);
  assert.match(swift, /LegalSpan\(text: "conclave@acmvit\.in", isBold: false, link: "mailto:conclave@acmvit\.in"\), LegalSpan\(text: "\\n"/);
  assert.match(swift, /LegalSpan\(text: "ask", isBold: true/);
  assert.match(swift, /kind: LegalBlockKind\.step, marker: "2\."/);
  assert.match(swift, /LegalCell\(label: "Gets", spans: \[LegalSpan\(text: "All", isBold: false, link: "https:\/\/a\.test"\)\]\)/);
});
