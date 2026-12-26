import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { DOMParser, DOMSerializer, Fragment, Slice, type Mark, type Node as ProseMirrorNode, type ParseOptions, type Schema, type TagParseRule } from "@tiptap/pm/model";
import type { EditorProps } from "@tiptap/pm/view";
import { chalkLeeNumberStart, chalkLeeSvgText, isChalkLeeSvgText, sameSvgLabelKinds, type ChalkLeeDocument } from "@chalklee/format";
import { chalkLeeNumberWithStart } from "../../../shared/document/numbering";
import { remapPictureAnchors } from "../../../shared/document/pictureAnchor";
import { QUESTION_STYLE_TABLES, type QuestionOrigin } from "../../../shared/questionBank/questionCopy";
import type { ChalkLeeImageAsset } from "./imageDisplayUrls";
import { imageFromDataUrl } from "./imageFiles";
import { pastePictures } from "./imagePaste";
import { UNKNOWN_ATTRS } from "./unknownAttrs";

type Attrs = Record<string, unknown>;

/** The document an editor writes into: it has to hold every style and picture that what is pasted names. */
export interface ChalkLeePasteDocument {
  appearance(): ChalkLeeDocument["appearance"];
  pictures(): Iterable<readonly [id: string, picture: ChalkLeeImageAsset]>;
  /** Adds a picture and returns the name it has there. */
  addPicture(picture: ChalkLeeImageAsset): string;
  /** Its file; questions copied out of it are known to come from there. */
  file?(): ChalkLeeCopyFile | null;
  /** Where a question of it came from, when that was another document. */
  originOf?(questionId: string): QuestionOrigin | null;
  /** Notes where a question about to be pasted comes from. One that is not pasted after all is dropped on saving. */
  noteOrigin?(questionId: string, origin: QuestionOrigin): void;
}

/** A document's file: its full path, and the path in its workspace that the library knows it by. */
export interface ChalkLeeCopyFile { path: string; relativePath: string }

/** The folder of a file's workspace, for telling whether two files are in the same one. */
const workspaceOf = ({ path, relativePath }: ChalkLeeCopyFile) => path.slice(0, path.length - relativePath.length);

/** One copy or cut: what its nodes carry beyond their HTML, and the editor it was made in. */
type Copy = {
  key: string; cut: boolean; source: object; attrs: Attrs[]; blanks: Set<unknown>;
  file: ChalkLeeCopyFile | null;
  /** The group the selection was inside, whose subquestions were copied without it. */
  groupId: string | null;
  /** Where its questions had come from themselves, by their IDs. */
  origins: Map<unknown, QuestionOrigin>;
};

/**
 * A question's score, tags, note and the like are not drawn in its HTML. A copy keeps them here, in this window, and
 * the clipboard carries only a reference: what a teacher notes on a question does not leave with a paste into a chat
 * or another application. A clipboard history can bring back one of the last copies.
 */
const copies: Copy[] = [];
const KEPT_COPIES = 20;
const REFERENCE = "data-chalklee-copied";
/** The size, font and colours of copied words as the document has them; their CSS, like that of text from elsewhere, is not read. */
const TEXT_STYLE = "data-chalklee-text";

/** Pictures and formulas write all they have into their HTML, pictures apart from the row they were in. */
const COMPLETE = new Set(["text", "image", "graphic", "mathInline", "blockMath"]);
/** A pasted line does not start a piece of knowledge, and what a later version wrote stays with the original. */
const LEFT_OUT = new Set(["id", "knowledge", UNKNOWN_ATTRS]);
const OBJECT = "[data-chalklee-image], [data-chalklee-blank], [data-chalklee-inline-math]";
const QUESTIONS = new Set(["question", "questionGroup"]);
const PICTURES = new Set(["image", "imageInline"]);

/** An anchor can refer to a paragraph later in the slice. Resolve it once
 * the copied blocks have their own ids, before they enter the destination. */
function placePictureReferences(slice: Slice, ids: ReadonlyMap<string, string>) {
  const place = (node: ProseMirrorNode): ProseMirrorNode => {
    if (node.childCount) return node.copy(Fragment.fromArray(node.children.map(place)));
    if (!PICTURES.has(node.type.name)) return node;
    const attrs = { ...node.attrs };
    remapPictureAnchors(attrs, ids);
    if (attrs.besideQuestionId) {
      attrs.besideQuestionId = ids.get(attrs.besideQuestionId) ?? null;
      if (!attrs.besideQuestionId) attrs.offsetYPt = null;
    }
    return node.type.create(attrs, null, node.marks);
  };
  return new Slice(Fragment.fromArray(slice.content.content.map(place)), slice.openStart, slice.openEnd);
}

/**
 * A pasted picture brings its bytes, and they decide which of the document's pictures it is: converted papers name
 * theirs alike (source_image_7), so the name alone would leave it without a picture or show another one.
 */
function placedPicture(attrs: Attrs, into: ChalkLeePasteDocument): Attrs {
  const picture = typeof attrs.src === "string" ? imageFromDataUrl(attrs.src) : null;
  if (!picture) return attrs;
  const { mediaType, data } = picture;
  const same = [...into.pictures()].filter(([, held]) => held.mediaType === mediaType && held.data.length === data.length && held.data.every((byte, index) => byte === data[index]));
  const assetId = (same.find(([id]) => id === attrs.assetId) ?? same[0])?.[0] ?? into.addPicture(picture);
  const labels = attrs.svgText;
  const matches = isChalkLeeSvgText(labels) && mediaType === "image/svg+xml"
    && sameSvgLabelKinds(chalkLeeSvgText(new TextDecoder().decode(data)), labels);
  return { ...attrs, assetId, src: null, svgText: matches ? labels : null };
}

const setAttrs = (attrs: Attrs) => Object.fromEntries(Object.entries(attrs).filter(([name, value]) => value !== null && name !== UNKNOWN_ATTRS));

/** The style written on copied words; anything the format would not take is left out. */
function copiedTextStyle(element: HTMLElement): Attrs {
  let given: unknown;
  try { given = JSON.parse(element.getAttribute(TEXT_STYLE) ?? "null"); } catch { return {}; }
  if (!given || typeof given !== "object") return {};
  const { fontFamily, fontSizePt, color, backgroundColor, fontWeight, emphasis } = given as Attrs;
  const isColor = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value);
  return {
    ...(typeof fontFamily === "string" && fontFamily && !/[;{}]/.test(fontFamily) ? { fontFamily } : {}),
    ...(typeof fontSizePt === "number" && fontSizePt > 0 ? { fontSizePt } : {}),
    ...(isColor(color) ? { color } : {}), ...(isColor(backgroundColor) ? { backgroundColor } : {}),
    ...(fontWeight === "normal" ? { fontWeight } : {}), ...(emphasis === "dot" ? { emphasis } : {})
  };
}

function carried(node: ProseMirrorNode): Attrs | null {
  if (COMPLETE.has(node.type.name)) return null;
  // HTML says only that it stands in a line, not how it was placed before.
  if (node.type.name === "imageInline") return { layout: node.attrs.layout };
  const defined = node.type.spec.attrs ?? {};
  const attrs = Object.entries(node.attrs).filter(([name, value]) =>
    !LEFT_OUT.has(name) && !name.startsWith("runtime") && name !== "columnWidthsPt" && value !== (defined[name] as { default?: unknown }).default);
  // (A table writes its column widths into its HTML, unless only some of the columns were copied.)
  // A question pasted where it was cut from is the same one, and a blank is named by the question that answers it.
  if (QUESTIONS.has(node.type.name) || node.type.name === "blank") attrs.push(["id", node.attrs.id]);
  return attrs.length ? Object.fromEntries(attrs) : null;
}

/** The schema's own HTML, with a reference on every node that carries more than it shows. */
function copySerializer(schema: Schema, begin: () => Copy, originOf: ChalkLeePasteDocument["originOf"]) {
  const stock = DOMSerializer.fromSchema(schema);
  let copy: Copy | null = null;
  const nodes = Object.fromEntries(Object.entries(stock.nodes).map(([name, write]) => [name, (node: ProseMirrorNode) => {
    const spec = write(node), attrs = carried(node);
    if (!copy || !attrs || !Array.isArray(spec)) return spec;
    if (name === "blank") copy.blanks.add(node.attrs.id);
    const origin = QUESTIONS.has(name) && originOf ? originOf(String(node.attrs.id)) : null;
    if (origin) copy.origins.set(node.attrs.id, origin);
    const reference = { [REFERENCE]: `${copy.key}:${copy.attrs.push(attrs) - 1}` };
    const [tag, first, ...rest] = spec as [string, ...unknown[]];
    return first !== null && typeof first === "object" && !Array.isArray(first) && !("nodeType" in first)
      ? [tag, { ...first, ...reference }, ...rest] : [tag, reference, ...spec.slice(1)];
  }])) as DOMSerializer["nodes"];
  const marks = { ...stock.marks, textStyle: (mark: Mark, inline: boolean) => {
    const spec = stock.marks.textStyle(mark, inline) as [string, Attrs, 0];
    return [spec[0], { ...spec[1], [TEXT_STYLE]: JSON.stringify(setAttrs(mark.attrs)) }, 0] as const;
  } } as DOMSerializer["marks"];
  const written = new DOMSerializer(nodes, marks);
  return new class extends DOMSerializer {
    serializeFragment(...args: Parameters<DOMSerializer["serializeFragment"]>) {
      copy = begin();
      try { return written.serializeFragment(...args); } finally { copy = null; }
    }
  }(nodes, marks);
}

/** Questions the last paste put back into the paper they came from: of no class there, they take none from where they land. */
let placedHere = new Set<unknown>();
export const chalkLeePastedWhereItWas = (id: unknown) => placedHere.has(id);

function carriedBy(element: Element | null | undefined) {
  const [key, index] = (element?.getAttribute(REFERENCE) ?? "").split(":");
  const copy = key ? copies.find(candidate => candidate.key === key) : undefined, attrs = copy?.attrs[Number(index)];
  return copy && attrs ? { copy, attrs } : null;
}

type QuestionNumber = { mode?: string; label?: unknown } | null | undefined;

function pastedNumber(number: QuestionNumber, element: Element, moved: boolean, here: boolean) {
  if (number?.mode !== "fixed") return number;
  const group = element.parentElement?.closest("[data-chalklee-question-group]");
  // A group's own numbers, (1) and (2), come along with it, unless they are the paper's.
  if (!moved) return group && (carriedBy(group)?.attrs.number as QuestionNumber)?.mode !== "continue" ? number : { mode: "auto" };
  // 13 is a place in the paper it was cut from; 例1 is a name.
  return here || group || !/^\d+$/.test(String(number.label ?? "").trim()) ? number : { mode: "auto" };
}

/**
 * Numbers begin again at a pasted question only along with what heads its section, as a 第二节 copied with its questions;
 * pasted among others, a question counts on from them.
 */
function pastedStart(number: QuestionNumber, element: Element) {
  if (chalkLeeNumberStart(number) === null) return number;
  for (let part: Element | null = element; part?.parentElement; part = part.parentElement) {
    for (let before = part.previousElementSibling; before; before = before.previousElementSibling) {
      if (!before.matches("[data-chalklee-question], [data-chalklee-question-group]") && (before.textContent?.trim() || before.querySelector(OBJECT))) return number;
    }
  }
  return chalkLeeNumberWithStart(number, null);
}

/**
 * Copying, cutting and pasting with everything a question holds. Cut and pasted, a question is moved: it stays the same
 * question, its number 例1 too. Copied, or pasted once more, it is a new one and counts on from the questions around it.
 * A style the document pasted into does not have is left to that document's default, and a picture it lacks is added.
 */
export function chalkLeeClipboardAttributes(editor: Editor, schema: Schema, into: ChalkLeePasteDocument): Required<Pick<EditorProps, "clipboardParser" | "handleDOMEvents" | "handlePaste">> & { serializer: DOMSerializer } {
  const source = {};
  let cut = false;
  const serializer = copySerializer(schema, () => {
    const { $from } = editor.state.selection;
    let groupId: string | null = null;
    for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type.name === "questionGroup") groupId = String($from.node(depth).attrs.id);
    const copy: Copy = { key: crypto.randomUUID(), cut, source, attrs: [], blanks: new Set(), file: into.file?.() ?? null, groupId, origins: new Map() };
    copies.unshift(copy);
    copies.length = Math.min(copies.length, KEPT_COPIES);
    return copy;
  }, into.originOf);

  /**
   * Copied into another document, a question comes from the one it was copied in. Moved there, or copied within its own
   * document, it only keeps where it had come from itself.
   */
  const originOf = (copy: Copy, id: unknown, moved: boolean): QuestionOrigin | null => {
    if (moved || copy.source === source) return copy.origins.get(id) ?? null;
    const file = into.file?.();
    if (!copy.file || !file || workspaceOf(copy.file) !== workspaceOf(file)) return null;
    if (copy.file.path === file.path) return copy.origins.get(id) ?? null;
    return { relativePath: copy.file.relativePath, questionId: String(id), ...(copy.groupId && copy.groupId !== id ? { groupId: copy.groupId } : {}) };
  };

  let present = new Set<unknown>(), renamed = new Map<unknown, string>();
  const targets = new Map<string, string>();
  let hasReferences = false;
  const read = (element: HTMLElement, type: string): Attrs | null => {
    const found = carriedBy(element);
    if (!found) return null;
    const { copy, attrs } = found;
    const moved = (id: unknown) => copy.cut && !present.has(id);
    const placed = (id: unknown) => {
      if (moved(id)) return id;
      if (!renamed.has(id)) renamed.set(id, `node_${crypto.randomUUID()}`);
      return renamed.get(id);
    };
    const { id, ...own } = attrs, table = QUESTION_STYLE_TABLES[type];
    if (table && typeof own.styleRef === "string" && !(into.appearance()[table] as Record<string, unknown> | undefined)?.[own.styleRef]) delete own.styleRef;
    if (id === undefined) return own;
    if (type === "blank") return { ...own, id: placed(id) };
    if (copy.source === source) placedHere.add(placed(id));
    // A group brings its subquestions; it is the group that comes from somewhere.
    const inGroup = element.parentElement?.closest("[data-chalklee-question-group]");
    const origin = into.noteOrigin && !(inGroup && carriedBy(inGroup)) ? originOf(copy, id, moved(id)) : null;
    if (origin) into.noteOrigin!(String(placed(id)), origin);
    return {
      ...own, id: placed(id), number: pastedStart(pastedNumber(own.number as QuestionNumber, element, moved(id), copy.source === source), element) ?? { mode: "auto" },
      // The blank it answers: copied with it, or still in this paper.
      ...(own.sourceBlankId == null ? {} : { sourceBlankId: copy.blanks.has(own.sourceBlankId) ? placed(own.sourceBlankId)
        : moved(id) && present.has(own.sourceBlankId) ? own.sourceBlankId : null })
    };
  };
  const rules = DOMParser.fromSchema(schema).rules.map(rule => {
    const { node, tag, getAttrs } = rule as TagParseRule;
    // The style of a picture's or a blank's own element is its size, not a style of the text around it.
    // Words with no style of their own left are plain words.
    if (rule.mark && tag === "span" && getAttrs) return { ...rule, getAttrs: (element: HTMLElement) => {
      const attrs = element.matches(OBJECT) ? false : getAttrs(element);
      if (attrs === false || rule.mark !== "textStyle") return attrs;
      const style = setAttrs({ ...attrs, ...copiedTextStyle(element) });
      return Object.keys(style).length ? style : false;
    } } as TagParseRule;
    if (!node || !tag) return rule;
    return { ...rule, getAttrs(element: HTMLElement) {
      const attrs = getAttrs ? getAttrs(element) : rule.attrs;
      if (attrs === false) return false;
      const kept = read(element, node);
      let pasted = kept ? { ...attrs, ...kept } : attrs ?? null;
      // A copy inserted before its source must not take the source's identity.
      // A cut can keep its id once the original has left this document.
      const sourceId = element.getAttribute("data-node-id");
      if (sourceId && schema.nodes[node].spec.attrs?.id) {
        const id = typeof kept?.id === "string" ? kept.id : present.has(sourceId) ? `node_${crypto.randomUUID()}` : sourceId;
        targets.set(sourceId, id);
        pasted = { ...pasted, id };
      }
      if (!pasted || !PICTURES.has(node)) return pasted;
      if (pasted.pictureAnchor || pasted.studentAnchor || pasted.besideQuestionId) hasReferences = true;
      return placedPicture(pasted, into);
    } } as TagParseRule;
  });
  const parser = new class extends DOMParser {
    parseSlice(dom: globalThis.Node, options?: ParseOptions) {
      present = new Set();
      placedHere = new Set();
      renamed = new Map();
      targets.clear();
      hasReferences = false;
      editor.state.doc.descendants(node => { if (node.attrs.id) present.add(node.attrs.id); });
      const slice = super.parseSlice(dom, options);
      return hasReferences ? placePictureReferences(slice, targets) : slice;
    }
  }(schema, rules);

  const starts = (value: boolean) => () => { cut = value; return false; };
  return {
    serializer, clipboardParser: parser,
    handleDOMEvents: { cut: starts(true), copy: starts(false), dragstart: starts(false) },
    handlePaste(view, _event, slice) {
      const tr = pastePictures(view.state, slice, targets);
      if (!tr) return false;
      view.dispatch(tr.scrollIntoView());
      view.dispatch(closeHistory(view.state.tr));
      return true;
    }
  };
}
