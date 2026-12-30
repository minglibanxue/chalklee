import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeArchiveAssetInput, ChalkLeeDocument } from "@chalklee/format";
import type { ImportImage, ImportUnit } from "../../shared/conversion/types";
import { conversionServiceProblem, isTransientImportFailure, serviceAnswered } from "../../shared/conversion/failure";
import { assertImportDocument } from "../../shared/conversion/importDocument";
import { keptPageHeading } from "../../shared/conversion/tasks";

export class ImportPageFailure extends Error {}

/** Service, configuration, cancellation and storage failures stop the run.
 * They are not evidence that a source page needs to become an image draft. */
export function pageFailure(error: unknown): never {
  if (!(error instanceof Error) || error instanceof TypeError || (error as NodeJS.ErrnoException).code || isTransientImportFailure(error.message)
    || serviceAnswered(error.message, "401|403|404") || conversionServiceProblem(error.message) || /unauthorized|forbidden|invalid.{0,15}(?:key|model)|api.?key|authentication|insufficient.{0,10}(?:quota|balance)|余额|鉴权|无权限/i.test(error.message)) throw error;
  throw new ImportPageFailure(error.message);
}

/**
 * The model service or its settings failed, not what the model read: the balance, the Key, the model, a timeout or a
 * dropped connection. Checking the same page again changes nothing, so it goes to the page's own failure handling.
 */
export const serviceFailure = (error: unknown) => error instanceof Error && (!!conversionServiceProblem(error.message) || isTransientImportFailure(error.message));

export const draftParagraph = (text: string, id = `node_${randomUUID()}`): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });

/** Preserve a fragment as source prose when its counterpart is across a failed
 * page. Do not invent missing question regions or attach answers across the gap. */
export function preserveImportFragment(node: ChalkLeeBlockNode): ChalkLeeBlockNode[] {
  if (node.type !== "question" && node.type !== "questionGroup") return [node];
  const result: ChalkLeeBlockNode[] = [draftParagraph(`${node.attrs.number.mode === "fixed" ? `第 ${node.attrs.number.label} 题` : "题目"}片段（待核对续页）`, node.attrs.id)];
  for (const region of node.content) {
    if (region.type === "optionGroup") {
      for (const option of region.content) result.push(draftParagraph(`${option.attrs.label}.`, option.attrs.id), ...option.content);
    } else if (region.type === "subQuestionList") result.push(...region.content.flatMap(child => child.type === "question" ? preserveImportFragment(child) : child.content));
    else if (region.type === "answerLines") result.push(region);
    else {
      if (region.type === "questionAnswer" || region.type === "questionAnalysis") result.push(draftParagraph(region.type === "questionAnswer" ? "答案" : "解析", region.attrs.id));
      result.push(...region.content);
    }
  }
  return result;
}

/**
 * In a document that isn't valid, takes apart each question that isn't, and keeps the others as questions; all are taken
 * apart only where that is not enough. The records of where the parts that are gone were printed go with them: one left
 * behind makes the whole document invalid.
 */
export function takeInvalidApart(document: ChalkLeeDocument): void {
  const { provenance } = document, blocks = document.content.content;
  type Blocks = typeof blocks;
  const anchorsOf = (content: Blocks) => {
    const ids = new Set<string>(), collect = (node: any): void => { if (node.attrs?.id) ids.add(node.attrs.id); node.content?.forEach(collect); };
    content.forEach(collect);
    return provenance?.anchors?.filter(anchor => ids.has(anchor.nodeId));
  };
  const valid = (content: Blocks, anchors = provenance?.anchors) => {
    try { assertImportDocument({ ...document, content: { ...document.content, content }, ...(provenance ? { provenance: { ...provenance, anchors } } : {}) }); return true; }
    catch { return false; }
  };
  if (valid(blocks)) return;
  const kept = blocks.flatMap(block => valid([block], []) ? [block] : preserveImportFragment(block));
  const content = valid(kept, anchorsOf(kept)) ? kept : blocks.flatMap(preserveImportFragment);
  document.content.content = content;
  if (provenance?.anchors) provenance.anchors = anchorsOf(content);
}

export function preserveImportPage(unit: ImportUnit, image: ImportImage): { blocks: ChalkLeeBlockNode[]; asset: ChalkLeeArchiveAssetInput; nodeId: string } {
  const assetId = `${unit.id}_unconverted_source`, nodeId = `${assetId}_heading`;
  const scale = Math.min(420 / image.widthPt, 540 / image.heightPt, 1);
  return {
    nodeId,
    blocks: [
      { type: "heading", attrs: { id: nodeId, level: 3 }, content: [{ type: "text", text: keptPageHeading(unit.page) }] },
      draftParagraph("本页还没转好，已保留原稿图像；继续转换后可编辑。", `${assetId}_notice`),
      { type: "image", attrs: { id: `${assetId}_image`, assetId, widthPt: image.widthPt * scale, heightPt: image.heightPt * scale, alt: `第 ${unit.page} 页未完成转换的原稿` } }
    ],
    asset: { id: assetId, path: `assets/${assetId}.png`, mediaType: "image/png", data: Buffer.from(image.dataUrl.split(",")[1], "base64") }
  };
}
