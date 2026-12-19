import type { ChalkLeeBlockNode, ChalkLeeDocument } from "@chalklee/format";
import { questionPaperCourse } from "../../shared/questionBank/search";
import type { ImportCredentials } from "../conversion/model";
import { placeConversionTags, tagConvertedQuestions } from "../conversion/tagging";

/**
 * Types, rates and tags questions about to go into a paper as a converted paper's are, from their text alone. The rest
 * of the paper stays out of it; only its course is taken from there where it names one.
 */
export async function settleRecognizedQuestions(root: string, nodes: ChalkLeeBlockNode[], paper: ChalkLeeDocument, relativePath: string, credentials: ImportCredentials, signal: AbortSignal) {
  const course = questionPaperCourse(paper, relativePath);
  const own: ChalkLeeDocument = {
    ...paper, metadata: { ...structuredClone(paper.metadata), ...(course ? { subject: course.id } : {}) },
    // The very nodes, which the tagging fills in.
    content: { ...paper.content, content: nodes }
  };
  const tagging = await tagConvertedQuestions(root, own, relativePath, credentials, signal);
  if (tagging) await placeConversionTags(root, tagging).catch(error => console.warn("[tags] 整理知识点分组失败", error));
}
