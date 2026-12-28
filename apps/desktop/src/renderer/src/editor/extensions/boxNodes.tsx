import { Extension, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Palette, Trash2 } from "lucide-react";
import { usePaperToolScale } from "../viewport";
import { useEffect, useRef, useState } from "react";
import { useChalkLeeInspector, useChalkLeePropertiesToggle } from "../inspectorContext";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeFrameNumberTitle, type ChalkLeeBoxFrame } from "@chalklee/format";
import { ChalkLeeNodeViewContent } from "../ChalkLeeNodeViewContent";
import { ChalkLeeFrameLabel, chalkLeeFrameLabelWidthStyle, normalizeChalkLeeFrameLabel } from "../ChalkLeeFrameLabel";
import { chalkLeeBoxAppearance, chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleAppearance, chalkLeeBoxStyleName, chalkLeeClassFrame, type ChalkLeeClassFrame, type ChalkLeeEditorLayout } from "../layoutAppearance";
import { useChalkLeeBoxStylePreview } from "../boxStyles";
import { commonIdAttribute, knowledgeAttribute } from "./nodes";
import { chalkLeeFrameWrapperAttrs, chalkLeeUntitledFrameStyle } from "../questionAppearance";
import { applyChalkLeeFixedNumberRuns } from "../fixedNumberRuns";
import { chalkLeeBoxNumberOf } from "../autoNumbers";
import { chalkLeeBoxStyleShows, chalkLeeBoxStyleUntitledFor, chalkLeeBoxTitleWord, chalkLeeKindName, CHALKLEE_KNOWLEDGE_KIND } from "../../../../shared/document/blockKinds";
import { chalkLeeBoxKindMembers, chalkLeeBoxKindOfKey, chalkLeeBoxKindReader, chalkLeeIsKnowledgeBlock, chalkLeeStyleForBoxKind } from "../boxKinds";
import { knowledgeOnceFramed } from "../../../../shared/questionBank/knowledgeBlocks";
import { chalkLeeKnowledgeDocument } from "../knowledgePieces";
import { chalkLeeTypingInControls, dispatchChalkLeeFreeAuthoringStatus } from "./authoringShared";
import { chalkLeeLiteralNumberSource } from "../numberedBlocks";
import { chalkLeeBoxColumns, chalkLeeBoxColumnsStyle } from "../boxColumns";
import { chalkLeeBoxWrap } from "../boxWrap";
import { ChalkLeeBoxWidthHandle } from "../ChalkLeeBoxWidthHandle";
import { ChalkLeeBoxWrapButtons } from "../ChalkLeeBoxWrapButtons";
import { chalkLeeBoxColumnsTransaction, isChalkLeeColumnsRun } from "../columnRegions";
import { TextColumns } from "../../ui/lucideBackports";

/** Blocks that can go into a box; headings and other boxes stay outside. */
const BOX_CONTENT = new Set(["paragraph", "image", "graphic", "blockMath", "table", "answerLines", "question", "questionGroup"]);

export const ChalkLeeBoxNode = Node.create({
  name: "box",
  group: "block",
  // A paragraph first, as in an option: emptied of its only formula or picture, a box keeps a line to write in.
  content: "paragraph (questionBlock | boxQuestion)* | (questionBlock | boxQuestion)+",
  isolating: true,
  allowGapCursor: true,
  defining: true,
  selectable: true,
  addAttributes: () => ({
    ...commonIdAttribute,
    styleRef: { default: null },
    label: { default: null, rendered: false },
    kind: { default: null, rendered: false },
    ownStyle: { default: null, rendered: false },
    knowledge: knowledgeAttribute,
    columns: { default: null, rendered: false },
    layout: { default: null, rendered: false },
    widthPt: { default: null, rendered: false },
    runtimeFrame: { default: null, rendered: false }
  }),
  parseHTML: () => [{ tag: "section[data-chalklee-box]" }],
  renderHTML: ({ node }) => ["section", { "data-chalklee-box": "", "data-node-id": node.attrs.id }, 0],
  // A box without its own space above keeps the 12pt the stylesheet gives it.
  addNodeView: () => ReactNodeViewRenderer(BoxNodeView, {
    attrs: ({ node }) => chalkLeeBoxWrapperAttrs(node.attrs), stopEvent: chalkLeeBoxStopEvent,
    // The number a box prints comes with the paper's count, which changes with what is before it, not with the box.
    update: ({ oldNode, newNode, oldDecorations, newDecorations, updateProps }) => {
      const before = chalkLeeBoxNumberOf(oldDecorations as never), after = chalkLeeBoxNumberOf(newDecorations as never);
      if (oldNode !== newNode || before?.title !== after?.title || before?.label !== after?.label) updateProps();
      return true;
    }
  })
});

/**
 * The box's outer element: room for its title, and set beside the text after it (`layout`), the side and width. The
 * node view only ever sets these, never removes one, so each is always written, empty when the box has none.
 */
function chalkLeeBoxWrapperAttrs(attrs: Record<string, unknown>): Record<string, string> {
  const wrapper = chalkLeeFrameWrapperAttrs(attrs, "12pt");
  const wrap = chalkLeeBoxWrap(attrs);
  return {
    ...wrapper,
    "data-box-layout": wrap?.layout ?? "",
    "data-box-width": wrap?.widthPt ? "true" : "",
    style: [wrapper.style, wrap?.widthPt ? `--chalklee-box-width: ${wrap.widthPt}pt` : ""].filter(Boolean).join("; ")
  };
}

const BOX_EDITOR_EVENTS = /^(key|beforeinput$|input$|textInput$|composition|paste$|copy$|cut$)/;

/**
 * Which events on a box's own element the editor leaves alone. The box inherits editability, so the default
 * would take every event on it as one for an input field: keys, typing and pasting while the box is selected
 * whole would then bypass the editor and change the page directly. Those go to the editor, which treats them as
 * acting on the selected box; the title and the handle keep their own events, and clicks on the frame select
 * the box (see the node view's mousedown).
 */
function chalkLeeBoxStopEvent({ event }: { event: Event }) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;
  const box = target.closest(".chalklee-box");
  // Content inside the box is the editor's as usual.
  if (target.closest(".chalklee-box-content") && box?.contains(target.closest(".chalklee-box-content"))) return false;
  if (target.closest("[data-chalklee-frame-label], .chalklee-box-head, .chalklee-box-width-controls")) return true;
  if (BOX_EDITOR_EVENTS.test(event.type)) return false;
  return !event.type.startsWith("drag") && event.type !== "drop";
}

function BoxNodeView({ editor, node, getPos, selected, decorations }: NodeViewProps) {
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const id = String(node.attrs.id);
  // While the pointer is on a style's thumbnail, this box shows that style; nothing is written.
  const preview = useChalkLeeBoxStylePreview()?.[id];
  const previewed = preview ? chalkLeeBoxStyleAppearance(preview.style) : null;
  const runtimeFrame = (previewed?.runtimeFrame ?? node.attrs.runtimeFrame) as ChalkLeeBoxFrame | null;
  const ownLabel = typeof node.attrs.label === "string" ? node.attrs.label : null;
  // Numbered by its title, the box prints its count after it (例1); a title that names its number is printed as written.
  // Another look keeps the numbering and the title it counts by, so a preview shows the same title and count.
  const boxNumber = chalkLeeBoxNumberOf(decorations as never);
  // Around a single question of a 题类, the title is that question's number, as the 题类 writes it.
  const frame: ChalkLeeBoxFrame = { ...(runtimeFrame ?? { label: "" }), label: boxNumber?.label !== undefined ? boxNumber.label
    : previewed && !boxNumber ? preview!.label ?? ownLabel ?? runtimeFrame?.label ?? ""
      : previewed ? preview!.label ?? chalkLeeBoxLabel(layout, node.attrs) : chalkLeeBoxLabel(layout, node.attrs) };
  const count = boxNumber?.label !== undefined ? boxNumber.title ? boxNumber.number : ""
    : boxNumber?.title ? chalkLeeFrameNumberTitle(frame.label, boxNumber.number, runtimeFrame?.numberStyle).slice(frame.label.trim().length) : "";
  // 【例1】: the brackets go around the title as written and its number.
  const brackets = Boolean(boxNumber?.title && boxNumber.brackets);
  const untitled = !frame.label.trim() && !count && frame.labelPosition !== "left";
  const styleName = previewed ? preview!.name
    : chalkLeeBoxStyleName(layout, node.attrs.styleRef) ?? (typeof node.attrs.styleRef === "string" ? node.attrs.styleRef : undefined);
  const inspector = useChalkLeeInspector();
  const isTemplate = Boolean(inspector.template);
  const properties = useChalkLeePropertiesToggle();
  const [deletePreview, setDeletePreview] = useState(false);
  const [labelWidth, setLabelWidth] = useState<number | null>(null);
  // The bar shows only on the box being worked on: selected, or with the caret in its own text rather than in one of
  // its questions, whose own bar shows instead. Not on hover: bars over everything the pointer passed made the paper busy.
  const [current, setCurrent] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  usePaperToolScale(editor, barRef, editor.isEditable && (current || selected));
  useEffect(() => {
    const sync = () => {
      const at = typeof getPos === "function" ? getPos() : undefined;
      const { $from } = editor.state.selection;
      let inside = false;
      if (typeof at === "number") for (let depth = $from.depth; depth > 0; depth--) {
        const ancestor = $from.node(depth);
        if (ancestor.type.name === "question" || ancestor.type.name === "questionGroup") break;
        if (ancestor.type.name === "box") { inside = $from.before(depth) === at; break; }
      }
      setCurrent(inside);
    };
    sync();
    editor.on("selectionUpdate", sync);
    return () => { editor.off("selectionUpdate", sync); };
  }, [editor, getPos]);
  const kindName = chalkLeeBoxKindReader(editor.state.doc)(node.attrs).name;
  const position = () => { const value = typeof getPos === "function" ? getPos() : undefined; return typeof value === "number" ? value : null; };
  // Clicking a box control keeps the box selected.
  const selectBox = () => {
    const at = position();
    if (at !== null && selectedChalkLeeBox(editor.state)?.id !== id) editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
  };
  const run = (action: () => void) => (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    action();
    window.requestAnimationFrame(() => { if (!editor.isDestroyed) editor.view.focus(); });
  };
  const removeBox = () => {
    setDeletePreview(false);
    const at = position();
    const transaction = at === null ? null : chalkLeeDeleteBoxTransaction(editor.state, at);
    if (transaction) {
      editor.view.dispatch(transaction.scrollIntoView());
      dispatchChalkLeeFreeAuthoringStatus(editor.view, "part-deleted", kindName);
    }
  };
  // On a paper a box's look is laid out in 排版, for all boxes of its kind; a template's sample box keeps its own page.
  // A block of knowledge has the bar of knowledge, which holds its look and deleting too.
  const knowledge = !isTemplate && typeof node.attrs.kind === "string" && chalkLeeIsKnowledgeBlock(editor.state.doc, node);
  const showStyleButton = isTemplate ? properties.propertiesAvailable !== false : Boolean(inspector.typesetBox);
  const columns = chalkLeeBoxColumns(node.attrs.columns);
  const wrap = columns ? null : chalkLeeBoxWrap(node.attrs);
  // A run of the paper in columns is no box to the teacher: it takes no title, whose place would cover its first line.
  const columnsRun = Boolean(columns) && isChalkLeeColumnsRun(editor.state, node);
  return (
    <NodeViewWrapper
      as="section"
      className={`chalklee-box${selected ? " selected" : ""}${deletePreview ? " is-delete-preview" : ""}`}
      data-chalklee-box=""
      data-node-id={id}
      data-current={current ? "true" : undefined}
      data-box-style={styleName}
      data-question-frame={frame.labelPosition ?? "top-left"}
      data-frame-design={frame.design}
      data-untitled={untitled ? "true" : undefined}
      data-box-columns={columns?.count}
      data-columns-run={columnsRun ? "" : undefined}
      data-box-layout={wrap?.layout}
      // Set beside the text, the block moves to a page whole, with the lines beside it.
      data-pagination-keep-together={wrap ? "true" : undefined}
      style={{ ...(untitled ? chalkLeeUntitledFrameStyle(previewed?.runtimeStyle ?? node.attrs.runtimeStyle) : previewed?.runtimeStyle ?? node.attrs.runtimeStyle), ...chalkLeeFrameLabelWidthStyle(labelWidth), ...chalkLeeBoxColumnsStyle(columns) }}
      onMouseDown={(event: React.MouseEvent<HTMLElement>) => {
        // A click on the frame or padding, outside the text and the title, selects the whole box. The editor
        // leaves clicks on this element to the node view, so the caret would otherwise land in the nearest text.
        const target = event.target as Element;
        if (event.button !== 0 || event.shiftKey || !editor.isEditable
          || !(target === event.currentTarget || target.matches(".chalklee-frame-decoration"))) return;
        event.preventDefault();
        selectBox();
        editor.view.focus();
      }}
    >
      {/* A box always has the decoration layer, so a style's own CSS can draw on it. */}
      <span className="chalklee-frame-decoration" data-chalklee-frame-decoration="" aria-hidden="true" contentEditable={false} />
      {columnsRun && untitled ? null : <ChalkLeeFrameLabel editor={editor} frame={frame} count={count} brackets={brackets} onWidth={setLabelWidth} readOnly={isTemplate || boxNumber?.label !== undefined}
        labelTransaction={(state, value, done) => chalkLeeBoxLabelTransaction(state, id, value, done)}
        bodyTransaction={state => chalkLeeBoxBodyTransaction(state, id)}
        focusTransaction={state => chalkLeeSelectBoxTransaction(state, id)} />}
      {editor.isEditable && !knowledge ? <div className="chalklee-box-head" contentEditable={false} onKeyDown={(event) => {
        if ((event.key === "Backspace" || event.key === "Delete")
          && !event.nativeEvent.isComposing
          && event.keyCode !== 229
          && !isTemplate
          && !chalkLeeTypingInControls(event)) {
          event.preventDefault();
          event.stopPropagation();
          removeBox();
          window.requestAnimationFrame(() => { if (!editor.isDestroyed) editor.view.focus(); });
        }
      }}>
        <div ref={barRef} className="chalklee-box-bar" role="toolbar" aria-label={`${kindName}的操作`}>
          {showStyleButton ? isTemplate ? <button type="button" className={properties.shownTab === "box" && selected ? "selected" : undefined}
            title="样式" aria-label="样式" aria-pressed={properties.shownTab === "box" && selected}
            onMouseDown={(event) => event.preventDefault()}
            onClick={run(() => { selectBox(); properties.showProperties("box"); })}><Palette size={15} strokeWidth={1.9} /></button>
            : <button type="button" title="排版这一种" aria-label="排版这一种"
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => { event.preventDefault(); event.stopPropagation(); const at = position(); if (at !== null) inspector.typesetBox?.(at); }}>
              <Palette size={15} strokeWidth={1.9} /></button> : null}
          {!isTemplate ? <>
            {showStyleButton ? <i className="chalklee-question-bar-divider" aria-hidden="true" /> : null}
            {columns ? null : <><ChalkLeeBoxWrapButtons editor={editor} boxId={id} /><i className="chalklee-question-bar-divider" aria-hidden="true" /></>}
            {/* Columns set on a run of the paper are taken off as they were put on, its content back across the page. */}
            {columnsRun ? <button type="button" className="selected" title="取消分栏，排回一栏" aria-label="取消分栏" aria-pressed="true"
              onMouseDown={(event) => event.preventDefault()}
              onClick={run(() => {
                const at = position(), transaction = at === null ? null : chalkLeeBoxColumnsTransaction(editor.state, at, null);
                if (transaction) editor.view.dispatch(transaction.scrollIntoView());
              })}><TextColumns size={15} strokeWidth={1.9} /></button>
            : <button type="button" className="chalklee-box-bar-delete" title="删除这一块和其中的内容（可撤销）" aria-label={`删除${kindName}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setDeletePreview(true)}
              onMouseLeave={() => setDeletePreview(false)}
              onFocus={() => setDeletePreview(true)}
              onBlur={() => setDeletePreview(false)}
              onClick={run(removeBox)}><Trash2 size={15} strokeWidth={1.9} /></button>}
          </> : null}
        </div>
      </div> : null}
      <ChalkLeeNodeViewContent nodeView={{ editor, node, getPos }} className="chalklee-box-content" />
      {wrap && editor.isEditable && !isTemplate && (current || selected) ? <ChalkLeeBoxWidthHandle editor={editor} boxId={id} layout={wrap.layout} /> : null}
    </NodeViewWrapper>
  );
}

export function findChalkLeeBox(doc: ProseMirrorNode, id: string): { node: ProseMirrorNode; position: number } | null {
  let found: { node: ProseMirrorNode; position: number } | null = null;
  doc.forEach((node, position) => { if (!found && node.type.name === "box" && node.attrs.id === id) found = { node, position }; });
  return found;
}

/**
 * The title is the block's own; the shared style is never changed from here. Whatever it prints, the block stays the
 * kind it was. Knowledge can always be told from 正文: where its look draws no line and no fill its title cannot be
 * cleared, and goes back to its kind's name once the teacher is `done` writing it.
 */
export function chalkLeeBoxLabelTransaction(state: EditorState, id: string, value: string, done = true) {
  const box = findChalkLeeBox(state.doc, id);
  if (!box) return null;
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const { attrs } = box.node;
  const style = chalkLeeBoxStyle(layout, attrs.styleRef);
  const word = chalkLeeBoxKindReader(state.doc)(attrs).word;
  let label = normalizeChalkLeeFrameLabel(value);
  if (done && !label.trim() && word && !chalkLeeBoxStyleShows(style) && chalkLeeIsKnowledgeBlock(state.doc, box.node)) label = word;
  if (label === chalkLeeBoxLabel(layout, attrs)) return null;
  // In an older document only the title says the kind: one that is its look's (注意 in 注意) is kept as the kind's name.
  const kind = attrs.kind ?? (word && word === chalkLeeBoxTitleWord(style.frame?.label ?? "") ? word : null);
  const transaction = state.tr.setNodeMarkup(box.position, undefined, { ...attrs, label, kind });
  // A box selected while its title is edited stays selected.
  return selectedChalkLeeBox(state)?.id === id ? transaction.setSelection(NodeSelection.create(transaction.doc, box.position)) : transaction;
}

export function chalkLeeBoxBodyTransaction(state: EditorState, id: string) {
  const box = findChalkLeeBox(state.doc, id);
  if (!box) return null;
  const selection = TextSelection.findFrom(state.doc.resolve(box.position + 1), 1);
  return selection ? state.tr.setSelection(selection) : null;
}

/** What a new block of a kind is: its name, the look it takes, and its title where the look prints another. */
function kindAttrs(doc: ProseMirrorNode, word: string) {
  const layout = doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const style = chalkLeeStyleForBoxKind(doc, word);
  // A style of the kind's own that prints no title gives none, unless the paper's blocks of the kind print one.
  const read = chalkLeeBoxKindReader(doc);
  let titled = false;
  doc.forEach(node => { titled ||= node.type.name === "box" && read(node.attrs).word === word && Boolean(chalkLeeBoxLabel(layout, node.attrs).trim()); });
  const untitled = !titled && chalkLeeBoxStyleUntitledFor(chalkLeeBoxStyle(layout, style), word);
  return { kind: word, styleRef: style, label: untitled ? null : kindLabel(layout, style, word) };
}

/** The title a block of a kind is given in a style: none where the style prints that title, else the kind's own name. */
function kindLabel(layout: ChalkLeeEditorLayout | null, style: string | null, word: string) {
  return chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, { styleRef: style }).trim()) === word ? null : word;
}

/**
 * 插入 a framed block of a kind: selected paragraphs go into one; an empty line becomes an empty one; elsewhere one is
 * added after the current block. Returns null where it cannot go.
 */
export function chalkLeeInsertBoxTransaction(state: EditorState, word: string = CHALKLEE_KNOWLEDGE_KIND): Transaction | null {
  const { schema } = state;
  const { $from, empty } = state.selection;
  if ($from.depth < 1 || !state.doc.childCount) return null;
  const single = $from.node(1);
  const emptyLine = empty && $from.depth === 1 && single.type.name === "paragraph" && single.content.size === 0;
  if (emptyLine || !empty) return chalkLeeFrameAsTypeTransaction(state, word);
  if (single.type.name === "box") return null;
  const end = $from.after(1);
  const paragraph = schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}` });
  const transaction = state.tr.insert(end, schema.nodes.box.create({ id: `node_${crypto.randomUUID()}`, ...kindAttrs(state.doc, word) }, paragraph));
  return transaction.setSelection(TextSelection.create(transaction.doc, end + 2));
}

/**
 * The blocks selected, made one kind of framed block (知识要点, 方法, 学习目标), in the kind's look with its title. One
 * paragraph is made it whatever it was, a 标题 too, its words and lists kept. Of several, the headings stay the paper's
 * own, numbered and in its contents: the words between two go in one block, and a framed block among them stays what
 * it is. Questions are not framed so: a question's frame is its kind's.
 */
export function chalkLeeFrameAsTypeTransaction(state: EditorState, word: string): Transaction | null {
  const { $from, $to } = state.selection;
  if ($from.depth < 1 || !state.doc.childCount || !word || $from.index(0) === $to.index(0) && $from.node(1).type.name === "box") return null;
  const first = $from.index(0);
  const last = Math.max(first, Math.min(state.doc.childCount - 1, $to.depth === 0 ? $to.index(0) - 1 : $to.index(0)));
  const nodes = Array.from({ length: last - first + 1 }, (_, index) => state.doc.child(first + index));
  if (nodes.some(node => node.type.name !== "heading" && node.type.name !== "box" && (!BOX_CONTENT.has(node.type.name) || ["question", "questionGroup"].includes(node.type.name)))) return null;
  const held = (node: ProseMirrorNode) => node.type.name !== "heading" && node.type.name !== "box";
  // Nothing but headings is made the kind itself, as one paragraph is.
  const whole = !nodes.some(held);
  if (whole && nodes.some(node => node.type.name === "box")) return null;
  const attrs = kindAttrs(state.doc, word);
  /** The blocks as they will be: each run framed, with its block's id, and what stays between them. */
  const runs: Array<{ id: string | null; from: number; nodes: ProseMirrorNode[] }> = [];
  nodes.forEach((node, index) => {
    const framed = whole || held(node), open = runs[runs.length - 1];
    if (framed && open?.id) open.nodes.push(node);
    else runs.push({ id: framed ? `node_${crypto.randomUUID()}` : null, from: first + index, nodes: [node] });
  });
  // Older knowledge, marked from its heading on, is these blocks now: its name and knowledge points go with its words.
  const marks = knowledgeOnceFramed(chalkLeeKnowledgeDocument(state.doc, "").content.content as never,
    runs.flatMap(run => run.id === null ? [] : [{ id: run.id, from: run.from, to: run.from + run.nodes.length - 1 }]), word);
  const paragraph = state.schema.nodes.paragraph;
  // 正文 inside the frame; a number the heading's words begin with stays words, as when it is made 正文. A mark of
  // knowledge is the top level's.
  const plain = (node: ProseMirrorNode) => node.type.name === "heading" || node.attrs.role ? paragraph.create({
    ...node.attrs, role: null, knowledge: null, runtimeAuthoringSource: node.type.name === "heading" ? chalkLeeLiteralNumberSource(node.textContent) : node.attrs.runtimeAuthoringSource
  }, node.content, node.marks) : node.attrs.knowledge ? node.type.create({ ...node.attrs, knowledge: null }, node.content, node.marks) : node;
  let start = 0;
  for (let index = 0; index < first; index++) start += state.doc.child(index).nodeSize;
  const end = start + nodes.reduce((size, node) => size + node.nodeSize, 0);
  const transaction = state.tr.replaceWith(start, end, runs.flatMap(run => run.id === null ? run.nodes
    : [state.schema.nodes.box.create({ id: run.id, ...attrs, knowledge: marks.frames.get(run.id) ?? null }, run.nodes.map(plain))]));
  transaction.doc.forEach((node, position) => {
    const mark = marks.starts.get(String(node.attrs.id));
    if (mark !== undefined) transaction.setNodeAttribute(position, "knowledge", mark);
  });
  // The caret, or what was selected, stays on the same words: one place in, and two on for each frame before them.
  const inside = (position: number) => {
    let at = start, shift = 0;
    for (const run of runs) {
      at += run.nodes.reduce((size, node) => size + node.nodeSize, 0);
      if (position < at || run === runs[runs.length - 1]) return Math.max(start + 1, position + shift + (run.id === null ? 0 : 1));
      if (run.id !== null) shift += 2;
    }
    return position;
  };
  return transaction.setSelection(TextSelection.between(transaction.doc.resolve(inside(Math.max($from.pos, start + 1))), transaction.doc.resolve(inside(Math.min($to.pos, end - 1)))));
}

/**
 * A framed block made another kind: its look becomes the kind's, and its title where it printed the old kind's name; a
 * title of its own, or none, stays.
 */
export function chalkLeeSetBoxTypeTransaction(state: EditorState, position: number, word: string): Transaction | null {
  const box = state.doc.nodeAt(position);
  if (box?.type.name !== "box" || !word) return null;
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const next = kindAttrs(state.doc, word);
  const printed = chalkLeeBoxLabel(layout, box.attrs).trim();
  const named = chalkLeeBoxTitleWord(printed) === chalkLeeBoxKindReader(state.doc)(box.attrs).word;
  const shows = chalkLeeBoxStyleShows(chalkLeeBoxStyle(layout, next.styleRef));
  const label = named || !printed && !shows ? next.label : printed;
  if (box.attrs.kind === word && box.attrs.styleRef === next.styleRef && box.attrs.label === label && !box.attrs.ownStyle) return null;
  return closeHistory(state.tr.setNodeMarkup(position, undefined, { ...box.attrs, kind: word, styleRef: next.styleRef, label, ownStyle: null }));
}

/** A kind of framed block renamed: 易错提醒 for 注意. Every block of it is called so, and prints so where it printed the old name. */
export function chalkLeeRenameBoxKindTransaction(state: EditorState, key: string, name: string): Transaction | null {
  const kind = chalkLeeBoxKindOfKey(key), word = chalkLeeKindName(name);
  if (!kind || !word || word === kind.word) return null;
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const transaction = state.tr;
  for (const member of chalkLeeBoxKindMembers(state.doc, key)) {
    const box = state.doc.nodeAt(member.position)!;
    const named = kind.word && chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, box.attrs).trim()) === kind.word;
    transaction.setNodeMarkup(member.position, undefined, { ...box.attrs, kind: word, ...(named ? { label: kindLabel(layout, box.attrs.styleRef, word) } : {}) });
  }
  return transaction.docChanged ? closeHistory(transaction) : null;
}

const isEmptyBoxLine = (node: ProseMirrorNode | null | undefined) => node?.type.name === "paragraph" && node.content.size === 0;

/**
 * 盒子 from a question's type: the question gets a box of its own, so a box round one question prints its
 * 题类 number. A box next to it that holds nothing but an empty line takes it instead. Several questions go
 * into one box by selecting them; questions in a box or in a group stay where they are.
 */
export function chalkLeePutQuestionInBoxTransaction(state: EditorState, position: number): Transaction | null {
  const question = state.doc.nodeAt(position);
  const box = state.schema.nodes.box;
  const $question = state.doc.resolve(position);
  if (!box || !question || !["question", "questionGroup"].includes(question.type.name) || $question.depth !== 0) return null;
  const isEmptyLine = isEmptyBoxLine;
  const before = $question.nodeBefore, after = state.doc.nodeAt(position + question.nodeSize);
  const transaction = state.tr.delete(position, position + question.nodeSize);
  let target: number;
  const emptyBox = (node: ProseMirrorNode | null | undefined) => node?.type.name === "box" && node.childCount === 1 && isEmptyLine(node.firstChild);
  if (emptyBox(before)) {
    const boxStart = position - before!.nodeSize;
    transaction.replaceWith(boxStart + 1, boxStart + before!.nodeSize - 1, question);
    target = boxStart + 1;
  } else if (emptyBox(after)) {
    transaction.replaceWith(position + 1, position + after!.nodeSize - 1, question);
    target = position + 1;
  } else {
    transaction.insert(position, box.create({ id: `node_${crypto.randomUUID()}` }, question));
    target = position + 1;
  }
  // A caret in the question stays where it was in the text; otherwise it goes to the question's start.
  const { selection } = state;
  if (selection instanceof TextSelection && selection.from > position && selection.to < position + question.nodeSize) {
    transaction.setSelection(TextSelection.create(transaction.doc, target + selection.anchor - position, target + selection.head - position));
  } else transaction.setSelection(TextSelection.near(transaction.doc.resolve(target + 1)));
  return closeHistory(transaction).scrollIntoView();
}

/**
 * 移出盒子 from the question menu: the box's first item goes out before the box, any other after it. A box left
 * with nothing but empty lines goes too, the question taking its place.
 */
export function chalkLeeMoveQuestionOutOfBoxTransaction(state: EditorState, position: number): Transaction | null {
  const question = state.doc.nodeAt(position);
  const $question = state.doc.resolve(position);
  if (!question || !["question", "questionGroup"].includes(question.type.name) || $question.depth !== 1 || $question.parent.type.name !== "box") return null;
  const box = $question.parent, boxPosition = $question.before(1), index = $question.index(1);
  const others = box.content.content.filter((_, item) => item !== index);
  const transaction = state.tr;
  let target: number;
  if (others.every(isEmptyBoxLine)) {
    transaction.replaceWith(boxPosition, boxPosition + box.nodeSize, question);
    target = boxPosition;
  } else {
    transaction.delete(position, position + question.nodeSize);
    target = index === 0 ? boxPosition : boxPosition + box.nodeSize - question.nodeSize;
    transaction.insert(target, question);
  }
  applyChalkLeeFixedNumberRuns(transaction, state.doc, new Set([String(question.attrs.id)]));
  const { selection } = state;
  if (selection instanceof TextSelection && selection.from > position && selection.to < position + question.nodeSize) {
    transaction.setSelection(TextSelection.create(transaction.doc, target + selection.anchor - position, target + selection.head - position));
  } else transaction.setSelection(TextSelection.near(transaction.doc.resolve(target + 1)));
  return closeHistory(transaction).scrollIntoView();
}

/** 删除盒子: the box goes with everything in it; the caret moves to what follows. */
export function chalkLeeDeleteBoxTransaction(state: EditorState, position: number): Transaction | null {
  const box = state.doc.nodeAt(position);
  if (box?.type.name !== "box") return null;
  const transaction = state.tr.delete(position, position + box.nodeSize);
  applyChalkLeeFixedNumberRuns(transaction, state.doc);
  transaction.setSelection(TextSelection.near(transaction.doc.resolve(Math.min(position, transaction.doc.content.size))));
  return closeHistory(transaction).scrollIntoView();
}

/** A box takes one of the document's box styles; null follows the document's default. Its own title stays. */
export function chalkLeeBoxStyleRefTransaction(state: EditorState, id: string, styleRef: string | null) {
  const box = findChalkLeeBox(state.doc, id);
  if (!box || (box.node.attrs.styleRef ?? null) === styleRef) return null;
  const transaction = state.tr.setNodeMarkup(box.position, undefined, { ...box.node.attrs, styleRef });
  return transaction.setSelection(NodeSelection.create(transaction.doc, box.position));
}

/** Selects the whole box, as its handle, its frame and editing its title do. */
export function chalkLeeSelectBoxTransaction(state: EditorState, id: string) {
  const box = findChalkLeeBox(state.doc, id);
  if (!box || selectedChalkLeeBox(state)?.id === id) return null;
  return state.tr.setSelection(NodeSelection.create(state.doc, box.position));
}

/** The box selected as a whole, as its handle selects it. */
export function selectedChalkLeeBox(state: EditorState) {
  const { selection } = state;
  return selection instanceof NodeSelection && selection.node.type.name === "box"
    ? { id: String(selection.node.attrs.id), position: selection.from, node: selection.node } : null;
}

/** Remove the frame and keep its content where it was. */
export function chalkLeeUnwrapBoxTransaction(state: EditorState, position: number) {
  const box = state.doc.nodeAt(position);
  if (box?.type.name !== "box") return null;
  const offset = state.selection.from - position - 1;
  const transaction = state.tr.replaceWith(position, position + box.nodeSize, box.content);
  const target = Math.max(0, Math.min(transaction.doc.content.size, position + Math.max(0, offset)));
  return transaction.setSelection(TextSelection.near(transaction.doc.resolve(target)));
}

/**
 * Enter in an empty last line leaves the box; Backspace at its very start removes the frame. A box selected
 * whole is not replaced by typing or pasting; Delete and Backspace still remove it.
 */
export const ChalkLeeBoxKeyboardExtension = Extension.create({
  name: "chalkLeeBoxKeyboard",
  priority: 1_100,
  addProseMirrorPlugins() {
    const keepSelectedBox = (view: { state: EditorState }) => selectedChalkLeeBox(view.state) !== null;
    return [new Plugin({
      key: new PluginKey("chalkLeeSelectedBox"),
      props: {
        handleTextInput: keepSelectedBox,
        handleDOMEvents: {
          // Typing while the box is selected whole would otherwise go into the page beside it.
          beforeinput(view, event) {
            if (!selectedChalkLeeBox(view.state) || !(event as InputEvent).inputType?.startsWith("insert")) return false;
            event.preventDefault();
            return true;
          }
        },
        // A box selected whole is not replaced by pasted content.
        handlePaste: keepSelectedBox
      }
    })];
  },
  addKeyboardShortcuts() {
    // A box selected whole goes with what is in it, numbers after it following, in one undo step.
    const deleteSelected = () => {
      const selected = selectedChalkLeeBox(this.editor.state);
      if (!selected || !this.editor.isEditable) return false;
      const name = chalkLeeBoxKindReader(this.editor.state.doc)(selected.node.attrs).name;
      const transaction = chalkLeeDeleteBoxTransaction(this.editor.state, this.editor.state.selection.from);
      if (!transaction) return false;
      this.editor.view.dispatch(transaction);
      dispatchChalkLeeFreeAuthoringStatus(this.editor.view, "part-deleted", name);
      return true;
    };
    return {
      Delete: deleteSelected,
      Enter: () => {
        const { state } = this.editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.depth !== 2 || $from.node(1).type.name !== "box") return false;
        const box = $from.node(1), line = $from.parent;
        if (line.type.name !== "paragraph" || line.content.size || $from.index(1) !== box.childCount - 1 || box.childCount < 2) return false;
        const boxEnd = $from.after(1);
        const transaction = state.tr.delete($from.before(2), $from.after(2));
        const after = transaction.mapping.map(boxEnd);
        transaction.insert(after, state.schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}` }));
        transaction.setSelection(TextSelection.create(transaction.doc, after + 1));
        this.editor.view.dispatch(transaction.scrollIntoView());
        return true;
      },
      Backspace: () => {
        if (deleteSelected()) return true;
        const { state } = this.editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.depth !== 2 || $from.parentOffset !== 0 || $from.index(1) !== 0 || $from.node(1).type.name !== "box") return false;
        const transaction = chalkLeeUnwrapBoxTransaction(state, $from.before(1));
        if (!transaction) return false;
        this.editor.view.dispatch(transaction.scrollIntoView());
        return true;
      }
    };
  }
});

/**
 * Boxes show their style from the document's layout, including after undo or a new 模板; so do the questions of a
 * class that has a frame on the paper or in a run of columns.
 */
export function chalkLeeBoxStyleTransaction(state: EditorState) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const cache = new Map<string, { runtimeStyle: unknown; runtimeFrame: unknown; signature: string }>();
  const frames = new Map<string, { frame: ChalkLeeClassFrame | null; signature: string }>();
  const transaction = state.tr;
  const styleBlock = (node: ProseMirrorNode, position: number) => {
    if (node.type.name === "question" || node.type.name === "questionGroup") {
      const key = `${node.attrs.category ?? ""} ${node.attrs.ownLook?.boxStyleRef ?? "-"}`;
      let classFrame = frames.get(key);
      if (!classFrame) {
        const frame = chalkLeeClassFrame(layout, node.attrs.category, node.attrs.ownLook);
        frames.set(key, classFrame = { frame, signature: JSON.stringify(frame) });
      }
      if (JSON.stringify(node.attrs.runtimeClassFrame ?? null) !== classFrame.signature) {
        transaction.setNodeMarkup(position, undefined, { ...node.attrs, runtimeClassFrame: classFrame.frame }, node.marks);
      }
      return;
    }
    if (node.type.name !== "box") return;
    // A run of columns only lays out the questions. A visible box supplies their frame.
    const columns = isChalkLeeColumnsRun(state, node);
    node.forEach((child, offset) => {
      if (columns) styleBlock(child, position + 1 + offset);
      else if (child.attrs.runtimeClassFrame) transaction.setNodeMarkup(position + 1 + offset, undefined, { ...child.attrs, runtimeClassFrame: null }, child.marks);
    });
    const key = String(node.attrs.styleRef ?? "");
    let appearance = cache.get(key);
    if (!appearance) {
      const { runtimeStyle, runtimeFrame } = chalkLeeBoxAppearance(layout, node.attrs.styleRef);
      appearance = { runtimeStyle, runtimeFrame, signature: JSON.stringify([runtimeStyle, runtimeFrame]) };
      cache.set(key, appearance);
    }
    if (JSON.stringify([node.attrs.runtimeStyle, node.attrs.runtimeFrame]) === appearance.signature) return;
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, runtimeStyle: appearance.runtimeStyle, runtimeFrame: appearance.runtimeFrame }, node.marks);
  };
  state.doc.forEach(styleBlock);
  if (!transaction.docChanged) return null;
  if (state.storedMarks) transaction.setStoredMarks(state.storedMarks);
  // Restyling a selected box or question keeps it selected.
  const { selection } = state;
  if (selection instanceof NodeSelection && transaction.doc.nodeAt(selection.from)) transaction.setSelection(NodeSelection.create(transaction.doc, selection.from));
  return transaction.setMeta("addToHistory", false);
}

export const ChalkLeeBoxStyleExtension = Extension.create({
  name: "chalkLeeBoxStyles",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("chalkLeeBoxStyles"),
      appendTransaction: (transactions, _oldState, state) => transactions.some(transaction => transaction.docChanged) ? chalkLeeBoxStyleTransaction(state) : null
    })];
  }
});
