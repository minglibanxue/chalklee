import { Fragment, type Node, type Schema } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { AttrStep, ReplaceStep, Step, StepResult, type Mappable } from "@tiptap/pm/transform";

export type QuestionNumberChange = { pos: number; number: unknown };

/** Like an AttrStep, changing question numbers leaves every content position in place.
 * A long numbered excerpt can then share one new document tree and one inverse in history. */
export class QuestionNumberStep extends Step {
  constructor(readonly changes: readonly QuestionNumberChange[]) { super(); }

  apply(doc: Node) {
    let next = 0;
    const update = (parent: Node, start: number): Node => {
      let children: Node[] | undefined;
      parent.forEach((node, offset, index) => {
        const pos = start + offset;
        if (next === this.changes.length || this.changes[next].pos >= pos + node.nodeSize) return;
        let child = node;
        if (this.changes[next].pos === pos && (node.type.name === "question" || node.type.name === "questionGroup")) {
          const { number } = this.changes[next++];
          child = node.type.create({ ...node.attrs, number }, node.content, node.marks);
        }
        if (!child.isLeaf && next < this.changes.length && this.changes[next].pos > pos && this.changes[next].pos < pos + child.nodeSize) {
          child = update(child, pos + 1);
        }
        if (child !== node) {
          children ??= parent.content.content.slice();
          children[index] = child;
        }
      });
      return children ? parent.copy(Fragment.fromArray(children)) : parent;
    };
    const result = update(doc, 0);
    return next === this.changes.length ? StepResult.ok(result) : StepResult.fail("Missing question at a numbered position");
  }

  invert(doc: Node) {
    const previous: QuestionNumberChange[] = [];
    let next = 0;
    doc.descendants((node, pos) => {
      if (this.changes[next]?.pos === pos) {
        previous.push({ pos, number: node.attrs.number });
        next++;
      }
      return next < this.changes.length && this.changes[next].pos < pos + node.nodeSize;
    });
    return new QuestionNumberStep(previous);
  }

  map(mapping: Mappable) {
    const mapped: QuestionNumberChange[] = [];
    for (const { pos, number } of this.changes) {
      const place = mapping.mapResult(pos, 1);
      if (!place.deletedAfter) mapped.push({ pos: place.pos, number });
    }
    return mapped.length ? new QuestionNumberStep(mapped) : null;
  }

  toJSON() { return { stepType: "chalkleeQuestionNumbers", changes: this.changes }; }

  static fromJSON(_schema: Schema, json: { changes?: QuestionNumberChange[] }) {
    const changes = json.changes;
    if (!Array.isArray(changes) || !changes.every((change, i) => change && Number.isSafeInteger(change.pos)
      && change.pos >= 0 && "number" in change && (!i || change.pos > changes[i - 1].pos))) {
      throw new RangeError("Invalid question number changes");
    }
    return new QuestionNumberStep(changes);
  }
}

Step.jsonID("chalkleeQuestionNumbers", QuestionNumberStep);

export function setQuestionNumbers(transaction: Transaction, changes: QuestionNumberChange[]) {
  // Each AttrStep copies the entire root fragment. Even a short sequence
  // of changed labels in a book should share a single copy and inverse.
  if (changes.length < 2 || changes.length < 8 && transaction.doc.childCount < 1024) {
    for (const { pos, number } of changes) transaction.setNodeAttribute(pos, "number", number);
  } else {
    transaction.step(new QuestionNumberStep(changes.sort((left, right) => left.pos - right.pos)));
  }
}

const changesNumber = (step: Step) => step instanceof QuestionNumberStep || step instanceof AttrStep && step.attr === "number";

export function onlyQuestionNumbersChanged(transaction: Transaction) {
  return transaction.steps.every(changesNumber);
}

/** The only structural edit is removal of whole root questions. Numbers may
 * be updated in the same transaction without moving the surviving content. */
export function removedPaperQuestions(transaction: Transaction) {
  const [first, ...rest] = transaction.steps;
  if (!(first instanceof ReplaceStep) || first.slice.size || !rest.every(changesNumber)) return;
  const from = transaction.before.resolve(first.from), to = transaction.before.resolve(first.to);
  if (from.depth || to.depth) return;
  const removed = transaction.before.slice(first.from, first.to).content;
  if (removed.childCount && removed.content.every(node => node.type.name === "question" || node.type.name === "questionGroup")) {
    return { from: first.from, index: from.index(), removed };
  }
}
