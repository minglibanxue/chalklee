import type { Binary } from "./binary";

/** Style sheets are a series of optional, sparsely keyed dictionaries.
 * The high key is a bound, not a count. In particular the font name
 * table can omit its final unused keys. */
export class StyleReader {
  constructor(readonly data: Binary, public pos: number, readonly limit: number) {}

  take(n: number) {
    if (n < 0 || n > this.limit - this.pos) throw new RangeError();
    this.pos += n;
    return this.pos - n;
  }
  byte() { return this.data.byte(this.take(1)); }
  word() { return this.data.word(this.take(2)); }
  int() { return this.data.int(this.take(4)); }
  ink(legacy?: "rgb") { return this.data.ink(this.take(4), legacy); }
  skipString(maxLength = this.limit) {
    if (this.word() !== 0xfeff || this.byte() !== 255) throw new RangeError();
    let n = this.byte();
    if (n === 255) n = this.word();
    if (n === 65535) n = this.int();
    if (n > maxLength) throw new RangeError();
    this.take(n * 2);
    return n;
  }
  string(maxLength = 65535) {
    const n = this.skipString(maxLength);
    return this.data.text(this.pos - 2 * n, n);
  }

  list<T>(entry: (key: number) => T, maximum = 4096, alwaysHigh = false) {
    const count = this.word();
    const result = new Map<number, T>();
    // Only the nested face-name list stores a high key when empty.
    if (!count && !alwaysHigh) return result;
    const high = this.word();
    if (count > maximum || count > high + 1) throw new RangeError();
    let previous = -1;
    for (let i = 0; i < count; i++) {
      const key = this.word();
      if (key <= previous || key > high) throw new RangeError();
      previous = key;
      result.set(key, entry(key));
    }
    return result;
  }
}
