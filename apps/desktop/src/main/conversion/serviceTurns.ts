/**
 * Turns at a service that works on only so many pages at once, one line per address: each conversion's pages, and a
 * connection test meanwhile, share them. A page waits here rather than in the service's own queue, so its time limit
 * is better started once its turn comes.
 */
export function serviceTurns(atOnce: number, pauseWaiting?: (error: Error) => boolean) {
  const lines = new Map<string, { active: number; waiting: ((error?: Error) => void)[] }>();
  return async function turnAt<T>(address: string, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    let line = lines.get(address);
    if (!line) lines.set(address, line = { active: 0, waiting: [] });
    const own = line;
    signal.throwIfAborted();
    if (own.active < atOnce) own.active++;
    else await new Promise<void>((resolve, reject) => {
      const start = (error?: Error) => {
        signal.removeEventListener("abort", cancel);
        if (error) reject(error); else resolve();
      };
      const cancel = () => { own.waiting.splice(own.waiting.indexOf(start) >>> 0, 1); reject(signal.reason); };
      own.waiting.push(start);
      signal.addEventListener("abort", cancel, { once: true });
    });
    try { return await task(); }
    catch (error) {
      // Refusal applies to the requests already queued at this service. A later explicit resume starts a fresh turn.
      if (!signal.aborted && error instanceof Error && pauseWaiting?.(error)) {
        for (const waiting of own.waiting.splice(0)) waiting(error);
      }
      throw error;
    } finally {
      // The turn passes straight to the next page, if one is waiting.
      const next = own.waiting.shift();
      if (next) next(); else own.active--;
    }
  };
}
