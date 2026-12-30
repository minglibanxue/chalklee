import { PICTURE, blockContentKinds } from "./blockContent";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { createContext } from "react";
import { CHALKLEE_REDRAW_SCALES, chalkLeeGraphicPicture, chalkLeeRedrawAtWidth, chalkLeeRedrawFields, chalkLeeRedrawIssues, chalkLeeRedrawSvg, type ChalkLeeImageRedraw } from "@chalklee/format";
import type { FigureAgentItem, FigureAgentLook, FigureAgentRequest, FigureStyled } from "../../../shared/redraw/figureAgent";
import { figureAlignment, figureDifference, type FigureAlignment, type FigurePixels } from "../../../shared/redraw/figureDifference";
import { earlierChanges, earlierStep, figureStatus, keptStep, laterStep, pendingStep, shownStep, type FigureStatus, type FigureStep } from "../../../shared/redraw/figureHistory";
import { FIGURE_QUESTION_MAX_LENGTH, type FigureArea, type FigureHandOffItem, type FigureRedrawRequest, type FigureRedrawResult } from "../../../shared/redraw/figureRedraw";
import type { ChalkLeeImageAsset } from "./imageDisplayUrls";
import { chalkLeeQuestionNames } from "./questionNames";
import { tellFigureBackground } from "./figureBackground";

/** What a picture's redrawing is doing, for its toolbar and the panel beside it. */
export interface FigureRedrawState {
  running: "redraw" | "revise" | null;
  /** In line to be drawn with the other pictures of the document. */
  waiting: boolean;
  /** Why the last change could not be made. */
  problem: string | null;
  /** The original the model would not draw, which the teacher can still have drawn. */
  declined: string | null;
  /** What was last done to the drawing, and an SVG of what that changed. It only applies while `svg` is still shown. */
  change: { svg: string; shown: string | null; text: string } | null;
  /** Everything done to the picture, oldest first, once it has been read. */
  steps: readonly FigureStep[];
  /** Whether what was done before has been read. */
  loaded: boolean;
  /** Asked for without a model service to draw with: what an AI app outside ChalkLee can be given instead. */
  handOff: FigureHandOff | null;
}
/** A place the teacher marked, on the original or on the drawing. */
export interface FigureMark { on: "original" | "current"; area: FigureArea }
/**
 * Pictures to hand to an AI app outside ChalkLee, as there is no model service here, or its balance ran out (`balance`);
 * `said` changes the one drawing.
 */
export interface FigureHandOff { figures: FigureHandOffItem[]; said?: string; balance?: true }

const IDLE: FigureRedrawState = { running: null, waiting: false, problem: null, declined: null, change: null, steps: [], loaded: false, handOff: null };
const NO_IDS: readonly string[] = [];
/** Told where nothing offers to hand the picture on. */
const WITHOUT_MODEL = "请先在设置的“ChalkLee AI”中添加模型服务。已连接外部 AI 应用的，也可以让它重画这张图。";
const WITHOUT_BALANCE = "模型余额或额度不足，充值后可以再试。已连接外部 AI 应用的，也可以让它重画这张图。";

export interface FigureRedrawApi {
  redraw(request: FigureRedrawRequest): Promise<FigureRedrawResult>;
  cancel(id: string): Promise<void>;
  readSteps(imageId: string): Promise<FigureStep[]>;
  /** The pictures of the document that have any. */
  recorded(): Promise<string[]>;
  addStep(imageId: string, step: FigureStep): Promise<void>;
}
export interface FigurePictures {
  /** The picture as a PNG data URL with its longer side between `least` and `most` px, and its own size in px. */
  png(source: string, least: number, most: number, mark?: FigureArea): Promise<{ dataUrl: string; width: number; height: number }>;
  /** A drawing laid over its original as a PNG data URL, or nothing when there is nothing to lay over. */
  difference(original: string, drawing: string): Promise<string | null>;
  /** How to lay the original over the drawing. */
  align(original: string, drawing: string): Promise<FigureAlignment | null>;
  /** What a picture looks like with its longer side at `longer` px. */
  pixels(source: string, longer: number): Promise<FigurePixels>;
}

interface FigureIndex { found: Map<unknown, { node: ProseMirrorNode; position: number }>; ids: string[] }
const figureIndexes = new WeakMap<ProseMirrorNode, FigureIndex>();

/** The pictures of a document, read once for each version of it: the counts and toolbars ask about every picture on each render, which in a book is hundreds of walks through it. */
function figureIndex(doc: ProseMirrorNode): FigureIndex {
  let index = figureIndexes.get(doc);
  if (!index) {
    const found: FigureIndex["found"] = new Map(), ids = new Set<string>();
    doc.descendants((node, position) => {
      if (!(blockContentKinds(node) & PICTURE)) return false;
      if (node.type.name !== "image" && node.type.name !== "imageInline") return true;
      if (!found.has(node.attrs.id)) found.set(node.attrs.id, { node, position });
      if (node.attrs.id && node.attrs.assetId) ids.add(String(node.attrs.id));
      return true;
    });
    index = { found, ids: [...ids] };
    figureIndexes.set(doc, index);
  }
  return index;
}

export function findFigure(doc: ProseMirrorNode, imageId: string): { node: ProseMirrorNode; position: number } | null {
  return figureIndex(doc).found.get(imageId) ?? null;
}

/** Whether a picture shows inside `area`, at least 40px of it or all of a smaller one, while the window can be seen. */
export function figureInSight(root: ParentNode, imageId: string, area: Element | null | undefined): boolean {
  if (document.visibilityState !== "visible" || !area) return false;
  const picture = root.querySelector(`[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"]`)?.getBoundingClientRect(), frame = area.getBoundingClientRect();
  if (!picture?.width || !picture.height) return false;
  const across = Math.min(picture.right, frame.right) - Math.max(picture.left, frame.left), down = Math.min(picture.bottom, frame.bottom) - Math.max(picture.top, frame.top);
  return across > 0 && down >= Math.min(picture.height, 40);
}

/** How a picture is told apart for a teacher who is not looking at it: by the question it is in, when that has a number. */
export function figureName(doc: ProseMirrorNode, imageId: string): string {
  const question = figureQuestion(doc, imageId);
  return question ? `${question}的图` : "这张图";
}

/** The numbered question a picture is in, such as “第 18 题”; null outside questions or in one without a number. */
export function figureQuestion(doc: ProseMirrorNode, imageId: string, names?: ReadonlyMap<string, string>): string | null {
  const found = findFigure(doc, imageId);
  if (!found) return null;
  const at = doc.resolve(found.position);
  for (let depth = at.depth; depth > 0; depth--) {
    const node = at.node(depth);
    if (node.type.name !== "question" && node.type.name !== "questionGroup") continue;
    const name = (names ?? chalkLeeQuestionNames(doc)).get(String(node.attrs.id));
    return name && name !== "题目" && name !== "题组" ? name : null;
  }
  return null;
}

/** How much of a question is told to say which one it is. */
const QUESTION_START = 80;

/** The beginning of the question a picture is in, however many pictures that has; nothing outside of questions. */
function questionStart(doc: ProseMirrorNode, imageId: string): string {
  const found = findFigure(doc, imageId);
  if (!found) return "";
  const at = doc.resolve(found.position);
  for (let depth = at.depth; depth > 0; depth--) if (at.node(depth).type.name === "question") return textOf(at.node(depth)).slice(0, QUESTION_START);
  return "";
}

/** The text size of a drawing that has none of its own. */
const BODY_PT = 10.5;
/** A blank drawing's labels are grown to this size on the page, at most as much as figureLook grows them. */
const READABLE_PT = 8, MOST_GROWTH = 1.4;

/**
 * A blank drawing as wide for its height as the original, with the frame its picture shows on the page, so the teacher
 * can draw over the original without any AI. Its lines default to the width main lines have in redrawn pictures, and
 * its labels to a size readable on the page.
 */
export async function blankRedraw(size: { width: number; height: number }, widthPt: number): Promise<ChalkLeeImageRedraw> {
  const { renderTikz, MAIN_LINE_PT } = await import("@chalklee/tikz");
  const [least, most] = CHALKLEE_REDRAW_SCALES, scale = (value: number) => Math.min(most, Math.max(least, Math.round(value * 100) / 100));
  const wide = 12, high = Math.max(1, Math.round(wide * size.height / size.width * 1000) / 1000);
  // y grows downwards here as on the page, so the frame goes down from the origin.
  const tikz = `\\begin{tikzpicture}\n\\path (0,0) rectangle (${wide},${-high});\n\\end{tikzpicture}`;
  const plain = renderTikz(tikz, { fontSizePt: BODY_PT }), shown = widthPt / Math.max(plain.widthPt, plain.heightPt * size.width / size.height);
  const label = (plain.textPt || BODY_PT) * shown;
  const fontSizePt = label >= READABLE_PT ? BODY_PT : Math.round(BODY_PT * Math.min(READABLE_PT / label, MOST_GROWTH) * 10) / 10;
  const lineScale = scale(Math.min(MAIN_LINE_PT, widthPt * 0.015) / (0.4 * shown)), spacingScale = scale(1 / shown);
  const look = { fontSizePt, lineScale, spacingScale };
  return chalkLeeRedrawFields({ ...look, tikz, svg: chalkLeeRedrawSvg(renderTikz(tikz, look).svg, size) });
}

/** The drawing with lines and text as much larger as they can be without lines running together or text touching more. */
function restyled(engine: typeof import("@chalklee/tikz"), base: ChalkLeeImageRedraw, lines: number, text: number): { redraw: ChalkLeeImageRedraw | null; crowded: boolean } {
  const { tikz, fontSizePt = BODY_PT, lineScale = 1 } = base, [least, most] = CHALKLEE_REDRAW_SCALES;
  const crowding = (size: number) => engine.crowdedTikzLabels(tikz, { ...base, fontSizePt: size }).length;
  try {
    const wanted = Math.round(Math.min(30, Math.max(5, fontSizePt * text)) * 10) / 10, crowded = wanted > fontSizePt && crowding(wanted) > crowding(fontSizePt);
    const look = { ...base, fontSizePt: crowded ? fontSizePt : wanted };
    let scale = Math.round(Math.min(most, Math.max(least, lineScale * lines)) * 100) / 100;
    if (scale > lineScale) scale = Math.max(lineScale, Math.min(scale, Math.floor(engine.fitTikzLineScale(tikz, scale, look) * 100) / 100));
    // What stays as large is not drawn again, as a newer engine may draw it differently.
    if (scale === lineScale && look.fontSizePt === fontSizePt) return { redraw: null, crowded };
    const size = chalkLeeRedrawAtWidth(base.svg), next = { ...look, lineScale: scale };
    const redraw = chalkLeeRedrawFields({ ...next, svg: chalkLeeRedrawSvg(engine.renderTikz(tikz, next).svg, size) });
    return { redraw: chalkLeeRedrawIssues(redraw).length ? null : redraw, crowded };
  } catch (error) { console.warn("[redraw] 没有统一调整成", error); return { redraw: null, crowded: false }; }
}

/** Does what an AI asks for with the pictures of the document. */
export async function answerFigures(redraws: FigureRedraws, request: FigureAgentRequest): Promise<unknown> {
  switch (request.operation) {
    case "list": return redraws.items();
    case "look": return redraws.inspect(request.imageId);
    case "keep":
      await redraws.load(request.imageId);
      redraws.take(request);
      return redraws.inspect(request.imageId);
    case "decide":
      await redraws.load(request.imageId);
      if (!(request.use ? redraws.use(request.imageId) : redraws.keepOriginal(request.imageId))) throw new Error("这张题图没有待核对的重画图，或文档暂时不能修改。");
      return redraws.item(request.imageId);
    case "start": {
      const items = await redraws.items(), known = new Set(items.map(item => item.imageId));
      if (request.imageIds?.some(id => !known.has(id))) throw new Error("文档里没有其中的题图，请先列出题图。");
      const ids = request.imageIds ?? items.filter(item => item.status === "none").map(item => item.imageId);
      if (!ids.some(id => redraws.canDraw(id))) throw new Error(request.imageIds ? "这些题图都正在重画。" : "没有还没重画的题图。");
      redraws.drawAll(ids);
      return { total: redraws.batch()!.total, done: redraws.batch()!.done };
    }
    case "style": return redraws.restyle(request.lines, request.text, request.said);
    case "stop":
      redraws.stopAll();
      return { total: redraws.batch()?.total ?? 0, done: redraws.batch()?.done ?? 0 };
  }
}

/** Every picture of the document once, in the order they come. */
export function figureIds(doc: ProseMirrorNode): string[] {
  return [...figureIndex(doc).ids];
}

const textOf = (node: ProseMirrorNode): string => {
  let text = "";
  node.descendants((child, _position, parent) => {
    if (child.isText) text += child.text;
    else if (child.type.name === "mathInline" || child.type.name === "blockMath") text += `$${child.attrs.latex ?? ""}$`;
    else if (child.isTextblock && parent) text += "\n";
  });
  return text.trim();
};
const region = (question: ProseMirrorNode, type: string) => {
  let found: ProseMirrorNode | null = null;
  question.forEach(child => { if (child.type.name === type) found = child; });
  return found as ProseMirrorNode | null;
};
const pictureCount = (node: ProseMirrorNode) => {
  let count = 0;
  node.descendants(child => { if (["image", "imageInline", "graphic"].includes(child.type.name)) count++; });
  return count;
};

/**
 * What a question says about its one figure. Nothing for a picture that stands in options, an answer or an analysis,
 * or among several: those need not show every point the question names.
 */
export function figureQuestionText(doc: ProseMirrorNode, imageId: string): string | null {
  const found = findFigure(doc, imageId);
  if (!found) return null;
  const $position = doc.resolve(found.position);
  let part: ProseMirrorNode | null = null, material: ProseMirrorNode | null = null;
  for (let depth = $position.depth; depth > 0; depth--) {
    const node = $position.node(depth);
    if (["option", "questionAnswer", "questionAnalysis"].includes(node.type.name)) return null;
    if (!part && (node.type.name === "questionStem" || node.type.name === "questionMaterial")) part = node;
    else if (part?.type.name === "questionStem" && node.type.name === "questionGroup") material = region(node, "questionMaterial");
  }
  if (!part || pictureCount(part) + (material ? pictureCount(material) : 0) !== 1) return null;
  return [material, part].filter(node => node !== null).map(textOf).join("\n");
}

/** The stem, material and options of a question, and of the questions under it, in order. */
const questionWords = (question: ProseMirrorNode): string[] => {
  const words: string[] = [];
  question.forEach(child => {
    const name = child.type.name;
    if (name === "questionStem" || name === "questionMaterial") words.push(textOf(child));
    else if (name === "optionGroup") child.forEach((option, _offset, index) => { words.push(`${option.attrs.label || String.fromCharCode(65 + index)}. ${textOf(option)}`.trim()); });
    else if (name === "subQuestionList") child.forEach(sub => { words.push(...questionWords(sub)); });
  });
  return words;
};

/**
 * The words around a picture, sent along so it is drawn with the words and relations its question has. In a question:
 * the material of its group, its stem and options, and an answer or analysis only when the picture is in it. Outside
 * one: the text just before and after.
 */
export function figureContextText(doc: ProseMirrorNode, imageId: string): string {
  const found = findFigure(doc, imageId);
  if (!found) return "";
  const $position = doc.resolve(found.position);
  let question: ProseMirrorNode | null = null, group: ProseMirrorNode | null = null, inside: ProseMirrorNode | null = null;
  for (let depth = $position.depth; depth > 0; depth--) {
    const node = $position.node(depth), name = node.type.name;
    if (!question && ["questionAnswer", "questionAnalysis", "questionSolution"].includes(name)) inside ??= node;
    if (!question && (name === "question" || name === "questionGroup")) question = node;
    else if (question?.type.name === "question" && name === "questionGroup") { group = node; break; }
  }
  const words: string[] = [];
  if (question) {
    if (group) group.forEach(child => { if (child.type.name === "questionMaterial") words.push(textOf(child)); });
    words.push(...questionWords(question));
    if (inside) words.push(textOf(inside));
  } else {
    const inline = $position.parent.isTextblock, depth = inline ? $position.depth - 1 : $position.depth;
    const container = $position.node(depth), at = $position.index(depth), before: string[] = [];
    for (let i = at - 1; i >= 0 && before.length < 2; i--) { const text = textOf(container.child(i)); if (text) before.unshift(text); }
    words.push(...before);
    if (inline) words.push(textOf($position.parent));
    for (let i = at + 1; i < container.childCount; i++) { const text = textOf(container.child(i)); if (text) { words.push(text); break; } }
  }
  const text = words.filter(Boolean).join("\n").trim();
  return text.length > FIGURE_QUESTION_MAX_LENGTH ? `${text.slice(0, FIGURE_QUESTION_MAX_LENGTH - 1)}…` : text;
}

/** How far drawing the pictures of the document has come. */
export interface FigureBatch { total: number; done: number; running: boolean }
/** What the pictures of a document are doing, for the tab it is open in. */
export interface FigureActivity { running: number; pending: number }

/** How many pictures of a document are drawn at once, so the service is not asked for too much. */
const PARALLEL = 2;
type Outcome = "done" | "declined" | "failed" | "stopped" | "error" | "no-model";

const quoted = (said: string) => `“${said.length > 24 ? `${said.slice(0, 24)}…` : said}”`;

/** The redrawings of open documents, and of closed ones that go on, so a document opened again shows what is still drawn for it and takes what that brings. */
const open = new Set<FigureRedraws>(), behind = new Set<FigureRedraws>();
const behindListeners = new Set<() => void>();
const behindChanged = () => { for (const listener of [...behindListeners]) listener(); };

/** Keeps one document's redrawings going while the teacher does other things, and puts their results on the page. */
export class FigureRedraws {
  /** The picture whose comparison is open. */
  openId: string | null = null;
  /** Where changing the open drawing by hand was asked for, while that goes on. */
  private handEdit: "panel" | "page" | null = null;
  /** The pictures kept together for the current review pass, including those already decided, until the panel closes. */
  private review: readonly string[] = NO_IDS;
  private states = new Map<string, FigureRedrawState>();
  private runs = new Map<string, { id: string; stopped: boolean }>();
  private reading = new Map<string, Promise<void>>();
  /** The step each picture was last given, as several may have drawn the same. */
  private given = new Map<string, string>();
  /** Blank drawings opened by hand, before anything has been put on them and written down. */
  private drafts = new Map<string, ChalkLeeImageRedraw>();
  private listeners = new Set<() => void>();
  private disposed = false;
  private queue: string[] = [];
  /** The pictures being drawn with the others of the document. */
  private batched = new Set<string>();
  private workers = 0;
  private progress: FigureBatch | null = null;
  /** Whether the service failed while the pictures were drawn. */
  private broke = false;
  /** The last picture handed on was for a balance that ran out, not for want of a model service. */
  private spent = false;
  private list = false;
  /** Let go of the paper while pictures were still being drawn: they go on, and wait for the teacher. */
  private detached = false;
  /** Whether all the pictures of the paper can be drawn together, from a list of them. */
  readonly batches: boolean;
  /** Whether the teacher can see the picture on the page now. */
  private readonly seen: (imageId: string) => boolean;
  /** The file of the document, by which a closed one that still draws is known when it is opened again. */
  private readonly paper: (() => string) | null;
  /** Whether the window is told of what goes on drawing once the paper is let go of. */
  private readonly tells: boolean;
  /** The document and its file as they were when it was let go of. */
  private left: ProseMirrorNode | null = null;
  private leftPath = "";
  /** What was drawn and what could not be once the document was let go of, and what to do when all is done. */
  private outcomes = { drawn: 0, failed: 0 };
  private afterwards: (() => void) | undefined;
  /** The pictures shown as being drawn because a closed copy of the document draws them. */
  private mirrored = new Set<string>();
  /** Offers what is asked for to an AI app outside ChalkLee when there is no model service to draw with. */
  private readonly handsOff: ((handOff: FigureHandOff) => void) | null;

  constructor(
    private readonly editor: Editor,
    private readonly api: FigureRedrawApi,
    private readonly pictures: FigurePictures,
    private readonly original: (assetId: string) => string | undefined,
    private readonly notify: (message: string) => void,
    options: { batches?: boolean; seen?: (imageId: string) => boolean; paper?: () => string; tells?: boolean; handOff?: (handOff: FigureHandOff) => void } = {}
  ) {
    this.handsOff = options.handOff ?? null;
    this.batches = options.batches ?? true;
    this.tells = options.tells ?? true;
    this.seen = options.seen ?? (() => true);
    this.paper = options.paper ?? null;
    if (this.paper) { open.add(this); behindListeners.add(this.follow); this.follow(); }
  }

  /** The document as it is, or as it was when it was let go of. */
  private doc(): ProseMirrorNode { return this.left ?? this.editor.state.doc; }

  /** The closed copies of this document that still draw its pictures. */
  private behind(): FigureRedraws[] {
    if (!this.paper || this.detached) return [];
    const path = this.paper();
    return [...behind].filter(other => other.leftPath === path);
  }
  private drawnBehind(imageId: string): FigureRedraws | undefined {
    return this.behind().find(other => other.runs.has(imageId) || other.queue.includes(imageId));
  }

  /** Shows the pictures a closed copy of the document still draws as being drawn here, where they can also be stopped. */
  private follow = (): void => {
    if (this.disposed || this.detached) return;
    const now = new Map<string, "running" | "waiting">();
    for (const other of this.behind()) {
      for (const id of other.runs.keys()) now.set(id, "running");
      for (const id of other.queue) if (!now.has(id)) now.set(id, "waiting");
    }
    for (const id of new Set([...this.mirrored, ...now.keys()])) {
      const shown = now.get(id);
      if (shown) this.mirrored.add(id); else this.mirrored.delete(id);
      if (this.runs.has(id) || this.queue.includes(id)) continue;
      const want = { running: shown === "running" ? "redraw" as const : null, waiting: shown === "waiting" }, state = this.state(id);
      if (state.running !== want.running || state.waiting !== want.waiting) this.update(id, want);
    }
    // How far drawing the pictures has come may be another's.
    this.changed();
  };

  /** Takes a step a closed copy of the document made, so its drawing waits here to be checked. */
  private adopt(imageId: string, step: FigureStep): void {
    const { steps } = this.state(imageId);
    if (!steps.some(known => known.id === step.id)) {
      this.update(imageId, { steps: [...steps, step] });
      if (step.waits && step.redraw) this.joinReview(imageId, true);
    }
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  state = (imageId: string): FigureRedrawState => this.states.get(imageId) ?? IDLE;
  opened = () => this.openId;
  /** The blank drawing being worked on by hand, before it is saved. */
  draft = (imageId: string): ChalkLeeImageRedraw | null => this.drafts.get(imageId) ?? null;
  /** The pictures in the open review pass, or empty outside a review pass. */
  reviewList = (): readonly string[] => this.review;
  batch = (): FigureBatch | null => this.progress ?? this.behind().find(other => other.progress?.running)?.progress ?? null;
  /** Whether the list of pictures is open. */
  listed = (): boolean => this.list;
  openList(): void { this.list = true; this.close(); this.changed(); }
  closeList(): void { this.list = false; this.changed(); }

  private update(imageId: string, change: Partial<FigureRedrawState>): void {
    this.states.set(imageId, { ...this.state(imageId), ...change });
    this.changed();
  }
  private changed(): void {
    for (const listener of [...this.listeners]) listener();
    if (this.detached) behindChanged();
  }

  /** Reads what was done to the picture before; without it, only what is done from now on can be gone back over. */
  load(imageId: string): Promise<void> {
    let reading = this.reading.get(imageId);
    if (!reading) {
      reading = this.api.readSteps(imageId).catch(error => { console.warn("[redraw] 题图修改记录读取失败", error); return []; })
        .then(steps => {
          if (this.disposed) return;
          // Steps taken from a closed copy meanwhile may be among those read.
          const known = new Set(steps.map(step => step.id));
          this.update(imageId, { steps: [...steps, ...this.state(imageId).steps.filter(step => !known.has(step.id))], loaded: true });
        });
      this.reading.set(imageId, reading);
    }
    return reading;
  }

  /** Reads what was done before the document was opened, so that drawings left waiting are shown again. */
  async restore(): Promise<void> {
    try {
      const recorded = new Set(await this.api.recorded());
      if (!this.disposed) await Promise.all(figureIds(this.doc()).filter(id => recorded.has(id)).map(id => this.load(id)));
    } catch (error) { console.warn("[redraw] 题图修改记录读取失败", error); }
  }

  /** The picture as it is now, with the steps made on it and the one it shows. */
  private look(imageId: string, includeKept = false) {
    const found = findFigure(this.doc(), imageId);
    if (!found) return null;
    const redraw = (found.node.attrs.redraw ?? null) as ChalkLeeImageRedraw | null;
    const steps = this.state(imageId).steps.filter(step => step.assetId === found.node.attrs.assetId), hint = this.given.get(imageId);
    let shown = redraw ? shownStep(steps, redraw, hint) : pendingStep(steps, hint);
    if (!redraw && !shown && includeKept && figureStatus(steps, null, false) === "original") {
      shown = steps.find(step => !step.elsewhere && step.id === hint && step.redraw) ?? keptStep(steps);
    }
    return { ...found, redraw, steps, shown };
  }

  /** The drawing to compare with the original: the one on the page, or one that waits to be used. */
  drawing(imageId: string): { redraw: ChalkLeeImageRedraw; used: boolean } | null {
    const look = this.look(imageId), redraw = look?.redraw ?? look?.shown?.redraw;
    return redraw ? { redraw, used: Boolean(look!.redraw) } : null;
  }

  /**
   * The drawing shown in the comparison panel: the one on the page, one waiting to be checked, or the last drawing kept
   * when the original was kept instead so the teacher can step back and reconsider.
   */
  compared(imageId: string): { redraw: ChalkLeeImageRedraw; status: "review" | "used" | "original" } | null {
    const look = this.look(imageId, true), redraw = look?.redraw ?? look?.shown?.redraw;
    if (!look || !redraw) return null;
    const status = look.redraw ? "used" : figureStatus(look.steps, null, false) === "review" ? "review" : "original";
    return { redraw, status };
  }

  status(imageId: string): FigureStatus {
    const look = this.look(imageId);
    return look ? figureStatus(look.steps, look.redraw, this.runs.has(imageId) || Boolean(this.drawnBehind(imageId))) : "none";
  }

  /** The next picture whose drawing waits to be used, going on from this one and around to the start. */
  nextPending(imageId: string): string | null {
    const ids = figureIds(this.doc()), from = ids.indexOf(imageId);
    return [...ids.slice(from + 1), ...ids.slice(0, Math.max(0, from))].find(id => this.status(id) === "review") ?? null;
  }

  /** The pictures still comparable in the open review pass, in the order they were queued. */
  reviewItems(): string[] {
    return this.review.filter(id => Boolean(this.compared(id)));
  }

  /** The next picture still waiting in the review pass (going around to skipped ones), or any waiting picture in the document. */
  nextReviewPending(imageId: string): string | null {
    const items = this.reviewItems();
    if (items.length) {
      const from = items.indexOf(imageId);
      const ordered = from >= 0 ? [...items.slice(from + 1), ...items.slice(0, from)] : items;
      const inSession = ordered.find(id => this.status(id) === "review");
      if (inSession) return inSession;
    }
    return this.nextPending(imageId);
  }

  /** Whether the picture can be drawn now. */
  canDraw(imageId: string): boolean { return !this.disposed && !this.runs.has(imageId) && !this.queue.includes(imageId) && !this.drawnBehind(imageId); }

  /** Opens the first drawing that waits, starting a review pass over all drawings waiting now. */
  reviewNext(): void {
    const pending = figureIds(this.doc()).filter(id => this.status(id) === "review");
    if (!pending.length) return;
    this.review = pending;
    this.reveal(pending[0]);
    this.open(pending[0]);
  }

  /** How many drawings wait to be used. */
  align(original: string, redraw: ChalkLeeImageRedraw): Promise<FigureAlignment | null> { return this.pictures.align(original, chalkLeeGraphicPicture(redraw.svg)); }

  pixels(source: string, longer: number): Promise<FigurePixels> { return this.pictures.pixels(source, longer); }

  /** How many pictures are being drawn or wait in line, and how many drawings wait to be used. Only pictures with a record can wait. */
  activity(): FigureActivity {
    const pending = this.pendingCount();
    const running = [this, ...this.behind()].reduce((sum, redraws) => sum + redraws.runs.size + redraws.queue.length, 0);
    return { running, pending };
  }

  /** The pictures being drawn or changed one by one, here or for a closed copy of the document, in the order of the document. */
  drawingNow(): string[] {
    if (!this.runs.size && !this.mirrored.size) return [];
    return figureIndex(this.doc()).ids.filter(id => this.state(id).running && !this.batched.has(id));
  }

  // These counts are also read on page and zoom changes. Only a picture with a recorded step
  // can have either status. Recheck it against the current document in case it was removed or replaced.
  private countRecorded(status: "failed" | "review") {
    let count = 0;
    for (const [id, { steps }] of this.states) if (steps.length && this.status(id) === status) count++;
    return count;
  }
  failedCount(): number { return this.countRecorded("failed"); }
  pendingCount(): number { return this.countRecorded("review"); }

  /** Brings the picture into view. */
  reveal(imageId: string): void {
    this.editor.view.dom?.querySelector(`[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"]`)?.scrollIntoView({ block: "center" });
  }

  /** Puts the drawing that waits in the place of the original. */
  use(imageId: string): boolean {
    const look = this.look(imageId);
    return Boolean(look && !look.redraw && look.shown && this.show(imageId, look.shown, null, true));
  }

  /** Turns down the drawing that waits. It can still be brought back. */
  keepOriginal(imageId: string): boolean {
    const look = this.look(imageId);
    if (!look || look.redraw || !look.shown || !this.free(imageId)) return false;
    this.record(imageId, { assetId: String(look.node.attrs.assetId), kind: "original", from: look.shown.id });
    this.given.delete(imageId);
    this.update(imageId, { problem: null, change: null });
    return true;
  }

  /** What an AI is told about a picture. */
  item(imageId: string): FigureAgentItem {
    const { waiting, problem } = this.state(imageId);
    return { imageId, status: waiting ? "waiting" : this.status(imageId), question: questionStart(this.doc(), imageId), ...(problem ? { problem } : {}) };
  }

  /** The pictures there are, with what was done to them before. */
  async items(): Promise<FigureAgentItem[]> {
    const ids = figureIds(this.doc());
    await Promise.all(ids.map(id => this.load(id)));
    return ids.map(id => this.item(id));
  }

  /** What an AI needs to draw a picture itself, or to see what it drew. */
  async inspect(imageId: string): Promise<FigureAgentLook> {
    await this.load(imageId);
    const look = this.look(imageId), assetId = String(look?.node.attrs.assetId ?? ""), source = look && this.original(assetId);
    if (!look || !source) throw new Error("文档里没有这张题图，请先列出题图。");
    const picture = await this.pictures.png(source, 800, 2000), drawing = this.drawing(imageId);
    const current = drawing && (await this.pictures.png(chalkLeeGraphicPicture(drawing.redraw.svg), 1000, 1000)).dataUrl;
    return {
      ...this.item(imageId), assetId, size: { width: picture.width, height: picture.height }, widthPt: shownWidth(look.node, picture.width),
      earlier: drawing ? this.earlier(imageId, drawing.redraw) : [], original: picture.dataUrl,
      ...(drawing && current ? { drawing: { ...drawing, current, difference: await this.pictures.difference(picture.dataUrl, current) } } : {})
    };
  }

  /** Takes a drawing an AI made. It takes the place of one on the page; otherwise it waits for the teacher. */
  take(request: Extract<FigureAgentRequest, { operation: "keep" }>): void {
    this.keepDrawing(request, false);
  }

  private keepDrawing({ imageId, assetId, redraw, before, said, changed }: Extract<FigureAgentRequest, { operation: "keep" }>, byHand: boolean): void {
    const look = this.look(imageId, byHand), base = (byHand ? this.compared(imageId)?.redraw : this.drawing(imageId)?.redraw) ?? null;
    if (!look || look.node.attrs.assetId !== assetId || (base?.tikz ?? null) !== before) throw new Error("这张题图在这期间改过了，请重新查看后再提交。");
    if (!this.free(imageId) || this.state(imageId).waiting) throw new Error("这张题图正在重画，或文档暂时不能修改，请稍后再试。");
    const place = look.redraw !== null, from = place ? this.stepOf(imageId, assetId, look.redraw) : look.shown?.id ?? null;
    if (place) this.put(look.position, redraw);
    this.given.set(imageId, this.record(imageId, {
      assetId, kind: base && said !== undefined ? "revise" : "draw", from, ...(base && said !== undefined ? { said } : {}), redraw, ...(place ? {} : { waits: true as const })
    }).id);
    // What the teacher did by hand needs no showing.
    this.update(imageId, { problem: null, declined: null, change: base && !byHand ? { svg: redraw.svg, shown: changed, text: "已修改，请对照原图" } : null });
  }

  /**
   * Takes over a source the teacher changed on the drawing itself. All else stays as it is, so letters are not moved off
   * lines: one may just have been put there.
   */
  async change(imageId: string, before: ChalkLeeImageRedraw, tikz: string, said: string): Promise<void> {
    const { renderTikz, tikzChanges } = await import("@chalklee/tikz");
    const size = chalkLeeRedrawAtWidth(before.svg), frame = (svg: string) => chalkLeeRedrawSvg(svg, size);
    const redraw = chalkLeeRedrawFields({ ...before, tikz, svg: frame(renderTikz(tikz, before).svg) }), changed = tikzChanges(before.tikz, tikz, before);
    const look = this.look(imageId, true), draft = this.drafts.get(imageId);
    const fresh = Boolean(draft && draft.tikz === before.tikz && !this.compared(imageId));
    if (!look || chalkLeeRedrawIssues(redraw).length) throw new Error("这张图没有改成，请稍后再试");
    if (!changed) {
      if (fresh) { this.drafts.delete(imageId); this.handEdit = null; this.openId = null; this.review = NO_IDS; this.changed(); }
      return;
    }
    // What was drawn on a blank drawing from scratch goes on the page at once, as the teacher drew it.
    if (fresh) {
      if (!this.free(imageId) || this.state(imageId).waiting) throw new Error("这张题图正在重画，或文档暂时不能修改，请稍后再试。");
      if (look.redraw) throw new Error("这张题图在这期间改过了，请重新查看后再提交。");
      this.drafts.delete(imageId);
      this.put(look.position, redraw);
      this.given.set(imageId, this.record(imageId, { assetId: String(look.node.attrs.assetId), kind: "draw", from: null, redraw }).id);
      this.update(imageId, { problem: null, declined: null, change: null });
      return;
    }
    this.keepDrawing({ operation: "keep", imageId, assetId: String(look.node.attrs.assetId), redraw, before: before.tikz, said, changed: frame(changed) }, true);
  }

  /**
   * Draws all redrawn pictures with lines and text this many times as large as now. On the page that is one step; each
   * picture can also be taken back on its own. Drawings that wait go on waiting.
   */
  async restyle(lines: number, text: number, said: string): Promise<FigureStyled> {
    const engine = await import("@chalklee/tikz");
    await this.restore();
    if (this.disposed || !this.editor.isEditable) throw new Error("文档现在不能修改，请稍后再试。");
    const result: FigureStyled = { changed: 0, unchanged: 0, crowded: 0, busy: 0 }, { view } = this.editor, transaction = view.state.tr;
    const steps: (() => void)[] = [];
    for (const imageId of figureIds(view.state.doc)) {
      const look = this.look(imageId), base = this.drawing(imageId)?.redraw;
      if (!look || !base) continue;
      if (!this.free(imageId) || this.state(imageId).waiting) { result.busy++; continue; }
      const { redraw, crowded } = restyled(engine, base, lines, text);
      if (crowded) result.crowded++;
      if (!redraw) { result.unchanged++; continue; }
      result.changed++;
      const place = look.redraw !== null, assetId = String(look.node.attrs.assetId);
      if (place) transaction.setNodeAttribute(look.position, "redraw", redraw);
      steps.push(() => {
        const from = place ? this.stepOf(imageId, assetId, look.redraw) : look.shown?.id ?? null;
        this.given.set(imageId, this.record(imageId, { assetId, kind: "revise", from, said, redraw, ...(place ? {} : { waits: true as const }) }).id);
        this.update(imageId, { problem: null, declined: null, change: { svg: redraw.svg, shown: null, text: "已统一调整，请对照原图" } });
      });
    }
    if (transaction.docChanged) {
      view.dispatch(closeHistory(view.state.tr));
      view.dispatch(transaction);
      view.dispatch(closeHistory(view.state.tr));
    }
    for (const step of steps) step();
    return result;
  }

  /** Draws pictures one after another while the originals stay on the page, for the teacher to look through. */
  drawAll(imageIds: readonly string[]): void {
    const fresh = [...new Set(imageIds)].filter(id => !this.queue.includes(id) && !this.runs.has(id) && !this.drawnBehind(id));
    if (!fresh.length || this.disposed) return;
    if (!this.progress?.running) this.broke = false;
    const before = this.progress?.running ? this.progress : { total: 0, done: 0 };
    this.queue.push(...fresh);
    this.progress = { total: before.total + fresh.length, done: before.done, running: true };
    for (const id of fresh) this.update(id, { waiting: true, problem: null });
    while (this.workers < PARALLEL && this.queue.length) void this.work();
  }

  /** Stops what is being drawn and what is still in line. What was drawn already stays. */
  stopAll(): void {
    for (const other of this.behind()) other.stopAll();
    const waiting = this.queue.splice(0);
    for (const id of waiting) this.update(id, { waiting: false });
    for (const id of this.batched) this.stop(id);
    if (this.progress) this.progress = { ...this.progress, total: this.progress.total - waiting.length };
    this.changed();
  }

  private async work(): Promise<void> {
    this.workers++;
    for (let id = this.queue.shift(); id !== undefined && !this.disposed; id = this.queue.shift()) {
      this.batched.add(id);
      this.update(id, { waiting: false });
      const outcome = await this.draw(id, false);
      this.batched.delete(id);
      if (this.disposed) return;
      if (this.progress) this.progress = { ...this.progress, done: this.progress.done + 1 };
      // The service fails for the others as well, so they are not tried and nothing is spent on them.
      if (outcome === "error") { this.broke = true; const problem = this.state(id).problem; this.stopAll(); if (!this.detached) this.notify(`已停止重画其余的图。${problem ?? ""}`); }
      // Nothing can be drawn here: those asked for together are handed on together.
      if (outcome === "no-model" && !this.broke) {
        this.broke = true;
        const asked = [...new Set([id, ...this.batched, ...this.queue])];
        this.stopAll();
        if (!this.detached) this.withoutModel(asked, false, undefined, this.spent);
      }
      this.changed();
    }
    this.workers--;
    if (this.workers || !this.progress || this.disposed) return;
    this.progress = { ...this.progress, running: false };
    this.changed();
    // Without any to look at there is nothing on the page to tell, and what stopped the rest was told already.
    const failed = this.failedCount();
    if (failed && !this.broke && !this.pendingCount()) this.notify(`${failed} 张题图没有画成，仍是原图。点“全部重画”可以查看原因`);
  }

  /** The drawings to go back and forward to. */
  around(imageId: string): { earlier: FigureStep | null; later: FigureStep | null } {
    const { steps, shown } = this.look(imageId, this.openId === imageId) ?? { steps: [], shown: null };
    return { earlier: earlierStep(steps, shown), later: laterStep(steps, shown) };
  }

  /** Appends a newly waiting drawing to the open review pass without shifting what is shown now. */
  private joinReview(imageId: string, force = false): void {
    if (!this.review.length || this.review.includes(imageId)) return;
    if (!force && this.status(imageId) !== "review") return;
    this.review = [...this.review, imageId];
    this.changed();
  }

  /** Writes down what was done. Not being able to keep it must not take the result away. */
  private record(imageId: string, step: Omit<FigureStep, "id" | "at">): FigureStep {
    const added = { ...step, id: crypto.randomUUID(), at: Date.now() };
    // Whatever is done to it next, such as an outside app drawing what was handed on, answers the offer.
    const offered = this.state(imageId).handOff !== null;
    this.update(imageId, { steps: [...this.state(imageId).steps, added], ...(offered ? { handOff: null, problem: null } : {}) });
    if (added.waits && added.redraw && !this.runs.has(imageId)) this.joinReview(imageId);
    // The document opened again meanwhile has it to check.
    if (this.detached) for (const other of open) if (other.paper?.() === this.leftPath) other.adopt(imageId, added);
    void this.api.addStep(imageId, added).catch(error => console.warn("[redraw] 题图修改记录没有保存", error));
    return added;
  }

  /** The id of the step that drew `redraw`. A drawing nothing is known about becomes a first step, to go back to. */
  private stepOf(imageId: string, assetId: string, redraw: ChalkLeeImageRedraw | null): string | null {
    if (!redraw) return null;
    const steps = this.state(imageId).steps.filter(step => step.assetId === assetId);
    return (shownStep(steps, redraw, this.given.get(imageId)) ?? this.record(imageId, { assetId, kind: "draw", from: null, redraw })).id;
  }

  open(imageId: string): void {
    if (!this.review.includes(imageId)) {
      if (this.status(imageId) === "review") {
        const pending = figureIds(this.doc()).filter(id => this.status(id) === "review");
        this.review = pending.includes(imageId) ? pending : [imageId];
      } else {
        this.review = NO_IDS;
      }
    }
    this.openId = imageId;
    this.handEdit = null;
    void this.load(imageId);
    this.changed();
  }

  /** Opens the drawing to change it by hand, and afterwards goes back to where that was asked for. */
  edit(imageId: string): void {
    if (!this.compared(imageId) && !this.drawing(imageId)) return;
    const panel = this.openId === imageId;
    if (!panel) this.open(imageId);
    this.handEdit = panel ? "panel" : "page";
    this.changed();
  }

  /**
   * Opens a blank drawing of the picture in the editor, over the original and without calling any AI, so the teacher can
   * draw it by hand. A picture with a drawing already opens that one instead.
   */
  async drawByHand(imageId: string): Promise<void> {
    await this.load(imageId);
    if (this.disposed) return;
    if (this.compared(imageId) || this.drawing(imageId)) { this.edit(imageId); return; }
    const look = this.look(imageId, true), source = look && this.original(String(look.node.attrs.assetId ?? ""));
    if (!look || !source) { this.notify("找不到这张图片，请重新选择后再试。"); return; }
    if (!this.free(imageId) || this.state(imageId).waiting) return;
    try {
      const picture = await this.pictures.png(source, 800, 2000);
      if (this.disposed) return;
      if (this.compared(imageId) || this.drawing(imageId)) { this.edit(imageId); return; }
      const redraw = await blankRedraw({ width: picture.width, height: picture.height }, shownWidth(look.node, picture.width));
      if (this.disposed) return;
      this.drafts.set(imageId, redraw);
      this.review = NO_IDS;
      this.list = false;
      this.openId = imageId;
      this.handEdit = "panel";
      this.changed();
    } catch (error) {
      this.notify(`手动画布没有打开：${errorText(error)}`);
    }
  }

  endEdit(): void {
    const from = this.handEdit;
    this.handEdit = null;
    // Nothing was drawn on a blank drawing: it leaves without a trace.
    if (this.openId !== null && this.drafts.delete(this.openId)) { this.openId = null; this.review = NO_IDS; this.changed(); return; }
    if (from === "page") this.close(); else this.changed();
  }
  readonly editing = () => this.handEdit !== null;

  close(): void {
    if (this.openId !== null) this.drafts.delete(this.openId);
    if (this.openId !== null || this.review.length) {
      this.openId = null;
      this.handEdit = null;
      this.review = NO_IDS;
      this.changed();
    }
  }

  /** Draws the picture anew, then opens the comparison beside it. */
  redraw(imageId: string): Promise<void> {
    // Drawn again, a picture whose drawing waits or whose original is being compared stays off the page until used.
    const status = this.status(imageId);
    return this.draw(imageId, status !== "review" && status !== "original").then(() => undefined);
  }

  /** Without `use`, the original stays on the page and the drawing waits. */
  private draw(imageId: string, use: boolean): Promise<Outcome> {
    return this.run(imageId, "redraw", use, async (node, source) => {
      const picture = await this.pictures.png(source, 800, 2000);
      // Asked for again after the model would not draw it, it is to be drawn anyway.
      const anyway = this.state(imageId).declined === node.attrs.assetId, question = figureContextText(this.doc(), imageId);
      return {
        original: picture.dataUrl, size: { width: picture.width, height: picture.height }, widthPt: shownWidth(node, picture.width),
        ...(anyway ? { anyway } : {}), ...(question ? { question } : {})
      };
    });
  }

  /** Changes what the teacher asks for and leaves the rest alone. Resolves to whether it was done. */
  revise(imageId: string, said: string, mark: FigureMark | null): Promise<boolean> {
    // A drawing that waits goes on waiting while it is changed.
    return this.run(imageId, "revise", false, async (node, source, redraw) => {
      const [picture, current] = await Promise.all([
        this.pictures.png(source, 800, 2000, mark?.on === "original" ? mark.area : undefined),
        this.pictures.png(chalkLeeGraphicPicture(redraw.svg), 1000, 1000, mark?.on === "current" ? mark.area : undefined)
      ]);
      return {
        original: picture.dataUrl, size: { width: picture.width, height: picture.height }, widthPt: shownWidth(node, picture.width),
        revise: { redraw, current: current.dataUrl, said, marked: mark !== null, earlier: this.earlier(imageId, redraw) }
      };
    }, said).then(outcome => outcome === "done");
  }

  private earlier(imageId: string, redraw: ChalkLeeImageRedraw) {
    const look = this.look(imageId);
    return look ? earlierChanges(look.steps, shownStep(look.steps, redraw, this.given.get(imageId))) : [];
  }

  private async run(
    imageId: string, kind: "redraw" | "revise", use: boolean,
    prepare: (node: ProseMirrorNode, source: string, base: ChalkLeeImageRedraw) => Promise<Omit<FigureRedrawRequest, "id">>, said?: string
  ): Promise<Outcome> {
    const start = findFigure(this.doc(), imageId)?.node, source = start && this.original(String(start.attrs.assetId ?? ""));
    if (this.runs.has(imageId) || this.disposed || this.drawnBehind(imageId)) return "stopped";
    // What is on the page is only ever replaced by what was drawn to take its place.
    const before = (start?.attrs.redraw ?? null) as ChalkLeeImageRedraw | null;
    const base = before ?? (kind === "revise" || this.openId === imageId ? this.compared(imageId)?.redraw : this.drawing(imageId)?.redraw) ?? null;
    let place = use || before !== null;
    if (!start || !source || kind === "revise" && !base) { this.notify(kind === "revise" && this.drafts.has(imageId) ? "先点“完成”保存手动画的图，再让 ChalkLee AI 修改" : "找不到这张图片，请重新选择后再试"); return "failed"; }
    const run = { id: crypto.randomUUID(), stopped: false };
    this.runs.set(imageId, run);
    this.update(imageId, { running: kind, problem: null, change: null, handOff: null });
    const assetId = String(start.attrs.assetId);
    // With a drawing there is a panel beside the picture, where its problem belongs, and a list when others are drawn as
    // well; a first drawing on its own has neither yet. A paper let go of has no one to tell: the record says it.
    const problem = (reason: string) => { if (this.detached) return; if (base || !place) this.update(imageId, { problem: reason }); else this.notify(reason); };
    // Told away from the picture, the reason says which one it is.
    const named = () => this.detached || this.watched(imageId) ? null : figureName(this.doc(), imageId);
    const from = () => {
      try { return before ? this.stepOf(imageId, assetId, before) : this.look(imageId, true)?.shown?.id ?? null; }
      catch { return null; /* The paper let go of may be gone. */ }
    };
    const record = (redraw?: ChalkLeeImageRedraw) => this.record(imageId, {
      assetId, kind: kind === "redraw" ? "draw" : "revise", from: from(), ...(said === undefined ? {} : { said }), ...(redraw ? { redraw, ...(place ? {} : { waits: true as const }) } : {})
    });
    try {
      await this.load(imageId);
      const request = await prepare(start, source, base!);
      // Stopped while the pictures were prepared: the request must not go out at all.
      if (run.stopped) return "stopped";
      const result = await this.api.redraw({ id: run.id, ...request });
      if (this.disposed || result.status === "cancelled") return "stopped";
      if (result.status === "no-model") {
        this.spent = !!result.balance;
        if (this.detached) this.outcomes.failed++;
        // Drawn with the others, it is handed on with them.
        else if (!this.batched.has(imageId)) this.withoutModel([imageId], base !== null, said, this.spent);
        return "no-model";
      }
      if (result.status !== "done") {
        record();
        if (this.detached) this.outcomes.failed++;
        if (result.status === "unsupported") this.update(imageId, { declined: assetId });
        const name = named();
        problem(result.status === "unsupported" ? `${name ?? "这张图"}（${result.kind}）不容易画准，图没有变。需要的话可以点${name ? "图上的" : ""}“仍然重画”`
          : kind === "revise" ? "这次没有改成，图没有变，可以换个说法再试"
          : base ? "这次没有画成，图没有变，可以再试一次" : `${name ?? "题图"}重画失败，已保留原图，可以再试一次`);
        return result.status === "unsupported" ? "declined" : "failed";
      }
      // Stopped just as it came back: what was drawn is not taken.
      if (run.stopped) return "stopped";
      const { redraw } = result;
      if (this.detached) {
        // The paper is gone: the drawing waits for the teacher instead of taking the picture's place.
        place = false;
        record(redraw);
        this.outcomes.drawn++;
        return "done";
      }
      // A first drawing goes on the page only while the teacher still looks at its picture. Otherwise it waits to be
      // checked, as those of the whole document do, so nothing unseen goes on the page and it is found from the notice.
      if (place && before === null && !this.watched(imageId)) place = false;
      if (place) await this.editable();
      if (this.disposed) return "stopped";
      const now = findFigure(this.doc(), imageId);
      if (!now || now.node.attrs.assetId !== start.attrs.assetId || now.node.attrs.redraw?.svg !== before?.svg) {
        problem("无法采用这次的结果：这张图在这期间改过了");
        return "failed";
      }
      if (place) this.put(now.position, redraw);
      this.update(imageId, { declined: null });
      this.given.set(imageId, record(redraw).id);
      if (base) this.update(imageId, { change: { svg: redraw.svg, shown: result.changed, text: kind === "revise" ? "已修改，请对照原图" : "已重新画，请对照原图" } });
      if (kind === "redraw" && use && place) this.open(imageId);
      return "done";
    } catch (error) {
      if (this.detached) this.outcomes.failed++;
      if (!this.disposed) problem(`${kind === "redraw" ? `${named() ?? "题图"}重画失败` : "没有改成"}：${errorText(error)}`);
      return "error";
    } finally {
      this.runs.delete(imageId);
      if (this.detached) { if (!this.runs.size && !this.queue.length) this.dispose(); else behindChanged(); }
      else if (!this.disposed) {
        this.update(imageId, { running: null });
        this.joinReview(imageId);
      }
    }
  }

  /**
   * Nothing was asked of a model, so nothing is written down. Beside a drawing the panel says so; otherwise the paper
   * offers to hand the pictures on, or says where to add a model service.
   */
  private withoutModel(imageIds: string[], beside: boolean, said?: string, balance = false): void {
    const doc = this.doc(), names = chalkLeeQuestionNames(doc), why = balance ? WITHOUT_BALANCE : WITHOUT_MODEL;
    const handOff: FigureHandOff = { figures: imageIds.map(imageId => ({ imageId, question: figureQuestion(doc, imageId, names) })), ...(said === undefined ? {} : { said }), ...(balance ? { balance } : {}) };
    if (beside) this.update(imageIds[0], { problem: `${said === undefined ? "题图重画失败" : "没有改成"}：${why}`, handOff });
    else if (this.handsOff) this.handsOff(handOff);
    else this.notify(`题图重画失败：${why}`);
  }

  stop(imageId: string): void {
    const run = this.runs.get(imageId);
    if (!run) { this.drawnBehind(imageId)?.stop(imageId); return; }
    run.stopped = true;
    void this.api.cancel(run.id).catch(() => {});
  }

  /** Shows the original again. Its last drawing is kept to come back to. */
  async restoreOriginal(imageId: string, keepOpen = false): Promise<void> {
    await this.load(imageId);
    const look = this.look(imageId);
    if (!look?.redraw || !this.free(imageId)) return;
    const assetId = String(look.node.attrs.assetId);
    this.record(imageId, { assetId, kind: "original", from: this.stepOf(imageId, assetId, look.redraw) });
    this.given.delete(imageId);
    this.put(look.position, null);
    this.update(imageId, { problem: null, change: null });
    if (!keepOpen) this.close();
  }

  /** Shows the drawing again that the picture had, without drawing it anew. */
  async bringBack(imageId: string): Promise<void> {
    await this.load(imageId);
    const look = this.look(imageId, true), kept = look && !look.redraw ? look.shown : null;
    if (kept && this.show(imageId, kept, null, true)) this.open(imageId);
  }

  /** Goes back by one change to this picture only, whatever else was edited since. */
  undo(imageId: string): void {
    const { steps, shown } = this.look(imageId, this.openId === imageId) ?? { steps: [], shown: null }, earlier = earlierStep(steps, shown);
    if (earlier) this.show(imageId, earlier, shown?.said ? `已撤销${quoted(shown.said)}` : "已换回上一张");
  }

  redo(imageId: string): void {
    const { steps, shown } = this.look(imageId, this.openId === imageId) ?? { steps: [], shown: null }, later = laterStep(steps, shown);
    if (later) this.show(imageId, later, later.said ? `已重做${quoted(later.said)}` : "已换回重新画的图");
  }

  /** Whether the teacher looks at the picture, and opening its comparison takes none away from another. */
  private watched(imageId: string): boolean {
    return !this.list && (this.openId === null || this.openId === imageId) && this.seen(imageId);
  }

  private free(imageId: string): boolean { return !this.runs.has(imageId) && !this.disposed && this.editor.isEditable; }

  /** Shows a drawing where the one before it is: on the page, or beside the original while it waits. `use` puts it on the page. */
  private show(imageId: string, { id, redraw }: FigureStep, text: string | null, use = false): boolean {
    const found = findFigure(this.doc(), imageId);
    if (!found || !redraw || !this.free(imageId)) return false;
    if (use || found.node.attrs.redraw) this.put(found.position, redraw);
    this.given.set(imageId, id);
    this.update(imageId, { problem: null, change: text ? { svg: redraw.svg, shown: null, text } : null });
    return true;
  }

  /** One undo step of its own, which leaves the selection where it is. */
  private put(position: number, redraw: ChalkLeeImageRedraw | null): void {
    const { view } = this.editor;
    view.dispatch(closeHistory(view.state.tr));
    view.dispatch(view.state.tr.setNodeAttribute(position, "redraw", redraw));
    view.dispatch(closeHistory(view.state.tr));
  }

  /** Waits while the document is briefly locked, as when its file is being moved, so a finished result is not lost. */
  private async editable(): Promise<void> {
    for (let waited = 0; !this.disposed && !this.editor.isEditable; waited += 200) {
      if (waited >= 30_000) throw new Error("文档现在不能修改");
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }

  /** Whether a picture is being drawn or waits to be, here or by a closed copy of the document shown here. */
  busy(): boolean { return this.runs.size > 0 || this.queue.length > 0 || this.mirrored.size > 0; }

  /**
   * Lets go of the paper, as when its tab is closed or a library card is done with. What is being drawn, and what is in
   * line, goes on, as the teacher asked for it: each drawing waits in the picture's record, the document opened again
   * shows the pictures still being drawn and takes their drawings, and nothing more is put on this paper. `done` is
   * called once nothing is left to draw.
   */
  detach(done?: () => void): void {
    this.leave();
    if (!this.runs.size && !this.queue.length) { this.dispose(); done?.(); return; }
    try { this.left = this.editor.state.doc; } catch { this.dispose(); done?.(); return; }
    this.leftPath = this.paper?.() ?? "";
    this.detached = true;
    this.afterwards = done;
    this.openId = null;
    this.review = NO_IDS;
    this.list = false;
    this.listeners.clear();
    behind.add(this);
    if (this.tells) tellFigureBackground({ kind: "left", path: this.leftPath, count: this.runs.size + this.queue.length, stop: this.giveUp });
    behindChanged();
  }

  /** Stops drawing for a paper let go of, as when the records of its workspace can no longer be written. */
  private giveUp = (): void => { if (this.detached) this.dispose(); };

  /** No longer shows what closed copies of the document draw. */
  private leave(): void {
    open.delete(this);
    behindListeners.delete(this.follow);
    this.mirrored.clear();
  }

  /** Stops what is running, so nothing is drawn for nobody. Also the end of a paper let go of, once all is drawn. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.leave();
    this.review = NO_IDS;
    this.queue = [];
    for (const imageId of this.runs.keys()) this.stop(imageId);
    this.listeners.clear();
    if (behind.delete(this)) {
      if (this.tells) tellFigureBackground({ kind: "done", path: this.leftPath, ...this.outcomes, stop: this.giveUp });
      behindChanged();
    }
    const done = this.afterwards;
    this.afterwards = undefined;
    done?.();
  }
}

const shownWidth = (node: ProseMirrorNode, width: number) => Math.max(1, Number(node.attrs.widthPt) || Math.min(width * 0.75, 430));
export const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");

const load = (source: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error("图片无法读取"));
  image.src = source;
});

/** What a picture looks like with its longer side at `longer` px. */
async function pixels(source: string, longer: number): Promise<ImageData> {
  const image = await load(source), scale = longer / Math.max(1, image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!;
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  return pen.getImageData(0, 0, canvas.width, canvas.height);
}

export const figurePictures: FigurePictures = {
  pixels,
  async align(original, drawing) {
    const [before, after] = await Promise.all([pixels(original, 1000), pixels(drawing, 1000)]);
    return figureAlignment(before, after);
  },
  async difference(original, drawing) {
    const [before, after] = await Promise.all([pixels(original, 1000), pixels(drawing, 1000)]), result = figureDifference(before, after);
    if (!result) return null;
    const canvas = document.createElement("canvas");
    canvas.width = result.width;
    canvas.height = result.height;
    canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(result.data), result.width, result.height), 0, 0);
    return canvas.toDataURL("image/png");
  },
  async png(source, least, most, mark) {
    const image = await load(source), width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height) throw new Error("图片无法读取");
    const longer = Math.max(width, height), scale = longer < least ? least / longer : longer > most ? most / longer : 1;
    const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!;
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.imageSmoothingQuality = "high";
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (mark) {
      pen.strokeStyle = "#e5484d";
      pen.lineWidth = Math.max(3, Math.max(canvas.width, canvas.height) / 250);
      pen.strokeRect(mark.x * canvas.width, mark.y * canvas.height, mark.width * canvas.width, mark.height * canvas.height);
    }
    return { dataUrl: canvas.toDataURL("image/png"), width, height };
  }
};

/** One document's redrawings; absent where pictures cannot be redrawn. */
export const ChalkLeeFigureRedrawsContext = createContext<FigureRedraws | null>(null);
