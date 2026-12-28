import type { ConversionWorkName } from "./conversionWork";
import type { CropPlace } from "./sharpFigures";

export const WORK_READY = "conversion-work:ready", WORK_RUN = "conversion-work:run", WORK_REPLY = "conversion-work:reply";
export interface WorkRequest { id: number; name: ConversionWorkName; args: unknown[]; keptPngs?: string[] }
export interface WorkReply { id: number; value?: unknown; error?: { name: string; message: string }; crops?: CropPlace[]; keptPngs?: string[] }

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

// Keep the branches that have no substitutions. Materializing every node of
// a long paper a second time would hold up other windows on receipt.
function replaced(value: unknown, text: (value: string) => unknown): unknown {
  if (typeof value === "string") return text(value);
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    let copy: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const next = replaced(value[i], text);
      if (next !== value[i]) (copy ??= value.slice())[i] = next;
    }
    return copy ?? value;
  }
  if (value instanceof Map) {
    let copy: Map<unknown, unknown> | undefined;
    for (const [key, item] of value) {
      const next = replaced(item, text);
      if (next !== item) (copy ??= new Map(value)).set(key, next);
    }
    return copy ?? value;
  }
  if (!plain(value)) return value;
  const record = value as Record<string, unknown>;
  let copy: Record<string, unknown> | undefined;
  for (const key of Object.keys(record)) {
    const next = replaced(record[key], text);
    if (next !== record[key]) (copy ??= { ...record })[key] = next;
  }
  return copy ?? value;
}

const MARK = "\u0000sent:";
/** A result without the pictures that came with the request: each is named by its place in the request instead. */
export function withoutSent(value: unknown, args: unknown[]): unknown {
  const known = longTexts(args);
  if (!known.size) return value;
  return replaced(value, item => {
    const index = item.length > LONG ? known.get(item) : undefined;
    if (index !== undefined) return MARK + index;
    // The paper itself can contain text beginning with the reference marker.
    return item.startsWith(MARK) ? MARK + item : item;
  });
}
/** The result whole again, sharing the request's own pictures. */
export function withSent(value: unknown, args: unknown[]): unknown {
  const known = [...longTexts(args).keys()];
  if (!known.length) return value;
  return replaced(value, item => {
    if (!item.startsWith(MARK)) return item;
    const ref = item.slice(MARK.length);
    return ref.startsWith(MARK) ? ref : known[Number(ref)];
  });
}
