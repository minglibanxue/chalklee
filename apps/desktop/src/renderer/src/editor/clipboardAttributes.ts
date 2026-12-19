import type { Editor } from "@tiptap/core";
import { DOMParser, DOMSerializer, type Node as ProseMirrorNode, type ParseOptions, type Schema, type TagParseRule } from "@tiptap/pm/model";
import type { EditorProps } from "@tiptap/pm/view";
import { UNKNOWN_ATTRS } from "./unknownAttrs";

type Attrs = Record<string, unknown>;
/** One copy or cut: what its nodes carry beyond their HTML, and the editor it was made in. */
type Copy = { key: string; cut: boolean; source: object; attrs: Attrs[]; blanks: Set<unknown> };

/**
 * A question's score, tags, note and the like are not drawn in its HTML. A copy keeps them here, in this window, and
 * the clipboard carries only a reference: what a teacher notes on a question does not leave with a paste into a chat
 * or another application. A clipboard history can bring back one of the last copies.
 */
const copies: Copy[] = [];
const KEPT_COPIES = 20;
const REFERENCE = "data-chalklee-copied";

/** Pictures and formulas write all they have into their HTML, pictures apart from the row they were in. */
const COMPLETE = new Set(["text", "image", "graphic", "mathInline", "blockMath"]);
/** A pasted line does not start a piece of knowledge, and what a later version wrote stays with the original. */
const LEFT_OUT = new Set(["id", "knowledge", UNKNOWN_ATTRS]);
const OBJECT = "[data-chalklee-image], [data-chalklee-blank], [data-chalklee-inline-math]";
const QUESTIONS = new Set(["question", "questionGroup"]);

function carried(node: ProseMirrorNode): Attrs | null {
  if (COMPLETE.has(node.type.name)) return null;
  // HTML says only that it stands in a line, not how it was placed before.
  if (node.type.name === "imageInline") return { layout: node.attrs.layout };
  const defined = node.type.spec.attrs ?? {};
  const attrs = Object.entries(node.attrs).filter(([name, value]) =>
    !LEFT_OUT.has(name) && !name.startsWith("runtime") && value !== (defined[name] as { default?: unknown }).default);
  // A question pasted where it was cut from is the same one, and a blank is named by the question that answers it.
  if (QUESTIONS.has(node.type.name) || node.type.name === "blank") attrs.push(["id", node.attrs.id]);
  return attrs.length ? Object.fromEntries(attrs) : null;
}

/** The schema's own HTML, with a reference on every node that carries more than it shows. */
function copySerializer(schema: Schema, begin: () => Copy) {
  const stock = DOMSerializer.fromSchema(schema);
  let copy: Copy | null = null;
  const nodes = Object.fromEntries(Object.entries(stock.nodes).map(([name, write]) => [name, (node: ProseMirrorNode) => {
    const spec = write(node), attrs = carried(node);
    if (!copy || !attrs || !Array.isArray(spec)) return spec;
    if (name === "blank") copy.blanks.add(node.attrs.id);
    const reference = { [REFERENCE]: `${copy.key}:${copy.attrs.push(attrs) - 1}` };
    const [tag, first, ...rest] = spec as [string, ...unknown[]];
    return first !== null && typeof first === "object" && !Array.isArray(first) && !("nodeType" in first)
      ? [tag, { ...first, ...reference }, ...rest] : [tag, reference, ...spec.slice(1)];
  }])) as DOMSerializer["nodes"];
  const written = new DOMSerializer(nodes, stock.marks);
  return new class extends DOMSerializer {
    serializeFragment(...args: Parameters<DOMSerializer["serializeFragment"]>) {
      copy = begin();
      try { return written.serializeFragment(...args); } finally { copy = null; }
    }
  }(nodes, stock.marks);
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
 * Copying, cutting and pasting with everything a question holds. Cut and pasted, a question is moved: it stays the same
 * question, its number 例1 too. Copied, or pasted once more, it is a new one and counts on from the questions around it.
 */
export function chalkLeeClipboardAttributes(editor: Editor, schema: Schema): Required<Pick<EditorProps, "clipboardParser" | "handleDOMEvents">> & { serializer: DOMSerializer } {
  const source = {};
  let cut = false;
  const serializer = copySerializer(schema, () => {
    const copy: Copy = { key: crypto.randomUUID(), cut, source, attrs: [], blanks: new Set() };
    copies.unshift(copy);
    copies.length = Math.min(copies.length, KEPT_COPIES);
    return copy;
  });

  let present = new Set<unknown>(), renamed = new Map<unknown, string>();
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
    const { id, ...own } = attrs;
    if (id === undefined) return own;
    if (type === "blank") return { ...own, id: placed(id) };
    if (copy.source === source) placedHere.add(placed(id));
    return {
      ...own, id: placed(id), number: pastedNumber(own.number as QuestionNumber, element, moved(id), copy.source === source) ?? { mode: "auto" },
      // The blank it answers: copied with it, or still in this paper.
      ...(own.sourceBlankId == null ? {} : { sourceBlankId: copy.blanks.has(own.sourceBlankId) ? placed(own.sourceBlankId)
        : moved(id) && present.has(own.sourceBlankId) ? own.sourceBlankId : null })
    };
  };
  const rules = DOMParser.fromSchema(schema).rules.map(rule => {
    const { node, tag, getAttrs } = rule as TagParseRule;
    // The style of a picture's or a blank's own element is its size, not a style of the text around it.
    if (rule.mark && tag === "span" && getAttrs) return { ...rule, getAttrs: (element: HTMLElement) => element.matches(OBJECT) ? false : getAttrs(element) } as TagParseRule;
    if (!node || !tag) return rule;
    return { ...rule, getAttrs(element: HTMLElement) {
      const attrs = getAttrs ? getAttrs(element) : rule.attrs;
      if (attrs === false) return false;
      const kept = read(element, node);
      return kept ? { ...attrs, ...kept } : attrs ?? null;
    } } as TagParseRule;
  });
  const parser = new class extends DOMParser {
    parseSlice(dom: globalThis.Node, options?: ParseOptions) {
      present = new Set();
      placedHere = new Set();
      renamed = new Map();
      editor.state.doc.descendants(node => { if (QUESTIONS.has(node.type.name) || node.type.name === "blank") present.add(node.attrs.id); });
      return super.parseSlice(dom, options);
    }
  }(schema, rules);

  const starts = (value: boolean) => () => { cut = value; return false; };
  return { serializer, clipboardParser: parser, handleDOMEvents: { cut: starts(true), copy: starts(false), dragstart: starts(false) } };
}
