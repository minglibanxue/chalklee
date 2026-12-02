import type { PixelRect } from "./crop";
import { centredIn, type InkShape, type PageSize } from "./pageInk";
import { printedSigns } from "./printedSigns";

const right = (rect: PixelRect) => rect.x + rect.width, bottom = (rect: PixelRect) => rect.y + rect.height;
const around = (rects: readonly PixelRect[]): PixelRect => {
  const x = Math.min(...rects.map(rect => rect.x)), y = Math.min(...rects.map(rect => rect.y));
  return { x, y, width: Math.max(...rects.map(right)) - x, height: Math.max(...rects.map(bottom)) - y };
};

/**
 * A crop of a sum in columns, with the rows printed over it that it was cut off from. No sum starts with a rule or with
 * the sign before its last number: the row over a rule starts with that sign, and over that row is another number. Each
 * row ends where the sum does, and is no part of a line of words. Anything else is given back as it is.
 */
export function wholeSum(crop: PixelRect, shapes: readonly InkShape[], type: number, pixels: Uint8Array, size: PageSize): PixelRect {
  const isRule = (shape: InkShape) => shape.width >= type * 2 && Math.min(shape.height, shape.thickest ?? shape.height) <= Math.max(5, type * .25) && shape.height <= type * .6;
  const isGlyph = (shape: InkShape) => shape.height >= type * .5 && shape.height <= type * 1.5 && shape.width <= type * 1.6;
  const signed = (row: PixelRect) => {
    const sign = printedSigns(shapes, { x: row.x - 2, y: row.y - 2, width: row.width + 4, height: row.height + 4 }, type, pixels, size).sort((a, b) => a.rect.x - b.rect.x)[0];
    return !!sign && "+-×".includes(sign.sign) && sign.rect.x <= row.x + type * .4;
  };
  /** The shapes level with the lowest of these, and what they take up. */
  const rowOf = (items: readonly InkShape[], first: "top" | "bottom") => {
    const anchor = items.filter(isGlyph).sort((a, b) => first === "top" ? a.y - b.y : bottom(b) - bottom(a))[0];
    return anchor && around(items.filter(shape => shape.y + shape.height / 2 > anchor.y && shape.y + shape.height / 2 < bottom(anchor)));
  };
  const inside = shapes.filter(shape => centredIn(shape, crop, 2));
  const rules = inside.filter(isRule).sort((a, b) => a.y - b.y), rule = rules[0], top = rowOf(inside, "top");
  if (!rule) return crop;
  // A sum has a row right under its rule, perhaps of small stars for digits to find; a drawing's sides are no rules of their own.
  const under = inside.some(shape => shape.height >= type * .3 && shape.height <= type * 1.5 && shape.width <= type * 1.6 && shape.y > rule.y && shape.y < bottom(rule) + type * 1.4 && shape.x > rule.x - type && right(shape) < right(rule) + type);
  const operand = top && top.y < rule.y ? top : undefined;
  if (!under || operand && (rule.y - bottom(operand) > type * 1.6 || !signed(operand))) return crop;
  let whole = crop, wantsSign = !operand, edge = operand ? operand.y : rule.y;
  const end = right(operand ?? rule), from = Math.min(rule.x, operand?.x ?? rule.x) - type * .6;
  for (let row = 0; row < 4; row++) {
    const over = shapes.filter(shape => (isGlyph(shape) || shape.width >= type * .35 && shape.width <= type * 1.3 && shape.height <= type * .3)
      && bottom(shape) <= edge + 3 && bottom(shape) >= edge - type * 1.8 && shape.x >= from && right(shape) <= end + type * .7);
    const next = rowOf(over, "bottom");
    if (!next || edge - bottom(next) > type * 1.6 || Math.abs(end - right(next)) > type * .7) return crop;
    const runsOn = shapes.some(shape => isGlyph(shape) && shape.y + shape.height / 2 > next.y && shape.y + shape.height / 2 < bottom(next)
      && (right(shape) <= next.x && next.x - right(shape) < type || shape.x >= right(next) && shape.x - right(next) < type));
    const sign = signed(next);
    if (runsOn || wantsSign && !sign) return crop;
    whole = around([whole, { x: next.x - 3, y: next.y - 3, width: next.width + 6, height: next.height + 6 }]);
    if (!sign) return whole;
    wantsSign = false;
    edge = next.y;
  }
  return crop;
}

/** The places of drawn things with their sums whole: one that takes in rows of another is one sum with it. */
export function wholeSums(places: readonly PixelRect[], shapes: readonly InkShape[], type: number, pixels: Uint8Array, size: PageSize): PixelRect[] {
  const found = [...places];
  for (const place of places) {
    const whole = wholeSum(place, shapes, type, pixels, size), at = found.indexOf(place);
    if (whole === place || at < 0) continue;
    const meets = (other: PixelRect) => Math.min(bottom(whole), bottom(other)) - Math.max(whole.y, other.y) >= type * .5
      && Math.min(right(whole), right(other)) - Math.max(whole.x, other.x) >= Math.min(whole.width, other.width) * .5;
    const joined = found.filter((other, index) => index !== at && meets(other));
    found[at] = around([whole, ...joined]);
    for (const other of joined) found.splice(found.indexOf(other), 1);
  }
  return found;
}
