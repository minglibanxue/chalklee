import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { resetTimeText } from "./allowance";
import { DOUBAO_PACED, serviceAnswered } from "../../../shared/conversion/failure";

/**
 * Doubao turns an account away for hours once it has been asked about a hundred and fifty times in a few minutes
 * (2.40.2, "Too many requests"); what it counts is questions, however many model calls and tool calls each takes. ChalkLee
 * counts every question it puts to Doubao, in conversations and conversions alike, and asks no more than this in an hour,
 * across restarts: being turned away also stops the teacher's own use of the account.
 */
export const DOUBAO_QUESTIONS_PER_HOUR = 100;
const HOUR_MS = 60 * 60_000;

let asked: number[] = [];
let file: string | undefined;
let saving = Promise.resolve();

/** Keeps the count in this file, reading what an earlier run of the app left. */
export function keepDoubaoQuestions(at: string) {
  file = at;
  try {
    const list: unknown = JSON.parse(readFileSync(at, "utf8"));
    if (Array.isArray(list)) asked = list.filter((time): time is number => typeof time === "number" && Number.isFinite(time));
  } catch { /* None asked yet. */ }
}

/** Counts a question about to be put to Doubao; or, when the hour's are used, says why not and when it can be. */
export function askDoubao(now = Date.now()): string | undefined {
  asked = asked.filter(time => time <= now && now - time < HOUR_MS);
  if (asked.length >= DOUBAO_QUESTIONS_PER_HOUR) {
    return `${DOUBAO_PACED}（${DOUBAO_QUESTIONS_PER_HOUR} 次），预计 ${resetTimeText(asked[0] + HOUR_MS, now)} 恢复。`;
  }
  asked.push(now);
  const at = file, list = JSON.stringify(asked);
  if (at) saving = saving.then(() => writeFile(at, list)).catch(() => undefined);
  return undefined;
}

/** Whether a failure is ChalkLee's own pause, which is said as it is. */
export const isDoubaoPause = (message: string) => message.startsWith(DOUBAO_PACED);

/** Only a definite account error takes precedence over a generic 429. */
export const doubaoBusy = (message: string) => (serviceAnswered(message, "429") || /too many requests|\b710022004\b|rate.?limit|请求过于频繁|请求过多/i.test(message))
  && !/额度已?用(?:尽|完)|余额不足|加量包|out of (?:credits|quota)|insufficient|usage.?limit/i.test(message);

/** Test seam. */
export function forgetDoubaoQuestions() {
  asked = [];
  file = undefined;
}
