import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PDF_DECODERS } from "./pdfDecoders";

const require = createRequire(import.meta.url);

describe("PDF_DECODERS", () => {
  it("serves the character maps of Chinese PDFs that leave their fonts unembedded", async () => {
    const reader = new PDF_DECODERS.CMapReaderFactory();
    for (const name of ["UniGB-UCS2-H", "GBK-EUC-H", "Adobe-GB1-UCS2"]) {
      const { cMapData, isCompressed } = await reader.fetch({ name });
      expect(isCompressed).toBe(true);
      expect(cMapData).toEqual(new Uint8Array(readFileSync(require.resolve(`pdfjs-dist/cmaps/${name}.bcmap`))));
    }
  });
});
