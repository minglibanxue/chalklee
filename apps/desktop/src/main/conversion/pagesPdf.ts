import { promisify } from "node:util";
import { deflate } from "node:zlib";

const compress = promisify(deflate) as (data: Buffer, options: { level: number }) => Promise<Buffer>;

/** A page's pixels as Electron gives them, four bytes each with blue first, and its printed size. */
export interface PdfPageImage { pixels: Uint8Array; width: number; height: number; widthPt: number; heightPt: number }

/** Whether a page is black and white or grey all over, as most scanned books are. */
function isGrey(pixels: Uint8Array): boolean {
  let coloured = 0;
  for (let at = 0; at < pixels.length; at += 44) {
    if (Math.max(pixels[at], pixels[at + 1], pixels[at + 2]) - Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) > 24 && ++coloured > pixels.length / 44 * .0005) return false;
  }
  return true;
}

/** A page's samples as a PDF has them. Once they are made, nothing holds the page's pixels any more. */
function samplesOf({ pixels, ...page }: PdfPageImage) {
  const grey = isGrey(pixels), samples = Buffer.alloc(page.width * page.height * (grey ? 1 : 3));
  for (let at = 0, to = 0; to < samples.length; at += 4) {
    if (grey) samples[to++] = pixels[at + 1];
    else { samples[to++] = pixels[at + 2]; samples[to++] = pixels[at + 1]; samples[to++] = pixels[at]; }
  }
  return { ...page, grey, samples };
}

/**
 * A PDF with one image to a page and nothing else, for a service that reads a whole file in one go. Nothing in the
 * images is lost, and every page keeps its shape, so a place read on it is the same place on the image. A page's
 * pixels are asked for only when its turn comes: those of twenty pages are 180 MB, and several files are made side by
 * side. They are packed outside the main process's own work, which goes on in between.
 */
export async function pagesPdf(pageCount: number, pageAt: (index: number) => PdfPageImage): Promise<Buffer> {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")], offsets: number[] = [];
  let length = parts[0].length;
  const write = (data: Buffer) => { parts.push(data); length += data.length; };
  const object = (id: number, dictionary: string, stream?: Buffer) => {
    offsets[id] = length;
    write(Buffer.from(`${id} 0 obj\n${stream ? dictionary.replace(/>>$/, `/Length ${stream.length}>>\nstream\n`) : dictionary}`, "latin1"));
    if (stream) write(Buffer.concat([stream, Buffer.from("\nendstream")]));
    write(Buffer.from("\nendobj\n"));
  };
  const size = (value: number) => String(Math.round(value * 100) / 100);
  object(1, "<</Type/Catalog/Pages 2 0 R>>");
  object(2, `<</Type/Pages/Count ${pageCount}/Kids[${Array.from({ length: pageCount }, (_, index) => `${3 + index * 3} 0 R`).join(" ")}]>>`);
  for (let index = 0; index < pageCount; index++) {
    const page = 3 + index * 3, { samples, grey, width, height, widthPt, heightPt } = samplesOf(pageAt(index));
    const drawing = Buffer.from(`q ${size(widthPt)} 0 0 ${size(heightPt)} 0 0 cm /I Do Q`);
    object(page, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${size(widthPt)} ${size(heightPt)}]/Resources<</XObject<</I ${page + 2} 0 R>>>>/Contents ${page + 1} 0 R>>`);
    object(page + 1, "<<>>", drawing);
    object(page + 2, `<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/${grey ? "DeviceGray" : "DeviceRGB"}/BitsPerComponent 8/Filter/FlateDecode>>`, await compress(samples, { level: 6 }));
  }
  const table = length, count = offsets.length;
  write(Buffer.from(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${count}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`));
  return Buffer.concat(parts);
}
