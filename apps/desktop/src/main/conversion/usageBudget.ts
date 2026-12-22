import { AsyncLocalStorage } from "node:async_hooks";
import type { AssistantMessage, TranscriptContext } from "@earendil-works/pi-ai";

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

/** Tokens a text takes, about: by several hundred requests to DeepSeek, 0.76–0.9 a Chinese character and 0.28–0.35 any other. */
const textTokens = (text: string) => {
  const wide = text.match(/[\u2e80-\uffff]/g)?.length ?? 0;
  return wide * .8 + (text.length - wide) * .3;
};
/** A picture there took 200 for a crop and 700 for a page; other services count up to ten times as many. */
const IMAGE_TOKENS = 300;

type Part = { type: string; text?: string; thinking?: string; name?: string; arguments?: unknown };
const partTokens = (part: Part) => part.type === "image" ? IMAGE_TOKENS
  : textTokens(part.text ?? part.thinking ?? (part.type === "toolCall" ? `${part.name}${JSON.stringify(part.arguments ?? {})}` : ""));
const contentTokens = (content: string | readonly Part[]) =>
  Math.ceil(typeof content === "string" ? textTokens(content) : content.reduce((sum, part) => sum + partTokens(part), 0));

const estimated = new WeakSet<object>();
/** Whether a reply's usage was worked out from what was sent and received, as the service had not reported it. */
export const isEstimatedUsage = (message: AssistantMessage) => estimated.has(message);

/**
 * Services report usage as a reply ends, so one cut short, by its time limit or a lost connection, reported none for
 * the thinking it had already written. What had arrived is counted instead, with the request if that went unreported
 * too, whose earlier turns the service reads from its cache. A request nothing came back from is left at none: it may
 * never have begun.
 */
export function fillCutUsage(message: AssistantMessage, { messages }: Pick<TranscriptContext, "messages">): void {
  if (message.stopReason !== "aborted" && message.stopReason !== "error") return;
  const { usage } = message, written = contentTokens(message.content as Part[]);
  // A service that did report counts a little more or less than this does.
  if (!written || usage.output * 2 >= written) return;
  let { input, cacheRead } = usage;
  if (!(input + cacheRead + usage.cacheWrite)) {
    const read = messages.findLastIndex(item => item.role === "assistant") + 1;
    const tokens = (items: typeof messages) => items.reduce((sum, item) => sum + contentTokens(item.content as string | Part[])
      + (item.role === "system" && item.toolsAdded ? Math.ceil(textTokens(JSON.stringify(item.toolsAdded))) : 0), 0);
    cacheRead = tokens(messages.slice(0, read));
    input = tokens(messages.slice(read));
  }
  message.usage = { ...usage, input, cacheRead, output: written, totalTokens: input + cacheRead + usage.cacheWrite + written };
  estimated.add(message);
}
