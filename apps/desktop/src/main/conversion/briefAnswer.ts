import type { ImportCredentials } from "./model";
import { serviceFailure } from "./draft";
import { thinksFirst } from "./leastThinking";
import { RunawayReplyError } from "./runaway";

/** No answer to use: an empty reply, or one that ran on until it was cut. */
export const NO_ANSWER = /空结果|没有返回转换结果|超过模型输出长度/;
/** A request that ran out of its time, by the client's words for it or by ours. */
export const TOO_LATE = /超时|timed?[ -]?out|timeout|aborted/i;
/**
 * How long each try of a question may take. Nearly all are answered in five seconds, and the longest in under thirty; a
 * request the service has lost is answered in a second when it is sent again, and never when it is waited for.
 */
export const ANSWER_TIMES = [15000, 25000, 40000];
/** The same for the model asked: one that thinks first is given three times as long. */
export const answerTime = (credentials: ImportCredentials, time: number) => thinksFirst(credentials) ? time * 3 : time;

/**
 * A short answer about a page, asked for up to three times with more time each. A reply that does not come in time, is
 * empty, repeats itself, runs on past `maxOutputTokens` or that `use` cannot take is asked for again: one confirmation
 * of a few corrections, usually back in two seconds, once wrote 2,700 tokens over 46 seconds. A service that fails is
 * the caller's. Without an answer it could use after three, the last reason why.
 */
export async function askBriefly<T>(credentials: ImportCredentials, ask: (limited: ImportCredentials) => Promise<string>, use: (raw: string) => T,
  signal: AbortSignal, maxOutputTokens?: number): Promise<{ value: T } | { error: unknown }> {
  // A model that thinks first spends its time and output on thinking as well: it is given longer, and its length says nothing.
  const thinking = thinksFirst(credentials);
  const capped = maxOutputTokens && !thinking ? { maxOutputTokens } : {};
  let error: unknown;
  for (const time of ANSWER_TIMES) {
    const answerTimeoutMs = answerTime(credentials, time);
    signal.throwIfAborted();
    let raw: string;
    try { raw = await ask({ ...credentials, answerTimeoutMs, ...capped }); }
    catch (failure) {
      signal.throwIfAborted();
      const message = failure instanceof Error ? failure.message : "";
      if (!(failure instanceof RunawayReplyError) && !NO_ANSWER.test(message) && !TOO_LATE.test(message) && serviceFailure(failure)) throw failure;
      error = failure;
      continue;
    }
    try { return { value: use(raw) }; }
    catch (failure) { signal.throwIfAborted(); error = failure; }
  }
  return { error };
}
