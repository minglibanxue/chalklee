import { setTimeout as delay } from "node:timers/promises";
import type { Agent } from "@earendil-works/pi-agent-core";
import { isRateLimitFailure, isTransientImportFailure } from "../../shared/conversion/failure";

export { isTransientImportFailure };

/** How often one request is sent again after being turned away for coming too fast. */
const RATE_LIMIT_RETRIES = 4;
const FIRST_WAIT_MS = 4000;
const LONGEST_WAIT_MS = 30000;
/** Requests turned away this close together were sent together: they are one sign, not many. */
const TOGETHER_MS = 2000;
/** After a wait, requests start this far apart, for this long. */
const APART_MS = 800;
const CAREFUL_MS = 60000;

/**
 * Pages are read side by side. When a service turns some away for coming too fast, sending each again on its own brings
 * them all back together. So all requests to it wait, longer while it keeps turning them away, and then start one after
 * another. This outlasts a conversion: the next part doesn't begin with another burst.
 */
export class RequestPace {
  private next = 0;
  private carefulUntil = 0;
  private limitedAt = -Infinity;
  private wait = 0;
  constructor(private readonly now: () => number = Date.now) {}

  /** Waits for this request's turn; none while the service takes what it is sent. */
  async turn(signal: AbortSignal): Promise<void> {
    const now = this.now();
    if (now >= this.carefulUntil) return;
    const at = Math.max(now, this.next);
    this.next = at + APART_MS;
    if (at > now) await delay(at - now, undefined, { signal });
  }

  /** The service turned a request away. */
  limited(): void {
    const now = this.now();
    if (now >= this.carefulUntil) this.wait = 0;
    if (now - this.limitedAt > TOGETHER_MS) {
      this.wait = Math.min(this.wait ? this.wait * 2 : FIRST_WAIT_MS, LONGEST_WAIT_MS);
      this.next = Math.max(this.next, now + this.wait);
      this.carefulUntil = this.next + CAREFUL_MS;
    }
    this.limitedAt = now;
  }
}

const paces = new Map<string, RequestPace>();
/** One pace for each service: its limits cover every conversion and model the same Key uses there. */
function paceOf(agent: Agent): RequestPace {
  const service = agent.state.model?.baseUrl ?? "";
  let pace = paces.get(service);
  if (!pace) paces.set(service, pace = new RequestPace());
  return pace;
}

/** A failed response must not have side effects or be treated as a successful
 * inspection turn. Keep all earlier user/tool messages, including latest images. */
const canContinue = (agent: Agent) => ["user", "toolResult"].includes(agent.state.messages.at(-2)?.role ?? "");

/**
 * Retry one failed request from its existing tool context, without replaying tools. One turned away for coming too fast
 * wasn't run at all, so it waits its turn and is sent again a few times.
 */
export async function runImportWithRecovery(agent: Agent, start: () => Promise<void>, signal: AbortSignal, onRetry?: (quota: boolean) => void, waitForQuota = false): Promise<void> {
  const pace = paceOf(agent);
  await pace.turn(signal);
  await start();
  for (let turnedAway = 0; ;) {
    signal.throwIfAborted();
    const last = agent.state.messages.at(-1);
    if (last?.role !== "assistant" || last.stopReason !== "error" || !isRateLimitFailure(last.errorMessage ?? "")) break;
    pace.limited();
    if (++turnedAway > RATE_LIMIT_RETRIES || !canContinue(agent)) return;
    onRetry?.(false);
    await pace.turn(signal);
    agent.state.messages = agent.state.messages.slice(0, -1);
    await agent.continue();
  }
  const last = agent.state.messages.at(-1);
  if (last?.role !== "assistant" || last.stopReason !== "error") return;
  // Some compatible services use the same quota error for time-window token
  // limits. The whole-document runner may wait once, never immediately loop.
  const quota = /insufficient_quota|allocated quota exceeded/i.test(last.errorMessage ?? "");
  if (!(quota && waitForQuota) && !isTransientImportFailure(last.errorMessage ?? "")) return;
  if (!canContinue(agent)) return;
  onRetry?.(quota);
  await delay(quota ? 60000 : 400, undefined, { signal });
  signal.throwIfAborted();
  agent.state.messages = agent.state.messages.slice(0, -1);
  await agent.continue();
  signal.throwIfAborted();
}
