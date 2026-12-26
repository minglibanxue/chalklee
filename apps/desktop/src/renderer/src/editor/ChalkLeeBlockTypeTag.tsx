import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeQuestionCategoryOf, chalkLeeStyleKeyFor } from "@chalklee/format";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import {
  CHALKLEE_TYPE_LOOK_RESTORE, CHALKLEE_TYPE_LOOK_SPREAD, CHALKLEE_TYPE_MORE, CHALKLEE_TYPE_PUT, CHALKLEE_TYPE_TYPESET,
  chalkLeeParagraphTypeOptions, chalkLeeParagraphTypeValue, chalkLeeQuestionTypeOptions, chalkLeeQuestionTypeValue,
  type ChalkLeeKindLookChoice, type ChalkLeeTypeOffers
} from "./blockTypeMenu";
import { chalkLeeCanPut } from "./intoQuestion";
import { openChalkLeePut } from "./putIntoQuestion";
import { ChalkLeeHeadingSplitHandle } from "./ChalkLeeHeadingSplitHandle";
import { chalkLeeKindLookOffer, chalkLeeKindLookRestoreTransaction, chalkLeeKindLookTransaction, chalkLeeKindLookWords } from "./kindLook";
import { CHALKLEE_KNOWLEDGE_KIND_VALUE, chalkLeeBoxKindChoices, chalkLeeBoxKindReader, chalkLeeBoxPick, chalkLeeBoxWordOfChoice } from "./boxKinds";
import { chalkLeeForgetKind, chalkLeeRememberKind, chalkLeeRememberedKinds, type ChalkLeeRememberedKinds } from "./kindMemory";
import { chalkLeeFrameAsTypeTransaction, chalkLeeSetBoxTypeTransaction, chalkLeeUnwrapBoxTransaction } from "./extensions/boxNodes";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { isChalkLeeColumnsRun } from "./columnRegions";
import { chalkLeeSetBlockStyleTransaction } from "./numberedBlocks";
import { chalkLeeStyleKeyLabel } from "./paragraphStyleEdits";
import {
  CHALKLEE_QUESTION_KIND_VALUE, chalkLeeCategoryNameIn, chalkLeeClassKind, chalkLeeQuestionKindChoiceTransaction, chalkLeeQuestionKindName, chalkLeeSetCategoryTransaction, chalkLeeSetQuestionsCategoryTransaction
} from "./questionCategories";
import { chalkLeeCanUnmarkQuestion, chalkLeeQuestionMarkOffer, chalkLeeUnmarkQuestionTransaction } from "./questionMarking";
import { chalkLeeWordsToQuestionsTransaction } from "./wordsToQuestions";
import { chalkLeeLineInsertTarget } from "./lineInsert";
import { chalkLeeFramedChoiceTransaction, chalkLeeFramedTypeOptions } from "./framedTypeChoice";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

/** A kind picked on the paper in 排版, and the block it was picked on: a paragraph's position or a question's. */
export type ChalkLeeTypesetPick = {
  kind: string; label: string; at?: number | null;
  /** The one at `at` is changed by itself; said by the page, or by its having a look of its own. */
  alone?: boolean;
};

/** Room between a tag and the words/frame it is beside, between stacked tags, and between a tag and the scroller edge. */
const GAP = 6, STACK = 4, INSET = 4;
/** How far the pointer goes with the button down before it is a drag selecting words, not a click. */
const DRAG = 4;
/** Keys that move the caret or do nothing to the words, which the tags stay for. */
const MOVING_KEYS = new Set(["Shift", "Alt", "Meta", "Control", "CapsLock", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);
const QUESTIONS = new Set(["question", "questionGroup"]);
const PICTURES = new Set(["image", "imageInline", "graphic"]);
const TABLES = new Set(["table", "tableRow", "tableCell", "tableHeader"]);

const isQuestion = (node: ProseMirrorNode | null | undefined) => Boolean(node && QUESTIONS.has(node.type.name));

/** The outermost question a position is in, which its class belongs to; null outside one. */
export function chalkLeeOutermostQuestionAt(doc: ProseMirrorNode, position: number): number | null {
  const $position = doc.resolve(Math.max(0, Math.min(position, doc.content.size)));
  for (let depth = 1; depth <= $position.depth; depth += 1) {
    if (QUESTIONS.has($position.node(depth).type.name)) return $position.before(depth);
  }
  return isQuestion(doc.nodeAt(position)) ? position : null;
}

/** Where a pick on the paper was made: the question for anything in one, else the paragraph picked. */
export function chalkLeeTypesetPickAt(editor: Editor, element: HTMLElement): number | null {
  const { doc } = editor.state;
  // A box is picked by its frame or title, as the box.
  const boxId = element.matches(".chalklee-box[data-node-id]") ? element.dataset.nodeId : null;
  if (boxId) {
    let found: number | null = null;
    doc.forEach((node, position) => { if (found === null && node.type.name === "box" && node.attrs.id === boxId) found = position; });
    return found;
  }
  const id = element.closest<HTMLElement>(".chalklee-question-object[data-node-id]")?.dataset.nodeId;
  if (id) {
    let found: number | null = null;
    doc.descendants((node, position) => {
      if (found !== null) return false;
      if (isQuestion(node) && node.attrs.id === id) { found = position; return false; }
      return true;
    });
    return found === null ? null : chalkLeeOutermostQuestionAt(doc, found);
  }
  try {
    const inside = editor.view.posAtDOM(element, 0);
    const $inside = doc.resolve(inside);
    if ($inside.parent.isTextblock && $inside.depth > 0) return $inside.before($inside.depth);
    return doc.nodeAt(inside)?.isTextblock ? inside : null;
  } catch {
    return null;
  }
}

/** What 排版 shows picked on a block once its type changed: 标题 2, 正文, a question's class, a kind of box. */
/** What 排版 picks for the block the caret is in: its question's class, or the paragraph's kind. */
export function chalkLeeCaretTypesetPick(state: EditorState): ChalkLeeTypesetPick | null {
  const { $from, from } = state.selection;
  const question = chalkLeeOutermostQuestionAt(state.doc, from);
  if (question !== null) return pickOf(state.doc, question);
  return $from.parent.isTextblock && $from.depth >= 1 ? pickOf(state.doc, $from.before($from.depth)) : null;
}

function pickOf(doc: ProseMirrorNode, at: number): ChalkLeeTypesetPick | null {
  const node = doc.nodeAt(at);
  if (!node) return null;
  if (node.type.name === "box") return chalkLeeBoxPick(doc, at);
  if (isQuestion(node)) {
    const category = chalkLeeQuestionCategoryOf(node.attrs.category);
    return { kind: chalkLeeClassKind(category), label: chalkLeeCategoryNameIn(doc, category), at };
  }
  const kind = chalkLeeStyleKeyFor(node);
  return kind ? { kind, label: chalkLeeStyleKeyLabel(kind, (doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles), at } : null;
}

type Block =
  /** A paragraph, heading or list item. */
  | { type: "paragraph"; at: number; offers: ChalkLeeTypeOffers }
  /** A question; `look`, the caret's paragraph in it formatted by hand. */
  | { type: "question"; at: number; look?: ChalkLeeKindLookChoice | null }
  /** A framed block picked by its frame or title in 排版, or selected whole while writing. */
  | { type: "box"; at: number };

/** The box a position is in, where it starts; null outside one. Boxes are only ever in the paper itself. */
function boxAround(doc: ProseMirrorNode, at: number) {
  const $at = doc.resolve(Math.min(at, doc.content.size));
  return $at.depth >= 1 && $at.node(1).type.name === "box" ? $at.before(1) : null;
}

/** The framed kinds the blocks selected can be made: none where one is a question or they are in a frame already. */
function frameChoices(state: EditorState, remembered: ChalkLeeRememberedKinds) {
  const choices = chalkLeeBoxKindChoices(state.doc, remembered.knowledge);
  return chalkLeeFrameAsTypeTransaction(state, choices[0].word) ? choices : null;
}

/** The type menus list every type at once in a usual window. */
const TYPE_MENU_HEIGHT = 640;

/** What the caret is in while writing: the question it is in, else its paragraph, with what selected words can become. */
function writingBlock(state: EditorState, remembered: ChalkLeeRememberedKinds): Block | null {
  const { selection, doc } = state;
  // A framed block selected whole, by its frame or title, says its kind.
  if (selection instanceof NodeSelection && selection.node.type.name === "box") return { type: "box", at: selection.from };
  // A selected picture's toolbar can reach into the margin, where the tag, drawn over the whole paper, would cover it.
  if (selection instanceof NodeSelection && PICTURES.has(selection.node.type.name)) return null;
  // An empty line has its + there: what goes on it is chosen from that, and the tag would cover it.
  if (chalkLeeLineInsertTarget(state)) return null;
  // A paragraph formatted by hand can give its look to its kind, or take its kind's back.
  const hand = chalkLeeKindLookOffer(state);
  const look = hand ? { label: hand.label, spread: hand.spread } : null;
  const question = chalkLeeOutermostQuestionAt(doc, selection.from);
  if (question !== null) return { type: "question", at: question, look };
  if (!(selection instanceof TextSelection)) return null;
  const { $from } = selection;
  for (let depth = 1; depth <= $from.depth; depth += 1) {
    if (TABLES.has($from.node(depth).type.name)) return null;
  }
  if (!$from.parent.isTextblock || $from.depth < 1) return null;
  return { type: "paragraph", at: $from.before($from.depth), offers: {
    make: chalkLeeQuestionMarkOffer(state)?.kind === "make", frames: frameChoices(state, remembered), questionKinds: remembered.question, look
  } };
}

/** Where a box's tag goes: beside its title, or just above the tag of what it holds where they meet. */
function stackedMiddle(boxMiddle: number, blockMiddle: number, height: number) {
  return Math.abs(boxMiddle - blockMiddle) < height + STACK ? blockMiddle - height - STACK : boxMiddle;
}

/**
 * What the tags show, read all at once with where they go, so a tag never says what the next block is while still
 * beside the one before. `middle` is the middle of the line a tag is beside, `right` where it ends and `min` the
 * furthest left it may start: it is placed from its size before it is drawn, as what it says changes how wide it is.
 */
type Shown = {
  block: Block;
  value: string;
  options: AppSelectOption[];
  middle: number;
  /** Where the tags' right edge goes, in the left margin; or, `left`, their left edge, in the right margin. */
  right: number;
  left?: number;
  min: number;
  max: number;
  /** The framed block the block is in, its tag beside the frame's title, in the margin nearer the frame. */
  box: { at: number; middle: number; right: number; left?: number; value: string; options: AppSelectOption[] } | null;
};

/**
 * The tags in the page margin that say what a block is and change it from their menus (the left margin, or the right
 * one for a block in the last of two or three columns): beside the first line of the paragraph or question the caret
 * is in while writing, and of the block picked in 排版. A paragraph says 正文, 标题 2 or a list; a question its kind,
 * 普通题 or 例题; a framed block its own, 方法, beside its title. Selected words can be made 题目 or any kind of knowledge
 * from the paragraph's tag, and put into a question (放进题目) from every one. They step aside while the teacher types or
 * drags, and come back when the pointer moves.
 */
export function ChalkLeeBlockTypeTag({ editor, active, typesetting, pick, shortcut, kindShortcut, typesetKey, onTypeset, onRepick, onNotice }: {
  editor: Editor;
  active: boolean;
  typesetting: boolean;
  /** In 排版, the kind picked on the paper; the tags show only when it was picked on a block. */
  pick: ChalkLeeTypesetPick | null;
  shortcut(level: number): string;
  /** How the key of the kind of question at this place in the menu is written, as ⌥1: a key for writing, not for 排版. */
  kindShortcut?(digit: number): string;
  /** How the key into 排版 is written. */
  typesetKey?: string;
  /** While writing, 调整样式: 排版 with the block's kind picked. */
  onTypeset?(pick: ChalkLeeTypesetPick): void;
  /** In 排版, the kind the block is once its type changed, so what is picked follows it. */
  onRepick(pick: ChalkLeeTypesetPick | null): void;
  onNotice(notice: string): void;
}) {
  const blockRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const quietRef = useRef(false);
  // The kinds the teacher added before, read as a menu opens or one is added.
  const rememberedRef = useRef<ChalkLeeRememberedKinds>(chalkLeeRememberedKinds());
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const shortcutRef = useRef(shortcut);
  shortcutRef.current = shortcut;
  const kindShortcutRef = useRef(kindShortcut);
  kindShortcutRef.current = kindShortcut;
  // 调整样式 is offered while writing; in 排版 the block's kind is picked already.
  const typesetOfferRef = useRef<{ shortcut?: string } | null>(null);
  typesetOfferRef.current = !typesetting && onTypeset ? { shortcut: typesetKey } : null;
  // 更多, chosen in a menu: every type is listed until a type is chosen or the tag moves to another block.
  const moreRef = useRef(false);
  const remeasureRef = useRef<() => void>(() => undefined);
  const showMore = () => { moreRef.current = true; remeasureRef.current(); };
  // Each menu opens with the usual types; 更多 lists the rest until it closes.
  const opened = () => {
    const more = moreRef.current, before = rememberedRef.current;
    moreRef.current = false;
    rememberedRef.current = chalkLeeRememberedKinds();
    if (more || JSON.stringify(before) !== JSON.stringify(rememberedRef.current)) remeasureRef.current();
  };
  /** × beside a kind only remembered: the menus list it no longer. */
  const forget = (option: AppSelectOption) => {
    const question = option.value.startsWith(CHALKLEE_QUESTION_KIND_VALUE);
    chalkLeeForgetKind(question ? "question" : "knowledge", option.label);
    rememberedRef.current = chalkLeeRememberedKinds();
    remeasureRef.current();
  };
  /** A kind whose name the teacher wrote is offered in every document from now on. */
  const remember = (choice: string) => {
    const question = choice.startsWith(CHALKLEE_QUESTION_KIND_VALUE) ? chalkLeeQuestionKindName(choice.slice(CHALKLEE_QUESTION_KIND_VALUE.length)) : null;
    const knowledge = choice.startsWith(CHALKLEE_KNOWLEDGE_KIND_VALUE) ? chalkLeeBoxWordOfChoice(choice) : null;
    if (question) chalkLeeRememberKind("question", question);
    else if (knowledge) chalkLeeRememberKind("knowledge", knowledge);
    rememberedRef.current = chalkLeeRememberedKinds();
  };

  const shownBlock = (): Block | null => {
    if (typesetting) {
      const at = pickRef.current?.at;
      const node = typeof at === "number" ? editor.state.doc.nodeAt(at) : null;
      if (!node || typeof at !== "number") return null;
      if (node.type.name === "box") return { type: "box", at };
      if (isQuestion(node)) return { type: "question", at };
      // What a block can be made is the same as while writing with the caret in it.
      if (!node.isTextblock) return null;
      const written = writingBlock(editor.state.apply(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at + 1))), rememberedRef.current);
      return { type: "paragraph", at, offers: written?.type === "paragraph" ? written.offers : {} };
    }
    return editor.isEditable ? writingBlock(editor.state, rememberedRef.current) : null;
  };

  // In 排版 the caret is wherever writing left it: a paragraph's choices are read as if it were in the block picked.
  const readFor = (block: Block) => typesetting && block.type === "paragraph"
    ? editor.state.apply(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, block.at + 1)))
    : editor.state;

  useEffect(() => {
    const root = blockRef.current, scroller = root?.parentElement;
    if (!root || !scroller || !active || editor.isDestroyed) { setShown(null); return; }
    const paper = scroller.querySelector<HTMLElement>(".chalklee-paper");
    let frame = 0, dragging = false, lastAt = -1;
    /**
     * The middle of the first line of the block at `at` on the screen, and the left of what holds it: the frame drawn
     * just outside a question, or the box it is in.
     */
    const firstLine = (at: number) => {
      const node = editor.state.doc.nodeAt(at);
      const dom = editor.view.nodeDOM(at);
      if (!node || !(dom instanceof HTMLElement)) return null;
      const box = dom.getBoundingClientRect();
      let coords: { left: number; top: number; bottom: number } | null = null;
      try {
        coords = editor.view.coordsAtPos(node.isTextblock ? at + 1 : TextSelection.near(editor.state.doc.resolve(at + 1)).from);
      } catch { coords = null; }
      const middle = coords ? (coords.top + coords.bottom) / 2 : box.top + 12;
      /**
       * An element's left beside the first line: in columns a block can begin at the foot of one column and go on in the
       * next, and its box then spans both; the piece the first line is in is the one that counts.
       */
      const pieceOf = (element: Element) => {
        const pieces = [...element.getClientRects()];
        if (!coords || pieces.length < 2) return element.getBoundingClientRect();
        return pieces.find(rect => rect.top - 1 <= middle && middle <= rect.bottom + 1 && rect.left - 1 <= coords!.left && coords!.left <= rect.right + 1)
          ?? element.getBoundingClientRect();
      };
      const leftOf = (element: Element) => pieceOf(element).left;
      let left = leftOf(dom), right = pieceOf(dom).right;
      const holders: HTMLElement[] = [];
      // A question is drawn by the object inside its node's element; a box holds the paragraphs in it.
      const object = dom.querySelector<HTMLElement>(":scope > .chalklee-question-object");
      if (object) holders.push(object);
      const pickBox = object?.querySelector<HTMLElement>(":scope > .chalklee-question-object-head > .chalklee-question-pick");
      if (pickBox) left = Math.min(left, pickBox.getBoundingClientRect().left);
      for (let element: HTMLElement | null = dom; element && element !== editor.view.dom; element = element.parentElement) holders.push(element);
      for (const element of holders) {
        const before = getComputedStyle(element, "::before");
        const outset = Math.max(0, -(Number.parseFloat(before.left) || 0));
        left = Math.min(left, leftOf(element) - outset);
        right = Math.max(right, pieceOf(element).right + Math.max(0, -(Number.parseFloat(before.right) || 0)));
        // A badge (【变式1-1】) may hang out into the margin, left of its frame.
        const badge = element.querySelector<HTMLElement>(":scope > .chalklee-question-frame-label")?.getBoundingClientRect();
        if (badge?.width) left = Math.min(left, badge.left);
      }
      return { middle, left, right, column: columnOf(coords ? coords.left : box.left + 1, dom) };
    };
    /**
     * The column a point is in, and the margin nearer it: the tags of a block in the first column, or the only one, stand
     * in the left margin; of one in the last column, in the right; never over the words of the column beside it. The
     * columns are the paper's, or those of the box the block is in.
     */
    const columnOf = (x: number, block: HTMLElement) => {
      const held = block.parentElement?.closest<HTMLElement>(".chalklee-box[data-box-columns] > .chalklee-box-content > [data-node-view-content-react]");
      const content = held && getComputedStyle(held).columnCount !== "auto" ? held : editor.view.dom as HTMLElement;
      const rect = content.getBoundingClientRect();
      const style = getComputedStyle(content);
      const count = Number.parseInt(style.columnCount, 10);
      // The paper is zoomed by a transform: the box on screen against the one laid out.
      const scale = content.offsetWidth ? rect.width / content.offsetWidth : 1;
      const padLeft = (Number.parseFloat(style.paddingLeft) || 0) * scale;
      const left = rect.left + padLeft;
      const right = rect.right - (Number.parseFloat(style.paddingRight) || 0) * scale;
      if (!(count > 1)) return { left, right, side: "left" as const };
      const gap = (Number.parseFloat(style.columnGap) || 0) * scale;
      const width = (right - left - gap * (count - 1)) / count;
      const index = Math.max(0, Math.min(count - 1, Math.floor((x - left + gap / 2) / (width + gap))));
      const start = left + index * (width + gap);
      return { left: start, right: start + width, side: index >= count / 2 ? "right" as const : "left" as const };
    };
    /** Where a box's tag goes: beside its title, or its first line where it has none. */
    const titleLine = (at: number) => {
      const line = firstLine(at);
      const dom = editor.view.nodeDOM(at);
      const element = dom instanceof HTMLElement ? dom.matches(".chalklee-box") ? dom : dom.querySelector<HTMLElement>(":scope > .chalklee-box") : null;
      const title = element?.querySelector<HTMLElement>(":scope > .chalklee-question-frame-label")?.getBoundingClientRect();
      return line && title?.height ? { ...line, middle: (title.top + title.bottom) / 2 } : line;
    };
    const measure = () => {
      frame = 0;
      const menuOpen = [root, boxRef.current].some(element => element && (element.querySelector("[aria-expanded='true']") || element.contains(document.activeElement)));
      // A box's title, where it is renamed, is on the paper too: the box selected whole has its tag while it is.
      const focused = typesetting || editor.view.hasFocus() || editor.view.dom.contains(document.activeElement) || menuOpen;
      let block = !dragging && (!quietRef.current || menuOpen) && focused ? shownBlock() : null;
      // A paragraph of 正文 in a frame is of that framed type: the frame's tag is its tag, not a 正文 beneath it.
      if (block?.type === "paragraph" && !typesetting && !block.offers?.look) {
        const framed = boxAround(editor.state.doc, block.at);
        if (framed !== null && chalkLeeParagraphTypeValue(editor.state) === "paragraph") {
          block = { type: "box", at: framed };
        }
      }
      const node = block ? editor.state.doc.nodeAt(block.at) : null;
      const line = block ? block.type === "box" ? titleLine(block.at) : firstLine(block.at) : null;
      if (!block || !node || !line) { setShown(null); return; }
      const bounds = scroller.getBoundingClientRect();
      const offsetTop = scroller.scrollTop - bounds.top - scroller.clientTop;
      const offsetLeft = scroller.scrollLeft - bounds.left - scroller.clientLeft;
      // Placed in the scroll container's own content coordinates, right beside the text/frame so it stays in view at
      // every zoom level (including zoomed-in editing), and the compositor scrolls it in lock-step with the paper.
      // Of the knowledge frames beside the line, those of its own column: one in the column before is not its.
      const frames = [...scroller.querySelectorAll<HTMLElement>(".chalklee-knowledge-frame")].map(element => element.getBoundingClientRect())
        .filter(box => box.top <= line.middle && line.middle <= box.bottom && box.right > line.column.left && box.left < line.column.right);
      const textLeft = Math.min(line.column.left, line.left, ...frames.map(box => box.left)) - (typesetting ? 4 : 0);
      const textRight = Math.max(line.column.right, line.right, ...frames.map(box => box.right)) + (typesetting ? 4 : 0);
      const middle = line.middle + offsetTop;
      // A box has its tag beside its title, or just above the tag of the paragraph or question in it where they meet.
      // A question in a run of the paper in columns is in no frame: its own tag says all there is.
      const around = block.type === "box" ? null : boxAround(editor.state.doc, block.at);
      const boxAt = around !== null && block.type === "question" && isChalkLeeColumnsRun(editor.state, editor.state.doc.nodeAt(around)!) ? null : around;
      const boxTitle = boxAt === null ? null : titleLine(boxAt);
      const boxNode = boxAt === null ? null : editor.state.doc.nodeAt(boxAt);
      const boxValue = boxNode ? chalkLeeBoxKindReader(editor.state.doc)(boxNode.attrs).key : "";
      const box: Shown["box"] = boxAt !== null && boxTitle ? {
        at: boxAt, middle: boxTitle.middle + offsetTop, value: boxValue,
        right: Math.round(Math.min(boxTitle.column.left, boxTitle.left, ...boxTitle.column.side === line.column.side ? [textLeft] : []) - GAP + offsetLeft),
        ...boxTitle.column.side === "right" ? { left: Math.round(Math.max(boxTitle.column.right, boxTitle.right, textRight) + GAP + offsetLeft) } : {},
        options: chalkLeeFramedTypeOptions(editor.state, boxAt, { remembered: rememberedRef.current, more: moreRef.current, shortcut: shortcutRef.current, typeset: typesetOfferRef.current })
      } : null;
      const read = readFor(block), put = typesetting ? null : chalkLeeCanPut(editor.state);
      if (lastAt !== block.at) { lastAt = block.at; moreRef.current = false; }
      setShown({
        block,
        value: block.type === "question" ? chalkLeeQuestionTypeValue(node.attrs.category) : block.type === "box" ? chalkLeeBoxKindReader(editor.state.doc)(node.attrs).key
          : chalkLeeParagraphTypeValue(read),
        options: block.type === "question"
          ? chalkLeeQuestionTypeOptions(editor.state, { unmarkable: chalkLeeCanUnmarkQuestion(editor.state, block.at), put, look: block.look, typeset: typesetOfferRef.current, kinds: rememberedRef.current.question, shortcut: typesetting ? undefined : kindShortcutRef.current })
          : block.type === "box" ? chalkLeeFramedTypeOptions(editor.state, block.at, { put, remembered: rememberedRef.current, more: moreRef.current, shortcut: shortcutRef.current, typeset: typesetOfferRef.current })
          : chalkLeeParagraphTypeOptions(read, { ...block.offers, put, more: moreRef.current, shortcut: shortcutRef.current, kindShortcut: typesetting ? undefined : kindShortcutRef.current, typeset: typesetOfferRef.current }),
        middle,
        right: Math.round(textLeft - GAP + offsetLeft),
        ...line.column.side === "right" ? { left: Math.round(textRight + GAP + offsetLeft) } : {},
        min: INSET,
        max: scroller.scrollLeft + scroller.clientWidth - INSET,
        box
      });
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    remeasureRef.current = measure;
    // A click moves the tag to where the caret lands; only a drag selecting words sends it away until the button is up.
    let pressed: { x: number; y: number } | null = null;
    const down = (event: MouseEvent) => { if (event.button === 0 && !typesetting) pressed = { x: event.clientX, y: event.clientY }; };
    const up = () => { pressed = null; if (dragging) { dragging = false; schedule(); } };
    // While the teacher types, the tags step aside; moving the caret by keys takes them along, and moving the pointer
    // brings them back.
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || MOVING_KEYS.has(event.key)) return;
      if (!quietRef.current) { quietRef.current = true; schedule(); }
    };
    const pointer = (event: PointerEvent) => {
      if (pressed && !dragging && event.buttons & 1 && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG) {
        dragging = true;
        setShown(null);
      }
      if (quietRef.current) { quietRef.current = false; schedule(); }
    };
    const dom = editor.view.dom;
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(scroller);
    if (paper) resize?.observe(paper);
    dom.addEventListener("mousedown", down);
    dom.addEventListener("keydown", key);
    window.addEventListener("mouseup", up, true);
    window.addEventListener("pointermove", pointer, { passive: true });
    window.addEventListener("resize", schedule);
    paper?.addEventListener("chalklee:viewport-change", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    editor.on("selectionUpdate", schedule);
    editor.on("transaction", schedule);
    editor.on("focus", schedule);
    editor.on("blur", schedule);
    schedule();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      resize?.disconnect();
      dom.removeEventListener("mousedown", down);
      dom.removeEventListener("keydown", key);
      window.removeEventListener("mouseup", up, true);
      window.removeEventListener("pointermove", pointer);
      window.removeEventListener("resize", schedule);
      paper?.removeEventListener("chalklee:viewport-change", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      editor.off("selectionUpdate", schedule);
      editor.off("transaction", schedule);
      editor.off("focus", schedule);
      editor.off("blur", schedule);
    };
  }, [editor, active, typesetting, pick]);

  // Each tag ends short of the words whatever it says: it is placed from its size before it is drawn, and again once
  // its words are, as the font may come later.
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useLayoutEffect(() => {
    const place = () => {
      const current = shownRef.current, block = blockRef.current;
      if (!current || !block) return;
      const height = block.offsetHeight;
      const across = (element: HTMLElement, { left, right }: { left?: number; right: number }) => left === undefined
        ? Math.max(current.min, right - element.offsetWidth)
        : Math.max(current.min, Math.min(left, current.max - element.offsetWidth));
      block.style.left = `${across(block, current)}px`;
      block.style.top = `${Math.round(current.middle - height / 2)}px`;
      const element = boxRef.current;
      if (current.box && element) {
        const beside = (current.box.left === undefined) === (current.left === undefined);
        element.style.left = `${across(element, current.box)}px`;
        element.style.top = `${Math.round((beside ? stackedMiddle(current.box.middle, current.middle, height) : current.box.middle) - element.offsetHeight / 2)}px`;
      }
    };
    place();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    for (const element of [blockRef.current, boxRef.current]) if (element) resize?.observe(element);
    return () => resize?.disconnect();
  }, [shown]);

  const run = (transaction: Transaction | null | undefined) => {
    if (!transaction) return false;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
    return true;
  };
  const focusBack = () => { if (!typesetting && !editor.isDestroyed) editor.view.focus(); };
  /** 正文 for a framed block: its frame goes, what it held stays where it was, one place up. */
  const unwrapBox = (boxAt: number, innerAt: number | null) => {
    if (!run(chalkLeeUnwrapBoxTransaction(editor.state, boxAt))) return;
    if (typesetting) onRepick(pickOf(editor.state.doc, innerAt === null ? boxAt : innerAt - 1));
  };
  /** A framed block's tag: another kind of its own, or 正文. */
  const chooseBox = (boxAt: number, innerAt: number | null, choice: string) => {
    if (choice === "paragraph") { unwrapBox(boxAt, innerAt); return; }
    const word = chalkLeeBoxWordOfChoice(choice);
    if (word) {
      if (!run(chalkLeeSetBoxTypeTransaction(editor.state, boxAt, word))) return;
      remember(choice);
      if (typesetting) onRepick(pickOf(editor.state.doc, innerAt === null ? boxAt : innerAt));
      return;
    }
    // Any other type, for everything the frame holds.
    const result = chalkLeeFramedChoiceTransaction(editor.state, boxAt, choice);
    if (!result || !run(result.transaction)) return;
    remember(choice);
    if (result.notice) onNotice(result.notice);
    if (typesetting) onRepick(pickOf(editor.state.doc, boxAt));
  };
  /** 所有标题 2 都改成这样, or back to 标题 2's look, for the paragraph the caret is in. */
  const chooseLook = (choice: string) => {
    const offer = chalkLeeKindLookOffer(editor.state);
    if (!offer) return;
    if (choice === CHALKLEE_TYPE_LOOK_RESTORE) { run(chalkLeeKindLookRestoreTransaction(editor.state, offer.at)); return; }
    const result = chalkLeeKindLookTransaction(editor.state, offer.at);
    if (result && run(result.transaction)) onNotice(chalkLeeKindLookWords(result.label).done);
  };
  const chooseQuestion = (at: number, choice: string) => {
    const question = editor.state.doc.nodeAt(at);
    if (!question) return;
    if (choice === CHALKLEE_TYPE_LOOK_SPREAD || choice === CHALKLEE_TYPE_LOOK_RESTORE) { chooseLook(choice); return; }
    if (choice === "paragraph") {
      // Read as a question by mistake, it goes back to words, its number in them.
      if (!run(chalkLeeUnmarkQuestionTransaction(editor.state, at))) return;
      dispatchChalkLeeFreeAuthoringStatus(editor.view, "question-unmarked");
    } else {
      const ids = new Set([String(question.attrs.id)]);
      if (run(chalkLeeQuestionKindChoiceTransaction(editor.state, choice, (state, category) => chalkLeeSetQuestionsCategoryTransaction(state, ids, category)?.transaction))) remember(choice);
    }
    if (typesetting) onRepick(pickOf(editor.state.doc, at));
  };
  const chooseParagraph = (at: number, choice: string) => {
    // In 排版 done as it is while writing, with the caret in the block picked.
    if (typesetting) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at + 1)));
    const { state } = editor;
    if (choice === CHALKLEE_TYPE_LOOK_SPREAD || choice === CHALKLEE_TYPE_LOOK_RESTORE) chooseLook(choice);
    else {
      // Words are read as questions the way a pasted paper is: those selected, or the question around the caret.
      const word = chalkLeeBoxWordOfChoice(choice), questions = word ? null : chalkLeeWordsToQuestionsTransaction(state, choice);
      if (run(word ? chalkLeeFrameAsTypeTransaction(state, word) : questions?.transaction ?? chalkLeeSetBlockStyleTransaction(state, choice))) {
        remember(choice);
        if (questions) onNotice(questions.notice);
      }
    }
    if (typesetting) onRepick(pickOf(editor.state.doc, at));
  };

  const hidden = { left: 0, top: 0, visibility: "hidden", pointerEvents: "none" } as const;
  const block = shown?.block ?? null;
  const box = shown?.box ?? null;
  const splitHandle = typesetting && block?.type === "paragraph" && editor.state.doc.nodeAt(block.at)?.type.name === "heading";
  return <>
    {splitHandle ? <ChalkLeeHeadingSplitHandle editor={editor} at={block.at} /> : null}
    <div ref={blockRef} className="chalklee-block-type-tag" style={shown ? undefined : hidden}
      data-value={shown ? shown.value : undefined} aria-hidden={shown ? undefined : true}>
      {shown && block ? <AppSelect className="chalklee-type-tag" label="段落类型" menuHeight={TYPE_MENU_HEIGHT} onOpen={opened} onRemoveOption={forget} title="段落类型" menuWidth="fit"
        value={shown.value} options={shown.options}
        onChange={choice => {
          if (choice === CHALKLEE_TYPE_MORE) { showMore(); return; }
          if (choice === CHALKLEE_TYPE_TYPESET) { const picked = pickOf(editor.state.doc, block.at); if (picked) onTypeset?.(picked); return; }
          // Its panel takes the keyboard, and gives it back to the paper.
          if (choice === CHALKLEE_TYPE_PUT) { openChalkLeePut(editor.view, blockRef.current!); return; }
          if (block.type === "question") chooseQuestion(block.at, choice);
          else if (block.type === "box") chooseBox(block.at, null, choice);
          else chooseParagraph(block.at, choice);
          focusBack();
        }} /> : null}
    </div>
    <div ref={boxRef} className="chalklee-block-type-tag" style={box ? undefined : hidden} aria-hidden={box ? undefined : true}>
      {box && block ? <AppSelect className="chalklee-type-tag" label="段落类型" menuHeight={TYPE_MENU_HEIGHT} onOpen={opened} onRemoveOption={forget} title="段落类型" menuWidth="fit"
        value={box.value} options={box.options}
        onChange={choice => {
          if (choice === CHALKLEE_TYPE_MORE) { showMore(); return; }
          if (choice === CHALKLEE_TYPE_TYPESET) { const picked = pickOf(editor.state.doc, box.at); if (picked) onTypeset?.(picked); return; }
          chooseBox(box.at, block.at, choice);
          focusBack();
        }} /> : null}
    </div>
  </>;
}
