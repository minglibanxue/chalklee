import type { PDFDocumentProxy } from "pdfjs-dist";
import { pdfTextLayerThin } from "../../../shared/conversion/pdfPage";
import { pdfNativeGeometry } from "./pdfNativeText";

const SAMPLES = 6;

/**
 * Whether most of a PDF's pages are scans, judged as a conversion judges each page, from a few spread through it. A scan's
 * pages are read as pictures: by OCR where one is set up, otherwise one by one by the conversion model, which takes far longer.
 */
export async function mostlyScanned(pdf: Pick<PDFDocumentProxy, "numPages" | "getPage">, isLive: () => boolean = () => true): Promise<boolean | undefined> {
  const taken = Math.min(SAMPLES, pdf.numPages);
  const numbers = [...new Set(Array.from({ length: taken }, (_, at) => 1 + Math.floor((at + .5) * pdf.numPages / taken)))];
  let scans = 0;
  for (const number of numbers) {
    if (!isLive()) return undefined;
    const page = await pdf.getPage(number);
    const text = (await page.getTextContent()).items.map(item => "str" in item ? item.str : "").join("");
    // A scanner's own hidden text over the page's picture is no text to read from either.
    if (pdfTextLayerThin(text) || await pdfNativeGeometry(page).then(found => found.fullPageImage && found.invisibleText, () => false)) scans++;
  }
  return numbers.length ? scans * 2 > numbers.length : undefined;
}
