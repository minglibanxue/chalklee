import type { ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import type { PreparedImport } from "../../shared/conversion/types";
import { compileAutonomousDraft, type AutonomousDraft, type AutonomousFragment } from "./autonomous/state";
import { collectSourceRefs as collectRefs, referenceSourceEntries as sourceEntries, withOriginalParagraphs } from "./referenceDraft";
import { organizeRemainingReferences, settleCaptionedFigures, settleLeftLines, type RuleDoubt } from "./referenceFallback";

/** The questions the rules made, with the text of their lines. */
export function ruleQuestions(working: PreparedImport, made: AutonomousDraft) {
  const text = new Map(sourceEntries(working).map(entry => [entry.ref, entry.text]));
  return made.fragments.filter(fragment => fragment.key.startsWith("program_") && (fragment.blocks[0] as any)?.type === "question").map(fragment => {
    const question = fragment.blocks[0] as any;
    return { number: String(question.number), refs: collectRefs(fragment.blocks).map(ref => ({ ref, text: text.get(ref) ?? "" })) };
  });
}

/**
 * A question the rules made that the paper shows whole: parts printed "(1)" "(2)" the compiler did not divide, or options
 * printed on one line, stay in its stem. All its words are there, so the teacher is shown the question, and asks
 * ChalkLee AI to divide it there if it should be. Parts in its solution, with none in its stem, may be the question's
 * own, after a worked example read as a solution: a paper printed without answers would leave them out. Read from the
 * document as compiled, where parts in a stem are usually divided already.
 */
export const wholeQuestions = (working: PreparedImport, made: AutonomousDraft, document: ChalkLeeDocument): RuleDoubt[] => ruleQuestions(working, made).flatMap(question => {
  const shown = (document.content.content as any[]).filter(node => ["question", "questionGroup"].includes(node?.type) && String(node.attrs?.number?.label ?? "") === question.number);
  if (shown.length !== 1 || shown[0].type !== "question" || !question.refs.length) return [];
  const lines = (region: string): string[] => (shown[0].content ?? []).filter((child: any) => child?.type === region).flatMap((child: any) => (child.content ?? []).map((paragraph: any) => importText(paragraph)));
  const part = (line: string) => /^\s*(?:[（(]\s*\d{1,2}\s*[）)]|[⑴-⒇])/.test(line);
  const stem = lines("questionStem"), parts = stem.filter(part).length;
  const options = !(shown[0].content ?? []).some((child: any) => child?.type === "optionGroup") && stem.some(line => /(?:^|[\s（(])A\s*[.．、:：)）][\s\S]*?[\s（(]B\s*[.．、:：)）]/.test(line));
  const reason = parts >= 2 ? "小问没有分开，整道题写在了一起，请核对" : options ? "选项写在了题干里，没有分开，请核对"
    : !parts && lines("questionAnalysis").filter(part).length >= 2 ? "解析里有小问编号，请核对小问是否写进了解析" : undefined;
  return reason ? [{ number: question.number, ref: question.refs[0].ref, reason, whole: true }] : [];
});

/**
 * A whole original as the rules organize it before the model writes its structure: their items in the order of the paper,
 * and where they were not sure. `input` carries the rules; `working` is the original with any corrections.
 */
export function rulesReading(input: PreparedImport, working: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft): { items: AutonomousFragment[]; doubts: RuleDoubt[] } {
  const read = organizeRemainingReferences(input, template, draft);
  // Figures go by their captions in the rules' reading too, so that it does not tell the model otherwise.
  const made = settleCaptionedFigures(input, template, settleLeftLines(input, template, read.draft));
  let whole: RuleDoubt[] = [];
  try { whole = wholeQuestions(working, made, compileAutonomousDraft(input, template, withOriginalParagraphs(input, made), true).document); } catch { /* Nothing more to point out. */ }
  return { items: [...made.fragments].sort((a, b) => a.order - b.order), doubts: [...read.doubts, ...whole] };
}
