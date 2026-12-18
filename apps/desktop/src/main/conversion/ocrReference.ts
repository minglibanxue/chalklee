export type OcrBox = [number, number, number, number];
export interface OcrLayout { id: string; type: string; box: OcrBox; text?: string; /** Where each picture the text marks with U+FFFC is printed. */ pictures?: OcrBox[]; lines?: { text: string; box?: OcrBox }[] }
/** One recognized page in provider-neutral form; layout types follow PaddleOCR-VL's names. */
export interface OcrReference {
  [key: string]: unknown;
  unitId: string; provider: string; status: "unverified-reference";
  coordinateSystem: "whole-page-0..1000-[x,y,width,height]";
  layouts: OcrLayout[]; tables: unknown[];
  imageCandidates: { id: string; type: string; sourceImageId: string; box: OcrBox }[];
}

/** `account` marks problems with the key, access or balance, which every later page would hit as well. */
export class OcrError extends Error {
  constructor(message: string, readonly account = false) { super(message); }
}

export function pngSize(image: Buffer): { width: number; height: number } {
  if (image.length < 24 || image.readUInt32BE(0) !== 0x89504e47 || image.toString("ascii", 12, 16) !== "IHDR") throw new OcrError("页面图像无效。");
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

export interface PageRecognizer { recognize(png: string, fileName: string, signal: AbortSignal): Promise<OcrReference> }
