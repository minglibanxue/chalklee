import { history, closeHistory, isHistoryTransaction, redo, undo } from "@tiptap/pm/history";
import { Fragment, type Node } from "@tiptap/pm/model";
import { AllSelection, EditorState, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { StepMap, type Mappable } from "@tiptap/pm/transform";
import { removedPaperQuestions } from "./questionNumberStep";
import { chalkLeeDeleteQuestionInTransaction } from "./extensions/questionCommands";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { paperRange, carryPaperRange } from "./paperRange";
export { paperRange, hasFollowingPaperBlocks } from "./paperRange";

// Only change coordinates. StepMap.offset describes an insertion at zero,
// which marks the first node as deletedAfter for attribute and number steps.
function paperOffset(delta: number): Mappable {
  return {
    map: pos => pos + delta,
    mapResult: pos => StepMap.empty.mapResult(pos + delta)
  };
}

/** History and save snapshots belong to the entire paper. Changing the range
 * shown by the view is never a document change or an undo event. */
export class PaperWindow {
  private full: EditorState;
  private range: ReturnType<typeof paperRange>;

  constructor(doc: Node, from: number, to: number) {
    // A group's fixed run can extend beyond the last mounted sibling. Run
    // the same append hook on the whole paper so history includes its tail.
    this.full = EditorState.create({ doc, plugins: [history(), chalkLeeFixedNumberRunsPlugin()] });
    this.range = paperRange(doc, from, to);
  }

  get doc() { return this.full.doc; }
  get selection() { return this.full.selection; }
  get visible(): Readonly<typeof this.range> { return this.range; }

  show(from: number, to: number) {
    const range = paperRange(this.doc, from, to);
    this.full = this.full.apply(closeHistory(this.full.tr));
    this.range = range;
    return range;
  }

  localSelection() {
    const { offset, doc } = this.range;
    const selection = this.selection;
    if (selection.from < offset || selection.to > offset + doc.content.size) return Selection.atStart(doc);
    return selection.map(doc, paperOffset(-offset));
  }

  /** Reject stale views even when two sections happen to have identical text.
   * Apply the complete batch before publishing any new state. */
  apply(transaction: Transaction, appended: readonly Transaction[] = []) {
    const { offset, from } = this.range;
    const shift = paperOffset(offset);
    let next = this.full, local = this.range.doc;
    let renumbered = false;
    // A new view can receive text immediately, before a selection-only event.
    // Undo should then restore the caret that the user actually typed at.
    if (transaction.docChanged && (next.selection.from < offset || next.selection.to > offset + local.content.size))
      next = next.apply(next.tr.setSelection(this.localSelection().map(next.doc, shift)));
    for (const tr of [transaction, ...appended]) {
      if (tr.before !== local || isHistoryTransaction(tr)) throw new RangeError("Invalid paper window transaction");
      const mapped = next.tr.setTime(tr.time);
      const deletion = removedPaperQuestions(tr);
      if (deletion?.removed.childCount === 1) {
        // A fixed-number run or a linked blank may extend beyond the mounted range.
        // Execute the deletion against all siblings, then verify the local result.
        if (!chalkLeeDeleteQuestionInTransaction(next, mapped, offset + deletion.from))
          throw new RangeError("Missing question in paper");
      } else {
        for (const step of tr.steps) {
          const translated = step.map(shift);
          if (!translated) throw new RangeError("Unmappable paper edit");
          mapped.step(translated);
        }
      }
      if (tr.docChanged) {
        const fragment = Fragment.fromArray(mapped.doc.content.content.slice(from, from + tr.doc.childCount));
        if (!fragment.eq(tr.doc.content) || !mapped.doc.sameMarkup(tr.doc) ||
            mapped.doc.content.size - next.doc.content.size !== tr.doc.content.size - local.content.size)
          throw new RangeError("Paper and view content diverged");
      }
      if (tr.docChanged || tr.selectionSet) {
        // A local select-all must never turn into a full-document deletion.
        const sel = tr.selection;
        mapped.setSelection(sel instanceof AllSelection
          ? TextSelection.between(mapped.doc.resolve(offset), mapped.doc.resolve(offset + tr.doc.content.size))
          : sel.map(mapped.doc, shift));
      }
      for (const key of ["addToHistory", "composition", "appendedTransaction", "closeHistory$"]) {
        const value = tr.getMeta(key);
        if (value !== undefined) mapped.setMeta(key, value);
      }
      next = next.apply(mapped);
      if (next.doc !== mapped.doc) renumbered = true;
      local = tr.doc;
    }
    if (renumbered && !Fragment.fromArray(
      next.doc.content.content.slice(from, from + local.childCount)
    ).eq(local.content)) throw new RangeError("Paper numbering diverged from the view");
    carryPaperRange(this.range.doc, local);
    this.full = next;
    this.range = { from, to: from + local.childCount, offset, doc: local };
  }

  /** Pick a new range around the restored selection before exposing the revision. */
  history(action: "undo" | "redo", dispatch = true) {
    const command = action === "undo" ? undo : redo;
    return command(this.full, dispatch ? transaction => {
      const next = this.full.apply(transaction);
      const { $from, $to } = next.selection;
      const size = this.range.doc.childCount;
      let { from, to } = this.range;
      const start = $from.index(0), end = Math.min(next.doc.childCount, $to.index(0) + 1);
      to += next.doc.childCount - this.doc.childCount;
      if (from > start || to < end || to <= from || to > next.doc.childCount) {
        from = Math.max(0, Math.min(start - Math.floor(size / 2), next.doc.childCount - size));
        to = Math.min(next.doc.childCount, Math.max(end, from + size));
      }
      const range = paperRange(next.doc, from, to);
      this.full = next;
      this.range = range;
    } : undefined);
  }
}
