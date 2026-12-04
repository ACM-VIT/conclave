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

const staticSpecifier = (node) => {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral") {
    const values = node.expressions.map(staticSpecifier);
    if (values.includes(null)) return null;
    return node.quasis.map((quasi, index) => quasi.value.cooked + (values[index] ?? "")).join("");
  }
  if (node?.type === "BinaryExpression" && node.operator === "+") {
    const left = staticSpecifier(node.left);
    const right = staticSpecifier(node.right);
    return left === null || right === null ? null : left + right;
  }
  return null;
};

const isClientModule = (program) =>
  program.body.some((statement) => statement.type === "ExpressionStatement" && statement.directive === "use client");

const noRestrictedLoads = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Apply no-restricted-imports patterns to the loads it skips: import() of a constant string expression and require()",
    },
    schema: {
      type: "array",
      items: {
        type: "object",
        properties: {
          regex: { type: "string" },
          message: { type: "string" },
          allowTypeImports: { type: "boolean" },
          clientOnly: { type: "boolean" },
        },
        required: ["regex", "message"],
        additionalProperties: false,
      },
    },
  },
  create(context) {
    const patterns = context.options.map(({ regex, message, clientOnly = false }) => ({
      regex: new RegExp(regex),
      message,
      clientOnly,
    }));
    let client = false;
    const check = (node, source) => {
      const specifier = staticSpecifier(source);
      if (specifier === null) return;
      const match = patterns.find(({ regex, clientOnly }) => (client || !clientOnly) && regex.test(specifier));
      if (match) context.report({ node, message: match.message });
    };
    return {
      Program(program) {
        client = isClientModule(program);
      },
      ImportExpression(node) {
        if (node.source.type !== "Literal") check(node, node.source);
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require") check(node, node.arguments[0]);
      },
    };
  },
};

export default {
  meta: { name: "conclave" },
  rules: {
    "no-comments": noComments,
    "no-restricted-syntax": noRestrictedSyntax,
    "no-restricted-loads": noRestrictedLoads,
  },
};
