import { LINT_LANGUAGE, classifyComments, normalizeNewlines } from "./comments/policy.mjs";

export { vendoredIgnores } from "./comments/policy.mjs";

const noComments = {
  meta: {
    type: "suggestion",
    docs: { description: "Disallow comments other than tool directives and license headers" },
    schema: [],
    messages: {
      comment:
        "Delete this comment. Say it with names, types or tests, or record the decision in an ADR under docs/adr.",
      directiveReason:
        "This directive needs a reason: `oxlint-disable <rule> -- <reason>` or `@ts-expect-error <description>`.",
      selfDisable: "conclave/no-comments cannot be switched off inline. Name the rules a disable directive covers.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      Program() {
        const comments = sourceCode.getAllComments();
        const { text, toNormalized } = normalizeNewlines(sourceCode.text);
        const verdicts = classifyComments(
          text,
          comments.map((comment) => ({
            start: toNormalized(comment.range[0]),
            end: toNormalized(comment.range[1]),
            text: sourceCode.getText(comment).replace(/\r\n?/g, "\n"),
          })),
          LINT_LANGUAGE,
        );
        verdicts.forEach((verdict, index) => {
          if (verdict.problem) context.report({ loc: comments[index].loc, messageId: verdict.problem });
        });
      },
    };
  },
};

const noRestrictedSyntax = {
  meta: {
    type: "problem",
    docs: { description: "Disallow syntax that matches an AST selector, with a message naming the replacement" },
    schema: {
      type: "array",
      items: {
        type: "object",
        properties: { selector: { type: "string" }, message: { type: "string" } },
        required: ["selector", "message"],
        additionalProperties: false,
      },
      uniqueItems: true,
    },
  },
  create(context) {
    return Object.fromEntries(
      context.options.map(({ selector, message }) => [selector, (node) => context.report({ node, message })]),
    );
  },
};

export default {
  meta: { name: "conclave" },
  rules: { "no-comments": noComments, "no-restricted-syntax": noRestrictedSyntax },
};
