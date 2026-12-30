# 0066. Bundle the page observer for the browser

- Status: Accepted
- Date: 2026-12-29

## Context

[Issue #288](https://github.com/ACM-VIT/conclave/issues/288) describes the original script. The agent reads the current page through the DevTools protocol. The page has no access to the server's imports or compiler helpers. Serializing a function with `toString()` can leave references to those helpers in the page. A local definition of `__name` fails when a server build renames the helper.

## Decision

Build `pageObserver.ts` as a browser entry point with esbuild. Commit its output as JSON so server builds treat the script as data. The SFU runs TypeScript with tsx and installs only production dependencies. The shared browser service runs the output of tsc. Both can import the same artifact without a runtime compiler.

## Consequences

After editing the observer, run `pnpm -C packages/shared-browser build:page-scripts`. The package test command rebuilds it in memory and fails if the artifact differs. With Chrome installed, the tests run the observer through the agent under tsx and in a server bundle with renamed helpers.

## Alternatives considered

Compiling on each server at startup would require a compiler in the runtime image. Generating the script only during the shared browser build would leave the SFU without it.

## Code

- `packages/shared-browser/src/pageObserver.ts` defines `observePage`.
- `packages/shared-browser/scripts/build-page-scripts.mjs` writes `packages/shared-browser/src/pageObserver.generated.json`.
- `packages/shared-browser/test/page-observer.test.ts` checks the result in Chrome.
