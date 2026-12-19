import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { resetTimeText } from "./allowance";

/**
 * Doubao turns an account away for hours once it has been asked about a hundred and fifty times in a few minutes
 * (2.40.2, "Too many requests"); what it counts is questions, however many model calls and tool calls each takes. ChalkLee
 * counts every question it puts to Doubao, in conversations and conversions alike, and asks no more than this in an hour,
 * across restarts: being turned away also stops the teacher's own use of the account.
 */
export const DOUBAO_QUESTIONS_PER_HOUR = 100;
const HOUR_MS = 60 * 60_000;
const PACED = "为免豆包暂停你的账号";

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
    // A spent allowance, in the words a conversion knows one by: it pauses, and offers another model. The time of day
    // stays true in a conversion's record, read long after this was said.
    return `${PACED}，ChalkLee 每小时最多提问 ${DOUBAO_QUESTIONS_PER_HOUR} 次；豆包 CLI 这一小时的额度已用完，预计 ${resetTimeText(asked[0] + HOUR_MS, now)} 恢复。`;
  }
  asked.push(now);
  const at = file, list = JSON.stringify(asked);
  if (at) saving = saving.then(() => writeFile(at, list)).catch(() => undefined);
  return undefined;
}

/** Whether a failure is ChalkLee's own pause, which is said as it is. */
export const isDoubaoPause = (message: string) => message.startsWith(PACED);

/** Test seam. */
export function forgetDoubaoQuestions() {
  asked = [];
  file = undefined;
}
