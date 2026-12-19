import { Extension } from "@tiptap/core";
import { CellSelection } from "@tiptap/pm/tables";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { blockDecorationSet } from "./blockDecorations";

/** What stands in the text as one object, behind which the browser paints no selection of its own. */
const OBJECTS = new Set(["mathInline", "blockMath", "image", "imageInline", "graphic", "blank", "divider"]);

/** The drawn part of an object on its own line, which is as wide as the text. */
const OBJECT_BODY = ".chalklee-image-surface, .chalklee-graphic-surface, .chalklee-math-render, .chalklee-image-caption";

export const CHALKLEE_IN_SELECTION = "chalklee-in-selection";
/** The same mark on the decoration itself, for a picture shown away from its place in the text. */
const inSelection = { chalkLeeInSelection: true };
export const chalkLeeIsInSelection = (decorations: readonly { spec?: unknown }[]) =>
  decorations.some(decoration => (decoration.spec as typeof inSelection | undefined)?.chalkLeeInSelection === true);

/** The objects a text selection runs over. One selected by itself has its own outline, and selected cells are filled whole. */
export function chalkLeeObjectsInSelection({ doc, selection }: Pick<EditorState, "doc" | "selection">): number[] {
  if (selection.empty || selection instanceof NodeSelection || selection instanceof CellSelection) return [];
  const positions: number[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, position) => {
    if (OBJECTS.has(node.type.name)) positions.push(position);
  });
  return positions;
}

function marked(state: EditorState, positions: readonly number[]) {
  return positions.length ? blockDecorationSet(state.doc, positions.map(position =>
    Decoration.node(position, position + state.doc.nodeAt(position)!.nodeSize, { class: CHALKLEE_IN_SELECTION }, inSelection))) : DecorationSet.empty;
}

/**
 * A text selection that starts or ends beside an object on a line of its own. The stock one has both ends in text, so a
 * drag from the words above a picture left the picture out until it reached the words below, if there were any.
 */
export class ChalkLeeObjectEndSelection extends TextSelection {
  // Made without the stock constructor, which warns of an end outside text.
  static between($anchor: ResolvedPos, $head: ResolvedPos, bias?: number): Selection {
    const ends = objectEnds($anchor, $head);
    if (!ends) return TextSelection.between($anchor, $head, bias);
    const [from, to] = $anchor.pos < $head.pos ? [$anchor, $head] : [$head, $anchor];
    if (from.nodeAfter && from.pos + from.nodeAfter.nodeSize === to.pos && OBJECTS.has(from.nodeAfter.type.name)) return new NodeSelection(from);
    return Reflect.construct(Selection, ends, ChalkLeeObjectEndSelection) as ChalkLeeObjectEndSelection;
  }

  map(doc: ProseMirrorNode, mapping: Mappable): Selection {
    return ChalkLeeObjectEndSelection.between(doc.resolve(mapping.map(this.anchor)), doc.resolve(mapping.map(this.head)));
  }
}

/** The ends of a drag with one or both beside an object it takes in, or null when an ordinary text selection does. */
function objectEnds($anchor: ResolvedPos, $head: ResolvedPos): [ResolvedPos, ResolvedPos] | null {
  if ($anchor.pos === $head.pos) return null;
  const forward = $anchor.pos < $head.pos;
  const besideObject = ($end: ResolvedPos, start: boolean) =>
    !$end.parent.inlineContent && OBJECTS.has((start ? $end.nodeAfter : $end.nodeBefore)?.type.name ?? "");
  const anchorHeld = besideObject($anchor, forward), headHeld = besideObject($head, !forward);
  if (!anchorHeld && !headHeld) return null;
  if ((anchorHeld || $anchor.parent.inlineContent) && (headHeld || $head.parent.inlineContent)) return [$anchor, $head];
  // The other end is between blocks: the nearest text inside the drag, as the stock selection finds it.
  const text = TextSelection.between($anchor, $head);
  return anchorHeld ? [$anchor, text.$head] : [text.$anchor, $head];
}

/** Takes out what is selected and leaves the caret where it began, ready for what is typed instead. */
export function chalkLeeClearSelectionTransaction(state: EditorState) {
  const { from } = state.selection, transaction = state.tr.deleteSelection();
  return transaction.setSelection(Selection.near(transaction.doc.resolve(transaction.mapping.map(from, -1)), 1));
}

type SelectedObjects = { positions: readonly number[]; decorations: DecorationSet };
export const chalkLeeSelectedObjectsKey = new PluginKey<SelectedObjects>("chalkLeeSelectedObjects");

/** Shows formulas, pictures and blanks inside a dragged selection as selected, like the words around them. */
export const ChalkLeeSelectedObjectsExtension = Extension.create({
  name: "chalkLeeSelectedObjects",
  addProseMirrorPlugins() {
    const read = (state: EditorState): SelectedObjects => {
      const positions = chalkLeeObjectsInSelection(state);
      return { positions, decorations: marked(state, positions) };
    };
    return [new Plugin<SelectedObjects>({
      key: chalkLeeSelectedObjectsKey,
      state: {
        init: (_config, state) => read(state),
        apply(transaction, current, _previous, state) {
          if (transaction.docChanged) return read(state);
          if (!transaction.selectionSet) return current;
          // A drag reports every character it passes; the marks change only when it reaches or leaves an object.
          const positions = chalkLeeObjectsInSelection(state);
          if (positions.length === current.positions.length && positions.every((position, index) => position === current.positions[index])) return current;
          return { positions, decorations: marked(state, positions) };
        }
      },
      props: {
        decorations: state => chalkLeeSelectedObjectsKey.getState(state)?.decorations,
        createSelectionBetween(view, $anchor, $head) {
          // A drag over table cells is the table's own.
          if (view.state.selection instanceof CellSelection || !objectEnds($anchor, $head)) return null;
          return ChalkLeeObjectEndSelection.between($anchor, $head);
        },
        handleDOMEvents: {
          // A press on the blank beside a picture already selected starts a drag over the words like any other;
          // the view would take it for dragging the picture itself.
          mousedown(view, event) {
            const { selection } = view.state, target = event.target;
            if (event.button !== 0 || event.shiftKey || !(target instanceof Element)) return false;
            if (!(selection instanceof NodeSelection) || !selection.node.isBlock || !OBJECTS.has(selection.node.type.name)) return false;
            if (view.nodeDOM(selection.from)?.contains(target) && !target.closest(OBJECT_BODY))
              view.dispatch(view.state.tr.setSelection(Selection.near(selection.$from, -1)));
            return false;
          },
          // What is typed over the selection goes where it was. Left to the browser, the words after the object would
          // be joined to the line before it, or the new words put in the line after.
          compositionstart(view) {
            if (view.editable && view.state.selection instanceof ChalkLeeObjectEndSelection) view.dispatch(chalkLeeClearSelectionTransaction(view.state));
            return false;
          },
          beforeinput(view, event) {
            if (event.defaultPrevented || event.inputType !== "insertText" || !event.data || !view.editable
              || !(view.state.selection instanceof ChalkLeeObjectEndSelection)) return false;
            event.preventDefault();
            view.dispatch(chalkLeeClearSelectionTransaction(view.state).insertText(event.data).scrollIntoView());
            return true;
          }
        },
        handleKeyDown(view, event) {
          // Enter then opens a line there like anywhere else.
          if (event.key === "Enter" && !view.composing && !event.metaKey && !event.ctrlKey && view.state.selection instanceof ChalkLeeObjectEndSelection)
            view.dispatch(chalkLeeClearSelectionTransaction(view.state));
          return false;
        },
        handleTextInput(view, _from, _to, text) {
          if (!(view.state.selection instanceof ChalkLeeObjectEndSelection)) return false;
          view.dispatch(chalkLeeClearSelectionTransaction(view.state).insertText(text).scrollIntoView());
          return true;
        }
      }
    })];
  }
});
