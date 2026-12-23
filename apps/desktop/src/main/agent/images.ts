import { randomUUID } from "node:crypto";
import type { ChalkLeeArchiveAssetInput } from "@chalklee/format";
import { nativeImage } from "electron";
import { clearPictureBackground, whitenPictureBackground } from "../../shared/document/pictureBackground";
import { importCropRect } from "../conversion/crop";

/** Where an agent's picture comes from: a picture sent in the conversation, a page of a PDF in the workspace, or an image file. */
export interface AgentImageSources {
  attachment?(index: number): { data: string; mimeType: string } | undefined;
  page(path: string, page: number): Promise<string>;
  /** A PNG or JPEG file, as a data URL. */
  file(path: string): Promise<string>;
}

/** Image files a picture may be taken from whole; other kinds are pages of an original. */
export const AGENT_IMAGE_FILE = /\.(png|jpe?g)$/i;

/** Widest a picture goes in by default, as when pasted: body text, and inside an option. */
const MAX_WIDTH_PT = 300, MAX_OPTION_WIDTH_PT = 100;
/** Screenshots are usually taken on a 2× screen: two pixels per CSS pixel, at 0.75pt each. */
const SCREENSHOT_PT_PER_PIXEL = 0.375;
/** A rendered PDF page is taken as A4 wide when sizing a crop from it. */
const PAGE_WIDTH_PT = 595.28;

const isSourced = (value: Record<string, unknown>) => value.type === "image" && !value.attrs && (value.attachment !== undefined || value.path !== undefined);

/**
 * Replaces pictures named by source ({type:"image", attachment:2}, {type:"image", path:"期中.pdf", page:3} or {type:"image", path:"图.png"}, optional crop
 * [x,y,width,height] in 0–1000 of the source) with the paper's own image nodes, returning the cropped PNGs as new assets.
 */
export async function resolveAgentImages<T>(value: T, sources: AgentImageSources): Promise<{ value: T; assets: ChalkLeeArchiveAssetInput[] }> {
  const assets: ChalkLeeArchiveAssetInput[] = [];
  const visit = async (node: unknown, inOption: boolean): Promise<unknown> => {
    if (Array.isArray(node)) return Promise.all(node.map(item => visit(item, inOption)));
    if (!node || typeof node !== "object") return node;
    const item = node as Record<string, unknown>;
    if (isSourced(item)) return picture(item, inOption);
    const entries = await Promise.all(Object.entries(item).map(async ([key, child]) => [key, await visit(child, inOption || key === "options")] as const));
    return Object.fromEntries(entries);
  };
  const picture = async (item: Record<string, unknown>, inOption: boolean) => {
    let dataUrl: string, ptPerPixel: number | undefined;
    if (item.attachment !== undefined) {
      const index = Number(item.attachment);
      const image = Number.isInteger(index) && index > 0 ? sources.attachment?.(index) : undefined;
      if (!image) throw new Error(`找不到图片 ${String(item.attachment)}：请用消息“附带图片”中的编号。`);
      dataUrl = `data:${image.mimeType};base64,${image.data}`;
      ptPerPixel = SCREENSHOT_PT_PER_PIXEL;
    } else if (typeof item.path === "string" && AGENT_IMAGE_FILE.test(item.path) && item.page === undefined) {
      dataUrl = await sources.file(item.path);
      ptPerPixel = SCREENSHOT_PT_PER_PIXEL;
    } else {
      const page = Number(item.page);
      if (typeof item.path !== "string" || !Number.isInteger(page) || page < 1) throw new Error("原稿中的图片需要 path（工作区中的 PDF）和 page（从 1 开始的页码）；图片文件只支持 PNG 和 JPG。");
      dataUrl = await sources.page(item.path, page);
    }
    const crop = item.crop ?? [0, 0, 1000, 1000];
    if (!Array.isArray(crop) || crop.length !== 4 || crop.some(value => !Number.isFinite(value))) throw new Error("crop 应为 [x, y, width, height]，按原图 0–1000 计算。");
    const [x, y, width, height] = crop as number[];
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1001 || y + height > 1001) throw new Error("crop 超出了原图范围。");
    const { image, size, rect } = importCropRect(dataUrl, [x, y, width, height]);
    const id = `agent_image_${randomUUID().slice(0, 8)}`;
    assets.push({ id, path: `assets/${id}.png`, mediaType: "image/png", data: image.crop(rect).toPNG() });
    const natural = ptPerPixel ? rect.width * ptPerPixel : PAGE_WIDTH_PT * rect.width / size.width;
    const requested = Number(item.widthPt);
    const widthPt = Math.round(Number.isFinite(requested) && requested > 0 ? Math.min(requested, 520) : Math.min(natural, inOption ? MAX_OPTION_WIDTH_PT : MAX_WIDTH_PT));
    return { type: "image", attrs: { id: `node_${randomUUID()}`, assetId: id, widthPt, heightPt: Math.round(widthPt * rect.height / rect.width), alt: typeof item.alt === "string" && item.alt.trim() ? item.alt.trim().slice(0, 200) : "图片" } };
  };
  return { value: await visit(value, false) as T, assets };
}

/** The picture as a PNG without its white background, or laid on white again; null when there is nothing to change. */
export function agentPictureBackground(data: Uint8Array, to: "clear" | "white"): Uint8Array | null {
  const image = nativeImage.createFromBuffer(Buffer.from(data)), { width, height } = image.getSize();
  if (!width || !height) return null;
  // Bitmaps here are BGRA with the alpha multiplied in.
  const bitmap = image.toBitmap(), pixels = new Uint8ClampedArray(bitmap.length);
  for (let at = 0; at < bitmap.length; at += 4) {
    const alpha = bitmap[at + 3], scale = alpha ? 255 / alpha : 0;
    pixels[at] = bitmap[at + 2] * scale; pixels[at + 1] = bitmap[at + 1] * scale; pixels[at + 2] = bitmap[at] * scale; pixels[at + 3] = alpha;
  }
  const changed = to === "clear" ? clearPictureBackground(pixels, width, height) : whitenPictureBackground(pixels, width, height);
  if (!changed) return null;
  for (let at = 0; at < bitmap.length; at += 4) {
    const scale = changed[at + 3] / 255;
    bitmap[at] = Math.round(changed[at + 2] * scale); bitmap[at + 1] = Math.round(changed[at + 1] * scale); bitmap[at + 2] = Math.round(changed[at] * scale); bitmap[at + 3] = changed[at + 3];
  }
  return new Uint8Array(nativeImage.createFromBitmap(bitmap, { width, height }).toPNG());
}

/** Tallest a pair of pages side by side is made; the model is sent pictures at most 2000 pixels on a side. */
const MAX_PAIR_HEIGHT = 1600;
/** White between the two pages, with a grey rule down its middle. */
const PAIR_GAP = 32, PAIR_RULE = 2;

/** The reference on the left and the page on the right, at one height on white, as a JPEG data URL a model compares at a glance. */
export function picturesSideBySide(reference: string, page: string): string {
  const pictures = [reference, page].map(dataUrl => nativeImage.createFromDataURL(dataUrl));
  if (pictures.some(picture => picture.isEmpty())) throw new Error("参考图片无法读取。");
  const height = Math.min(MAX_PAIR_HEIGHT, pictures[1].getSize().height);
  const scaled = pictures.map(picture => picture.getSize().height === height ? picture : picture.resize({ height, quality: "best" }));
  const [leftWidth, rightWidth] = scaled.map(picture => picture.getSize().width), width = leftWidth + PAIR_GAP + rightWidth;
  const out = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) out.fill(200, (y * width + leftWidth + (PAIR_GAP - PAIR_RULE) / 2) * 4, (y * width + leftWidth + (PAIR_GAP + PAIR_RULE) / 2) * 4);
  scaled.forEach((picture, index) => {
    const bitmap = picture.toBitmap(), size = picture.getSize(), left = index ? leftWidth + PAIR_GAP : 0;
    for (let y = 0; y < Math.min(size.height, height); y++) for (let x = 0; x < size.width; x++) {
      // Colours come with their alpha multiplied in: what shows through is white.
      const from = (y * size.width + x) * 4, to = (y * width + left + x) * 4, white = 255 - bitmap[from + 3];
      out[to] = bitmap[from] + white; out[to + 1] = bitmap[from + 1] + white; out[to + 2] = bitmap[from + 2] + white; out[to + 3] = 255;
    }
  });
  return `data:image/jpeg;base64,${nativeImage.createFromBitmap(out, { width, height }).toJPEG(90).toString("base64")}`;
}

/** Whether the content names any picture to resolve, so plain edits skip the work. */
export function hasAgentImages(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasAgentImages);
  if (!value || typeof value !== "object") return false;
  return isSourced(value as Record<string, unknown>) || Object.values(value).some(hasAgentImages);
}
