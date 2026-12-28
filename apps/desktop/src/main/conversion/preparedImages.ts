import type { PreparedImport } from "../../shared/conversion/types";

const VALID_ID = /^[a-z0-9_]+$/i;
const PNG = /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/;

/**
 * The same embedded PDF picture can be painted on many pages. Share its encoded bytes while
 * retaining each placement's own id and geometry. Full page renders still count individually.
 * Measure the input one unit at a time so checking a book never builds a second book-sized string.
 */
export function validatePreparedImages(input: PreparedImport, limit = 180 * 1024 * 1024): void {
  const pictures = new Map<string, string>();
  let remaining = limit;
  const count = (size: number) => {
    remaining -= size;
    if (remaining < 0) throw new Error("页面图像总量过大，请拆分文档后转换。");
  };
  count(JSON.stringify({ ...input, units: [] }).length + Math.max(0, input.units.length - 1));
  for (const unit of input.units) {
    if (!VALID_ID.test(unit.id)) throw new Error("原稿图像或分段格式无效。");
    const images = unit.images.map(image => {
      if (!VALID_ID.test(image.id) || typeof image.dataUrl !== "string") throw new Error("原稿图像或分段格式无效。");
      const embedded = unit.page && image.id !== unit.id && image.pageBounds;
      const shared = embedded ? pictures.get(image.dataUrl) : undefined;
      if (shared !== undefined) image.dataUrl = shared;
      else {
        // Valid base64 contains no characters JSON escapes. Count it separately from the metadata.
        count(image.dataUrl.length);
        if (!PNG.test(image.dataUrl)) throw new Error("原稿图像或分段格式无效。");
        if (embedded) pictures.set(image.dataUrl, image.dataUrl);
      }
      return { ...image, dataUrl: "" };
    });
    count(JSON.stringify({ ...unit, images }).length);
  }
}
