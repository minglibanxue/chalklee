import type { WorkspaceFileNode } from "../contracts";
import { answerGroups, folderOf, holdsPaperAndAnswers, isAnswerFileName, sameKindOfOriginal, type AnswerGroup } from "./answerFiles";

export interface ConversionItem { file: WorkspaceFileNode; joined?: WorkspaceFileNode[]; into?: string }

const converted = (file: WorkspaceFileNode) => !!(file.convertedTo?.length || file.earlierConversions?.length);

function groupedItem(file: WorkspaceFileNode, group: AnswerGroup<WorkspaceFileNode> | undefined, busy: ReadonlySet<string>): ConversionItem {
  if (!group) return { file };
  const { paper, answers } = group;
  if ([paper, ...answers].some(item => busy.has(item.path) || item.partConversion || item.noConversion)) return { file };
  if (file.path === paper.path || !converted(paper)) return { file: paper, joined: answers };
  return paper.convertedTo?.length === 1 ? { file: paper, joined: answers, into: paper.convertedTo[0] } : { file };
}

export function conversionItemFor(file: WorkspaceFileNode, files: readonly WorkspaceFileNode[], busy: ReadonlySet<string> = new Set()): ConversionItem {
  const siblings = files.filter(item => folderOf(item) === folderOf(file));
  if (!siblings.some(item => item.path === file.path)) siblings.push(file);
  return groupedItem(file, answerGroups(siblings).get(file.path), busy);
}

/** Convert a group once, even if its answer file came first in the selection. */
export function conversionItems(chosen: readonly WorkspaceFileNode[], files: readonly WorkspaceFileNode[], busy: ReadonlySet<string> = new Set()): ConversionItem[] {
  const folders = new Set(chosen.map(folderOf));
  const all = new Map(files.filter(file => folders.has(folderOf(file))).map(file => [file.path, file]));
  for (const file of chosen) if (!all.has(file.path)) all.set(file.path, file);
  const groups = answerGroups([...all.values()]);
  // Two originals explicitly picked together can have different names. Never override a manual choice.
  if (chosen.length === 2 && chosen.every(file => !groups.has(file.path) && !all.get(file.path)?.answerPaths && !file.partConversion && !busy.has(file.path))) {
    const answer = chosen.find(file => isAnswerFileName(file.name)), paper = chosen.find(file => !isAnswerFileName(file.name) && !holdsPaperAndAnswers(file.name));
    if (answer && paper && folderOf(answer) === folderOf(paper) && sameKindOfOriginal(answer.extension, paper.extension)) return [{ file: paper, joined: [answer] }];
  }
  const picked = new Set(chosen.map(file => file.path)), included = new Set<string>();
  const result: ConversionItem[] = [];
  for (const file of chosen) {
    const item = groupedItem(file, groups.get(file.path), busy);
    if (item.file.path !== file.path && !item.into && !picked.has(item.file.path)) {
      result.push({ file });
    } else if (!included.has(item.file.path)) {
      included.add(item.file.path);
      result.push(item);
    }
  }
  return result;
}
