import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { createContext, useContext } from "react";
import type { AssistantSelection, AssistantSourceFrame } from "../../../shared/agent/assistant";
import type { PictureQuestionsResult } from "../../../shared/recognize/pictureQuestions";
import type { SourceFrameFollow } from "../viewers/types";

/** One-click ChalkLee AI requests offered on a question of an open paper. */
export type QuestionAssistantAction = "similar" | "easier" | "harder" | "solution" | "answer" | "analysis";

/** The teacher's own words, as they appear in the conversation. */
export const QUESTION_ASSISTANT_PROMPTS: Record<QuestionAssistantAction, string> = {
  similar: "给这道题出 3 道不同思路的相似题，展示在右侧供我挑选",
  easier: "降低这道题的难度，直接改写原题，答案和解析一起改",
  harder: "提高这道题的难度，直接改写原题，答案和解析一起改",
  solution: "给这道题写答案与解析，已有的先核对",
  answer: "给这道题写答案，不用写解析",
  analysis: "给这道题写解析，已有答案的先核对"
};

/** Open-ended similar-question generation opens a lightweight configuration card instead of sending immediately. */
export function questionAssistantUsesDraft(action: QuestionAssistantAction): boolean {
  return action === "similar";
}

export interface QuestionAssistantRequest {
  filePath: string;
  question: { id: string; label: string | null };
  action: QuestionAssistantAction;
}

/** Recognizing the questions in a picture on the paper, such as a pasted screenshot. */
export const IMAGE_ASSISTANT_PROMPT = "把这张图中的题目转成可编辑的题目，替换这张图";

export interface ImageAssistantRequest {
  filePath: string;
  /** The picture as it is on the paper (after any crop), sent along as the message's picture. */
  image: File;
  /** Points at the picture, so the reply replaces it where it stands. */
  selection: AssistantSelection;
}

/**
 * What the teacher asks ChalkLee AI about the places framed, with what they wrote for all of them and on each, by its
 * number: places on the original to read, places on the document alone to put right against it.
 */
export function sourceFrameAssistantPrompt(frames: readonly Pick<AssistantSourceFrame, "fix" | "find" | "place">[], replacing?: string, notes: readonly string[] = [], said?: string) {
  if (frames.length > 1) {
    return [`对照原稿修改框出的 ${frames.length} 处`, ...(said ? [said] : []), ...notes.flatMap((note, index) => note ? [`第 ${index + 1} 处：${note}`] : [])].join("\n");
  }
  const [frame] = frames;
  const asked = frame?.fix ? replacing ? `对照原稿修改文档里框出的${replacing}` : `对照原稿补上文档里${frame.place ?? "框出的地方"}漏掉的内容`
    : frame?.find ? "对照原稿改正框出的内容"
      : replacing ? `照原稿重新识别框里的内容，替换${replacing}` : "照原稿把框里的内容识别成题目";
  return [asked, ...(said ? [said] : []), ...(notes[0] ? [notes[0]] : [])].join("\n");
}

/** Checking questions against the picture they were recognized from, which ChalkLee AI reads with its tools. */
export interface PictureCheckRequest {
  filePath: string;
  /** The first of them, attached to the message. */
  question: { id: string; label: string | null };
  /** How many more came from the same picture. */
  others: number;
  check: "picture";
}
export const pictureCheckPrompt = ({ question, others }: Pick<PictureCheckRequest, "question" | "others">) =>
  `对照识别前的原图核对${others ? `从同一张图片识别出的 ${others + 1} 道题` : question.label ?? "这道题"}，和原图不一致的地方直接改正`;

export interface SourceFrameAssistantRequest {
  filePath: string;
  /** Each place framed, sent along as the message's pictures; its screenshot stands on the paper where what is read goes. */
  images: File[];
  sourceFrames: AssistantSourceFrame[];
  /** What one place framed replaces as the teacher reads it, as "第 6 题"; none where the paper lacks what is framed. */
  replacing?: string;
  /** What the teacher wrote on each place framed, empty where nothing. */
  notes?: string[];
  /** What the teacher wrote for all the places together. */
  said?: string;
  /** Told how the run ends, as for a place to check after converting that the boxes were drawn for. */
  follow?: SourceFrameFollow;
}

export type PaperAssistantRequest = QuestionAssistantRequest | ImageAssistantRequest | SourceFrameAssistantRequest | PictureCheckRequest;

/** Sends a request to ChalkLee AI about a question or picture (absent where the assistant is unavailable). */
export const QuestionAssistantContext = createContext<((request: PaperAssistantRequest) => void) | null>(null);

/** One paper's binding: the node view knows the question, the paper knows its file. */
export const ChalkLeeQuestionAssistantBindingContext = createContext<((question: QuestionAssistantRequest["question"], action: QuestionAssistantAction) => void) | null>(null);
export const useChalkLeeQuestionAssistant = () => useContext(ChalkLeeQuestionAssistantBindingContext);

/** One paper's binding for its pictures, by image id. */
export const ChalkLeeImageAssistantBindingContext = createContext<((imageId: string) => void) | null>(null);
export const useChalkLeeImageAssistant = () => useContext(ChalkLeeImageAssistantBindingContext);

/** The paper's pictures whose questions are being recognized, each of which can be stopped. */
export interface ImageRecognition { running: ReadonlySet<string>; stop(imageId: string): void }
export const ChalkLeeImageRecognitionContext = createContext<ImageRecognition>({ running: new Set(), stop: () => undefined });

/** What the teacher is told once a picture has been read. */
export function imageRecognitionNotice(result: PictureQuestionsResult): string | null {
  if (result.status === "empty") return "图中没有找到题目文字，图片没有改动";
  if (result.status === "changed") return "这张图片已改动，没有替换";
  if (result.status !== "done") return null;
  return `${result.unsure.length ? `请核对：${result.unsure.join("；")}。` : ""}${result.questions ? `已识别出 ${result.questions} 道题` : "已识别成文字"}并替换图片，可撤销`;
}

/**
 * A picture whose questions can be recognized: one on its own line in the body or in a box. Pictures in a
 * question are usually its figures, and those in a line of text or a table cell are not a block to replace.
 */
export function chalkLeeRecognizableImage(doc: ProseMirrorNode, imageId: string) {
  let found: { position: number; node: ProseMirrorNode; box: ProseMirrorNode | null } | null = null;
  doc.descendants((node, position) => {
    if (found) return false;
    if (node.type.name !== "image" || node.attrs.id !== imageId) return node.type.name === "box";
    const $position = doc.resolve(position);
    let box: ProseMirrorNode | null = null;
    for (let depth = $position.depth; depth > 0; depth--) {
      const parent = $position.node(depth);
      if (parent.type.name !== "box") return false;
      box = parent;
    }
    found = { position, node, box };
    return false;
  });
  return found as { position: number; node: ProseMirrorNode; box: ProseMirrorNode | null } | null;
}
