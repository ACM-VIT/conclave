export type JoinLookup<T> = {
  ask: (send: (signal: AbortSignal) => Promise<T>, patienceMs: number | null) => Promise<T | null>;
  drop: () => void;
};

const settlesWithin = (promise: Promise<unknown>, ms: number | null) =>
  new Promise<boolean>((resolve) => {
    const timer = ms === null ? undefined : setTimeout(() => resolve(false), ms);
    const settled = () => {
      clearTimeout(timer);
      resolve(true);
    };
    promise.then(settled, settled);
  });

export const createJoinLookup = <T>(): JoinLookup<T> => {
  let open: { answer: Promise<T>; request: AbortController } | null = null;
  return {
    ask: async (send, patienceMs) => {
      if (!open) {
        const request = new AbortController();
        open = { answer: send(request.signal), request };
      }
      const lookup = open;
      if (!(await settlesWithin(lookup.answer, patienceMs))) return null;
      if (open === lookup) open = null;
      return lookup.answer;
    },
    drop: () => {
      open?.request.abort();
      open = null;
    },
  };
};
