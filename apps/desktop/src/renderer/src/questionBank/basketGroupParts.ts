import type { ChalkLeeDocument } from "@chalklee/format";
import { mergeQuestionGroupParts, type PartNode } from "../../../shared/questionBank/groupPart";
import type { BasketInsertionPart } from "../../../shared/questionBank/questionCopy";
import type { QuestionBasketItem, QuestionSnapshot } from "../../../shared/questionBank/search";

/** Several subquestions of one group read by themselves, as one group holding them all. */
function joined(snapshots: readonly QuestionSnapshot[]): QuestionSnapshot {
  const [first] = snapshots;
  if (snapshots.length === 1) return first;
  const node = mergeQuestionGroupParts(snapshots.map(snapshot => snapshot.node as PartNode)) as QuestionSnapshot["node"];
  const assets = [...new Map(snapshots.flatMap(snapshot => snapshot.assets).map(asset => [asset.id, asset])).values()];
  const document = first.document && { ...first.document, content: { ...first.document.content, content: [node] } } as ChalkLeeDocument;
  return { ...first, node, assets, ...(document ? { document } : {}) };
}

/**
 * What goes into a document for basket items read in order: subquestions of one group taken by themselves one after
 * another go in as that group once, holding them in the basket's order, as a teacher taking 1(2) and 1(4) of
 * 选一选 wants one 选一选 with both rather than the instruction twice.
 */
export function joinBasketGroupParts(read: ReadonlyArray<{ item: QuestionBasketItem; part: BasketInsertionPart }>): BasketInsertionPart[] {
  const runs: Array<{ key: string | null; parts: BasketInsertionPart[] }> = [];
  for (const { item, part } of read) {
    const key = part.kind === "question" && item.groupId ? `${part.snapshot.location.path}\u0000${item.groupId}` : null;
    const last = runs[runs.length - 1];
    if (key && last?.key === key) last.parts.push(part);
    else runs.push({ key, parts: [part] });
  }
  return runs.map(run => run.key
    ? { kind: "question" as const, snapshot: joined(run.parts.map(part => part.snapshot as QuestionSnapshot)) }
    : run.parts[0]);
}
