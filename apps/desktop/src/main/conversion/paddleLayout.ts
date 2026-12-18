import { OcrError } from "./ocrReference";
import type { StructuredBlock } from "./structuredOcr";

// Keep the original page geometry for crops and leave charts as pictures.
export const PADDLE_LAYOUT_OPTIONS = {
  useDocOrientationClassify: false, useDocUnwarping: false, useChartRecognition: false,
  visualize: false, prettifyMarkdown: false, returnMarkdownImages: false
};

/** Block names some versions use, under those the transcript reads; the rest already are PaddleOCR-VL's own. */
const TYPES: Record<string, string> = { formula: "display_formula", equation: "display_formula", vertical_text: "text", chart: "image" };

/** The one page of a PaddleOCR-VL result, with its blocks' corners in the page image's pixels. */
export function paddleBlocks(value: unknown, label: string): { blocks: StructuredBlock[]; size: { width: number; height: number } } {
  const pages = (value as any)?.result?.layoutParsingResults;
  if (!Array.isArray(pages) || pages.length !== 1) throw new OcrError(`${label}返回的页数与原稿不一致。`);
  const page = pages[0]?.prunedResult;
  const size = { width: Number(page?.width), height: Number(page?.height) };
  if (!(size.width > 0 && size.height > 0)) throw new OcrError(`${label}返回的页面尺寸无效。`);
  const items = page?.parsing_res_list;
  if (!Array.isArray(items)) throw new OcrError(`${label}没有返回带坐标的版面。`);
  return {
    blocks: items.map((item: any) => {
      const label = typeof item?.block_label === "string" ? item.block_label : undefined;
      return { type: label && (TYPES[label] ?? label), text: typeof item?.block_content === "string" ? item.block_content : "", box: item?.block_bbox };
    }),
    size
  };
}
