import { questionDuplicateBucket, type IndexedQuestion } from "../../shared/questionBank/search";

class Candidates extends Set<IndexedQuestion> {
  constructor(readonly bucket: number, first: IndexedQuestion, second: IndexedQuestion) {
    super([first, second]);
  }
}
type Partition = IndexedQuestion | Candidates;
const keyOf = (value: Partition) => value instanceof Candidates ? value.bucket : questionDuplicateBucket(value);

/** The common case is a single question whose numeric signature is already
 * on the row. Keep just a reference in a linear-probing table. A matching
 * signature still needs exact comparison before any copies are grouped. */
export class DuplicatePartitions {
  private slots = new Array<Partition | undefined>(16);
  private count = 0;
  get size() { return this.count; }

  clear() {
    this.slots = new Array(16);
    this.count = 0;
  }

  reserve(rows: number) {
    // Leave at least a third of the slots empty, including during a cold scan.
    let capacity = this.slots.length;
    while (rows * 3 > capacity * 2) capacity *= 2;
    if (capacity === this.slots.length) return;
    const previous = this.slots;
    this.slots = new Array(capacity);
    for (const value of previous) if (value) this.slots[this.position(keyOf(value))] = value;
  }

  private position(key: number) {
    const mask = this.slots.length - 1;
    let i = key & mask;
    while (this.slots[i] && keyOf(this.slots[i]!) !== key) i = (i + 1) & mask;
    return i;
  }

  get(key: number) { return this.slots[this.position(key)]; }

  /** Return the key only if another row already needs comparison. */
  add(question: IndexedQuestion) {
    this.reserve(this.count + 1);
    const key = questionDuplicateBucket(question);
    const at = this.position(key);
    const previous = this.slots[at];
    if (!previous) {
      this.slots[at] = question;
      this.count++;
      return;
    }
    if (previous instanceof Candidates) previous.add(question);
    else if (previous !== question) this.slots[at] = new Candidates(key, previous, question);
    return key;
  }

  /** A remaining singleton needs its previous copy group cleared. */
  remove(question: IndexedQuestion) {
    const key = questionDuplicateBucket(question);
    const at = this.position(key);
    const previous = this.slots[at];
    if (previous instanceof Candidates) {
      previous.delete(question);
      if (previous.size === 1) this.slots[at] = previous.values().next().value!;
      return true;
    }
    if (!previous || previous !== question) return Boolean(previous);
    this.count--;
    // Close the hole only with a row whose probe crossed it, including
    // clusters that wrap past the last slot. No tombstones survive edits.
    const mask = this.slots.length - 1;
    let hole = at;
    for (let i = (at + 1) & mask; this.slots[i]; i = (i + 1) & mask) {
      const value = this.slots[i]!;
      const home = keyOf(value) & mask;
      if (((hole - home) & mask) < ((i - home) & mask)) {
        this.slots[hole] = value;
        hole = i;
      }
    }
    this.slots[hole] = undefined;
    return false;
  }
}
