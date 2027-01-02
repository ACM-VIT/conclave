const FIRST_PAUSE_MS = 2000;
const LONGEST_PAUSE_MS = 60_000;

export const keepTrying = (attempt: () => Promise<unknown>): (() => void) => {
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = (pauseMs: number) => {
    attempt().catch(() => {
      if (isStopped) return;
      timer = setTimeout(() => run(Math.min(pauseMs * 2, LONGEST_PAUSE_MS)), pauseMs);
    });
  };
  run(FIRST_PAUSE_MS);
  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
};
