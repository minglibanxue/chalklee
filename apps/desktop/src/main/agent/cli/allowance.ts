const MINUTE_MS = 60_000, HOUR_MS = 60 * MINUTE_MS, DAY_MS = 24 * HOUR_MS;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * When a tool says its plan's allowance is back, as it prints it: "resets 3pm (Asia/Shanghai)" and "resets Dec 22 at 3pm"
 * (Claude Code), "try again in 2 hours 5 minutes" and "try again at Dec 22nd, 2026 3:05 PM" (Codex), "预计12月22日 15:54
 * 恢复" (Doubao). Undefined when it names no time, one in another time zone, or one that cannot be read for certain: a
 * wrong time is worse than none.
 */
export function allowanceResetAt(raw: string, now: number): number | undefined {
  const chinese = /预计\s*(?:(\d{1,2})月(\d{1,2})日)?\s*(\d{1,2})[:：](\d{2})\s*恢复/.exec(raw);
  if (chinese) return moment(now, chinese[1] ? { month: Number(chinese[1]) - 1, day: Number(chinese[2]) } : undefined, Number(chinese[3]), Number(chinese[4]));
  const wait = /\b(?:try again|resets?)\s+in\s+((?:\d+\s*(?:days?|hours?|hrs?|minutes?|mins?|[dhm])\b[\s,]*(?:and\s+)?)+)/i.exec(raw);
  if (wait) return [...wait[1].matchAll(/(\d+)\s*([dhm])/gi)].reduce((sum, [, count, unit]) =>
    sum + Number(count) * (unit.toLowerCase() === "d" ? DAY_MS : unit.toLowerCase() === "h" ? HOUR_MS : MINUTE_MS), now);
  const clock = /\b(?:try again|resets?)\s+(?:at\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?:\s*,)?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?(?:\s*\(([^)]+)\))?/i.exec(raw);
  if (!clock) return undefined;
  const [, month, day, year, hour, minute, half, zone] = clock;
  if (zone && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return undefined;
  const named = month ? MONTHS.indexOf(month.toLowerCase()) : undefined;
  if (named === -1 || Number(hour) < 1 || Number(hour) > 12) return undefined;
  return moment(now, named === undefined ? undefined : { month: named, day: Number(day), year: year ? Number(year) : undefined },
    Number(hour) % 12 + (half.toLowerCase() === "p" ? 12 : 0), Number(minute ?? 0));
}

/** The next time it is that time of day, or that date. */
function moment(now: number, date: { month: number; day: number; year?: number } | undefined, hour: number, minute: number): number | undefined {
  if (hour > 23 || minute > 59) return undefined;
  const today = new Date(now);
  const at = date ? new Date(date.year ?? today.getFullYear(), date.month, date.day, hour, minute)
    : new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, minute);
  if (date && (at.getMonth() !== date.month || at.getDate() !== date.day)) return undefined;
  // Said in the minute it comes back, it is this minute, not the same time tomorrow.
  if (at.getTime() <= now - MINUTE_MS) {
    if (date?.year) return undefined;
    if (date) at.setFullYear(at.getFullYear() + 1); else at.setDate(at.getDate() + 1);
  }
  // Only a date just past New Year is next year's; an allowance is not back after months.
  return at.getTime() - now > 62 * DAY_MS ? undefined : at.getTime();
}

/** "15:40", or "12月22日 15:54" on another day; a part of a minute counts as the whole, so going on then does go on. */
export function resetTimeText(at: number, now: number): string {
  const time = new Date(Math.ceil(at / MINUTE_MS) * MINUTE_MS), today = new Date(now);
  const clock = `${time.getHours()}:${String(time.getMinutes()).padStart(2, "0")}`;
  return time.toDateString() === today.toDateString() ? clock : `${time.getMonth() + 1}月${time.getDate()}日 ${clock}`;
}
