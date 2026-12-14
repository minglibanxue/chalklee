import { AsyncLocalStorage } from "node:async_hooks";

/** What a model reply used, as the services report it. */
export interface ReplyUsage { input: number; output: number; cacheRead: number; cacheWrite?: number }

/**
 * A conversion's use of a model, weighed about as services charge for it: a token read again from the service's cache
 * costs around a tenth of one sent afresh.
 */
export const weighedUsage = (usage: ReplyUsage) => (usage.input || 0) + (usage.cacheWrite || 0) + (usage.output || 0) + (usage.cacheRead || 0) / 10;

/**
 * What a conversion may use before it is paused, by its pages or parts. From the conversions recorded from 2026-11-20 to
 * 12-12, weighed as above: half used under 19 000 a page and nine in ten under 56 000; a short Word paper of many
 * questions used the most, 221 000 a page and 0.9 million in all, a 32-page scanned book 2.7 million. One that kept going
 * round used 530 000 a page. Only a conversion gone wrong comes near this.
 */
export const usageBudget = (units: number) => Math.max(2_000_000, 250_000 * Math.max(1, units));

/** How much of its budget one run of a conversion has used. */
export class UsageMeter {
  used = 0;
  constructor(readonly limit: number) {}
  get spent() { return this.used >= this.limit; }
}

const meters = new AsyncLocalStorage<UsageMeter>();
/** Runs a conversion with its meter: each model request it makes is counted, and none is sent once the meter is spent. */
export const withUsageMeter = <T>(meter: UsageMeter, run: () => Promise<T>): Promise<T> => meters.run(meter, run);
/** The meter of the conversion making a request; none outside a conversion. */
export const currentUsageMeter = () => meters.getStore();
