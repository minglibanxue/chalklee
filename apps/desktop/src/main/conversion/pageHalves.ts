import { nativeImage } from "electron";
import type { ImportImage } from "../../shared/conversion/types";

const SHARE = .54;

/** A page's top and bottom as pictures, each a little more than half; undefined for a picture that cannot be read. */
export function pageHalfImages(page: ImportImage): ImportImage[] | undefined {
  const picture = nativeImage.createFromDataURL(page.dataUrl), { width, height } = picture.getSize();
  if (!width || !height) return undefined;
  const tall = Math.round(height * SHARE);
  return [0, height - tall].map((y, at) => ({ id: `${page.id}_${at ? "bottom" : "top"}`, dataUrl: picture.crop({ x: 0, y, width, height: tall }).toDataURL(),
    widthPt: page.widthPt, heightPt: page.heightPt * tall / height }));
}
