import { cropEraseMarks, eraseCropInk, importCropRect, inkComponentsAt, maskCropPrefix, type PixelPoint } from "./crop";
import { assertImportBox, type ImportBox } from "./transcript";

export function cropImportImage(dataUrl: string, box: ImportBox, prefixMask?: ImportBox, eraseInk?: PixelPoint[]): string {
  assertImportBox(box);
  const { image, size, rect } = importCropRect(dataUrl, box);
  let cropped = prefixMask ? maskCropPrefix(image.crop(rect), rect, importCropRect(dataUrl, prefixMask).rect) : image.crop(rect);
  if (eraseInk?.length) cropped = eraseCropInk(cropped, rect, cropEraseMarks(inkComponentsAt(image.toBitmap(), size, eraseInk), size, rect));
  // Do not upsample blurry source pixels and pretend they are new evidence.
  const cropSize = cropped.getSize();
  return (Math.max(cropSize.width, cropSize.height) > 1600 ? cropped.resize({ ...(cropSize.width >= cropSize.height ? { width: 1600 } : { height: 1600 }) }) : cropped).toDataURL();
}
