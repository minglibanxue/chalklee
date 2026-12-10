import type { PreparedImport } from "../../shared/conversion/types";
import { figureTextScale } from "../../shared/conversion/printedText";

/** Widest a figure is drawn larger to: the width figures are cut at most at. */
const WIDEST_PT = 420;

/**
 * Draws the pictures of converted content in proportion with the document's body text: by as much as the text is set
 * larger or smaller than its original printed it (see figureTextScale). `pageOf` names the page a picture was cut from or
 * printed on, none for a picture of a whole page or of no PDF page, which stays as it is; `sizeOf` its own size, for a
 * picture written without one.
 */
export function drawFiguresWithText(content: unknown, bodyPt: number, input: Pick<PreparedImport, "printedBodyPt">,
  pageOf: (assetId: string) => number | undefined, sizeOf: (assetId: string) => { widthPt: number; heightPt: number } | undefined): void {
  const printed = input.printedBodyPt;
  if (!printed) return;
  const visit = (node: any): void => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    if ((node.type === "image" || node.type === "imageInline") && typeof node.attrs?.assetId === "string") {
      const page = pageOf(node.attrs.assetId), scale = page === undefined ? 1 : figureTextScale(bodyPt, printed[page]);
      const own = scale === 1 ? undefined : sizeOf(node.attrs.assetId);
      const width = Number(node.attrs.widthPt) > 0 ? Number(node.attrs.widthPt) : own && own.widthPt > 0 ? Math.min(own.widthPt, WIDEST_PT) : undefined;
      if (scale !== 1 && width) {
        const height = Number(node.attrs.heightPt) > 0 ? Number(node.attrs.heightPt) : own && own.widthPt > 0 ? width * own.heightPt / own.widthPt : undefined;
        const drawn = Math.min(width * scale, Math.max(width, WIDEST_PT));
        node.attrs = { ...node.attrs, widthPt: Math.round(drawn * 100) / 100, ...(height ? { heightPt: Math.round(height * drawn / width * 100) / 100 } : {}) };
      }
    }
    if (node.content) visit(node.content);
  };
  visit(content);
}
