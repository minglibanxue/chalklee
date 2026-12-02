import type { PixelRect } from "./crop";
import type { InkShape, PageSize } from "./pageInk";

/** How far from a crop a part of its figure can be printed, as an axis's name is, and the least that is no speck, in parts of the page's height. */
const REACH = .03, SPECK = .006;
/** How far words can be from where OCR says they are, as on a page scanned askew. */
const ASKEW = .006;

/**
 * Whether something is printed right beside a crop that is in no figure and no words that were read. A cut through the
 * blank between an axis and its name goes through no stroke; what it leaves out is there to be seen. Specks and rules,
 * such as a table's, are left out of account.
 */
export function unreadBesideCrop(shapes: readonly InkShape[], crop: PixelRect, others: readonly PixelRect[], size: PageSize): boolean {
  const reach = size.height * REACH, askew = size.height * ASKEW, speck = size.height * SPECK;
  return shapes.some(shape => {
    const x = shape.x + shape.width / 2, y = shape.y + shape.height / 2;
    const inside = (rect: PixelRect, pad: number) => x >= rect.x - pad && x <= rect.x + rect.width + pad && y >= rect.y - pad && y <= rect.y + rect.height + pad;
    if (inside(crop, 0) || !inside(crop, reach) || shape.ink < 12 || Math.max(shape.width, shape.height) < speck) return false;
    if (Math.min(shape.width, shape.height) <= speck && Math.max(shape.width, shape.height) > size.height * .1) return false;
    return !others.some(rect => inside(rect, askew));
  });
}
