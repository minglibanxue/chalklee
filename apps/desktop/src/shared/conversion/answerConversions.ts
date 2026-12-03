import type { WorkspaceFileNode } from "../contracts";
import { answerFilePairOf, answerFilePairs, holdsPaperAndAnswers, isAnswerFileName, sameKindOfOriginal } from "./answerFiles";

/** One conversion: an original, or a paper with its answer file after it, into the paper's ChalkLee when it has one. */
export interface ConversionItem { file: WorkspaceFileNode; joined?: WorkspaceFileNode; into?: string }

const folderOf = (file: Pick<WorkspaceFileNode, "path">) => file.path.slice(0, Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\")));
const converted = (file: WorkspaceFileNode) => !!(file.convertedTo?.length || file.earlierConversions?.length);
/** A paper's own ChalkLee, which its answer file converted later goes into as a new version. */
const ownChalkLee = (paper: WorkspaceFileNode) => paper.convertedTo?.length === 1 && !paper.partConversion ? paper.convertedTo[0] : undefined;

/**
 * What converting `file` takes. A paper goes with its answer file beside it; an answer file goes after its paper, into
 * the paper's ChalkLee when it was converted before. A PDF converted in parts, or one already converting, goes alone.
 */
export function conversionItemFor(file: WorkspaceFileNode, files: readonly WorkspaceFileNode[], busy: ReadonlySet<string> = new Set()): ConversionItem {
  const pair = answerFilePairOf(file, files.filter(item => folderOf(item) === folderOf(file)));
  if (!pair || busy.has(pair.paper.path) || busy.has(pair.answers.path) || pair.paper.partConversion) return { file };
  if (file.path === pair.paper.path) return { file, joined: pair.answers };
  if (!converted(pair.paper)) return { file: pair.paper, joined: file };
  const into = ownChalkLee(pair.paper);
  return into ? { file: pair.paper, joined: file, into } : { file };
}

/**
 * The conversions of a batch: each paper together with its answer file, and an answer file without its paper into the
 * paper's ChalkLee converted before, as each would go by itself; every other original by itself.
 */
export function conversionItems(chosen: readonly WorkspaceFileNode[], files: readonly WorkspaceFileNode[], busy: ReadonlySet<string> = new Set()): ConversionItem[] {
  const pairs = answerFilePairs(chosen);
  // Two originals picked together, side by side and of one kind, one of them answers by its name and the other a paper,
  // are the paper and its answers however else they are named, as 数学.pdf and 参考答案.pdf.
  if (!pairs.size && chosen.length === 2) {
    const answer = chosen.find(file => isAnswerFileName(file.name)), paper = chosen.find(file => !isAnswerFileName(file.name) && !holdsPaperAndAnswers(file.name));
    // An answer file whose own paper is beside it by name goes with that one.
    const named = answer && answerFilePairOf(answer, files.filter(item => folderOf(item) === folderOf(answer)));
    if (answer && paper && !named && folderOf(answer) === folderOf(paper) && sameKindOfOriginal(answer.extension, paper.extension)) pairs.set(paper.path, answer);
  }
  const answers = new Set([...pairs.values()].map(file => file.path)), picked = new Set(chosen.map(file => file.path));
  const byFolder = new Map<string, WorkspaceFileNode[]>();
  for (const file of files) byFolder.set(folderOf(file), [...byFolder.get(folderOf(file)) ?? [], file]);
  return chosen.flatMap((file): ConversionItem[] => {
    if (answers.has(file.path)) return [];
    const joined = pairs.get(file.path);
    if (joined) return [{ file, joined }];
    const item = conversionItemFor(file, byFolder.get(folderOf(file)) ?? [], busy);
    if (!item.joined) return [{ file }];
    // A paper takes its answer file left out of the batch along; an answer file goes into its paper's ChalkLee.
    if (item.file.path === file.path) return [picked.has(item.joined.path) ? { file } : item];
    return [item.into && !picked.has(item.file.path) ? item : { file }];
  });
}
