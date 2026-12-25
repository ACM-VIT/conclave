# 0066. The page observer is a typed function sent as text

- Status: Accepted
- Date: 2026-12-25

## Context

The browser agent reads a page by running a script inside the remote browser. The script was JavaScript in a string, with no type checking or lint. It could not be a plain function: tsx keeps function names by wrapping each inner function in a helper called `__name`, and that helper does not exist in the page.

The same source runs in three ways. The SFU image and `pnpm dev` run it through tsx with no build step, and the shared-browser image runs the output of `tsc`.

## Decision

- `observePage` is a typed function. `observePageExpression` turns it into text with `toString()` and puts it in a scope that defines `__name` as a function returning its first argument.
- `observePage` uses only its parameters and what the page provides. TypeScript cannot check that, so `page-observer.test.ts` runs it through `KitesurfManager` in a real Chrome.

## Consequences

- There is no artifact to build, copy into an image or keep fresh.
- An import or a constant from outside the function, or a new helper added by the compiler, fails in that test. Without Chrome the test is skipped.

## Alternatives considered

- **A bundled browser entry point:** rejected. The SFU image would need a build stage, or the bundle would have to be committed with a check that it is current, for one function with no dependencies.

## Code

- `packages/shared-browser/src/pageObserver.ts`: `observePage`, `observePageExpression`
- `packages/shared-browser/test/page-observer.test.ts`
