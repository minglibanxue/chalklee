import type { ConversionWorkName } from "./conversionWork";
import type { CropPlace } from "./sharpFigures";

export const WORK_READY = "conversion-work:ready", WORK_RUN = "conversion-work:run", WORK_REPLY = "conversion-work:reply";
export interface WorkRequest { id: number; name: ConversionWorkName; args: unknown[] }
export interface WorkReply { id: number; value?: unknown; error?: { name: string; message: string }; crops?: CropPlace[] }

/** A picture as text: worth not sending back. */
const LONG = 4096;
const plain = (value: object) => { const prototype = Object.getPrototypeOf(value); return prototype === null || prototype === Object.prototype || prototype?.constructor?.name === "Object"; };

/** The long texts in what was sent, in the order they are come to, the same on both sides. */
function longTexts(value: unknown, found = new Map<string, number>()): Map<string, number> {
  if (typeof value === "string") { if (value.length > LONG && !found.has(value)) found.set(value, found.size); }
  else if (Array.isArray(value)) for (const item of value) longTexts(item, found);
  else if (value instanceof Map) for (const item of value.values()) longTexts(item, found);
  else if (value && typeof value === "object" && plain(value)) for (const item of Object.values(value)) longTexts(item, found);
  return found;
}

function replaced(value: unknown, text: (value: unknown) => unknown): unknown {
  const other = text(value);
  if (other !== value) return other;
  if (Array.isArray(value)) return value.map(item => replaced(item, text));
  if (value instanceof Map) return new Map([...value].map(([key, item]) => [key, replaced(item, text)]));
  if (value && typeof value === "object" && plain(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaced(item, text)]));
  return value;
}

const MARK = "\u0000sent:";
/** A result without the pictures that came with the request: each is named by its place in the request instead. */
export function withoutSent(value: unknown, args: unknown[]): unknown {
  const known = longTexts(args);
  return known.size ? replaced(value, item => typeof item === "string" && item.length > LONG && known.has(item) ? `${MARK}${known.get(item)}` : item) : value;
}
/** The result whole again, sharing the request's own pictures. */
export function withSent(value: unknown, args: unknown[]): unknown {
  const known = [...longTexts(args).keys()];
  return known.length ? replaced(value, item => typeof item === "string" && item.startsWith(MARK) ? known[Number(item.slice(MARK.length))] : item) : value;
}
