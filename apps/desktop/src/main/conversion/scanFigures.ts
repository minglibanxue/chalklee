import { nativeImage } from "electron";
import { placeChoiceRows } from "./choiceRows";
import { blocksAstray, MOST_ASTRAY } from "./inlineDrawings";
import type { OcrReference } from "./ocrReference";
import { pageInkShapes, sparseTypeHeight } from "./pageInk";
import { withPlainInk } from "./paleInk";
import { placeTableDrawings } from "./tableDrawings";
import { withWholeFigures } from "./wholeFigures";

/**
 * A scanned page's recognition with its pictures placed by the page's own print: a drawing its box cuts through made
 * whole, the pictures in a ruled table's empty cells found, and a row of choices parted from the letters under them.
 * Nothing more is asked of OCR. A page whose words are not where they were read says nothing of its pictures either,
 * and stays as it was read.
 */
export function placeScanFigures(recognition: OcrReference, dataUrl: string): OcrReference {
  const image = nativeImage.createFromDataURL(dataUrl), size = image.getSize();
  if (!size.width || !size.height) return recognition;
  const pixels = withPlainInk(image.toBitmap(), size), shapes = pageInkShapes(pixels, size), type = sparseTypeHeight(shapes, recognition.layouts, size);
  if (!type || blocksAstray(recognition.layouts, shapes, size, pixels) > MOST_ASTRAY) return recognition;
  const whole = { ...recognition, layouts: withWholeFigures(recognition.layouts, shapes, size, type) };
  const tabled = placeTableDrawings(whole, pixels, shapes, size, type).recognition;
  return { ...tabled, layouts: placeChoiceRows(tabled.layouts, shapes, size, type) };
}
