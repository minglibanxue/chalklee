import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { readPageList } from "./pageList";
import { paperScale } from "./metrics";

const word = (n: number) => [n & 255, n >>> 8 & 255];
const int = (n: number) => [...word(n), ...word(n >>> 16)];
const zeros = (n: number) => Array(n).fill(0);
const str = (s: string) => [255, 254, 255, s.length, ...Buffer.from(s, "utf16le")];
const marker = (format: number) => ({ format, prefix: "", suffix: "", illustrated: false, gap: 0, start: 0, attributes: 0 });
const markers = new Map([[1, marker(31)], [2, marker(31)], [3, marker(4)]]);
const tokens = ["(", ")", "[", "]", "〔", "〕"].flatMap(str);
const template = [...zeros(6), ...str("模型"), ...int(0)];
const models = (n: number) => Array(n).fill(template).flat();

function read(version: number, fields: number[], flags = 0x10000000, styles?: Map<number, { bullet: number }>) {
  const header = [...zeros(8), ...int(version), ...fields, ...zeros(6), ...word(45), ...word(1)];
  const bytes = Uint8Array.from([...header, ...word(0x2001), ...zeros(16), ...zeros(8)]);
  const before = bytes.slice();
  const result = readPageList(new Binary(bytes), 12, flags, markers, styles);
  expect(result).toMatchObject({ start: header.length, count: 1, current: 45 });
  expect(bytes).toEqual(before);
  expect(() => readPageList(new Binary(bytes.subarray(0, -1)), 12, flags, markers, styles)).toThrow(RangeError);
  return result;
}

describe("document question settings", () => {
  const short = [9, 25, 0xf3, 0xff, ...word(17), 8, 3];
  const compact = [...short, ...word(19), 2, 128];

  it("consumes early paper lists and historical paragraph models independently of exam styles", () => {
    const first = [...word(2), ...word(12), ...word(14)], second = [...word(1), ...word(4)];
    expect(read(0x0106080c, [...first, ...second, ...int(9)]).exam).toBeUndefined();
    expect(read(0x0107000d, [...first, ...int(9)]).exam).toBeUndefined();
    expect(read(0x01080317, [...zeros(36), ...first, ...int(9)]).exam).toBeUndefined();
    expect(read(0x01080318, [...zeros(36), ...first, ...int(9)]).exam).toBeUndefined();
  });

  it("looks up strings following the paper list in the last compact directory", () => {
    const texts = [...int(2), ...int(15), ...int(3), ...word(0), ...Buffer.from("书签\0", "utf16le"),
      ...int(2), ...word(15), ...Buffer.from("末项", "utf16le")];
    const tail = [...word(1), ...word(22), ...int(9)];
    const list = read(0x0107010e, [...texts, ...tail], 0);
    expect(list.getString?.(0)).toBe("书签");
    expect(list.getString?.(6)).toBeUndefined();
    expect(list.getString?.(15)).toBe("末项");
    for (const version of [0x0107000d, 0x0107020f]) expect(read(version, tail, 0).getString).toBeUndefined();
  });

  it("takes automatic captions from keyed presets before reading explicit headers", () => {
    const styles = new Map([[7, { bullet: 1 }], [8, { bullet: 2 }], [9, { bullet: 3 }]]);
    const item = (key: number, ref: number, feature: number) =>
      [...word(key), ...word(ref), ...word(5), ...word(-2), ...word(33), ...int(feature)];
    const list = [...word(8), ...word(15), ...item(0, 7, 0x32), ...item(1, 7, 0x20008),
      ...item(2, 8, 0x10019), ...item(3, 8, 0x60000008 | 3 << 21), ...item(4, 9, 0x21),
      ...item(5, 7, 2 << 21 | 2 << 18 | 8), ...item(6, 7, 0x3000a), ...item(7, 8, 0x3000a)];
    const before = structuredClone(styles);
    const result = read(0x0109082c, list, 0x20000000, styles);
    expect(result.headers).toEqual(new Map([[0x1302,1], [0x300f,1], [0x2109,2], [0x300c,2], [0x200c,1], [0x400a,2]]));
    const override = read(0x0200002e, [...list, ...word(2), ...word(0x300f), ...word(0)], 0xa0000000, styles);
    expect(override.headers.get(0x300f)).toBe(2);
    expect(styles).toEqual(before);
    for (const v of [0x0200012f, 0x02000432, 0x02000938]) {
      const fresh = [...word(1), ...word(7), ...word(5), ...zeros(v >= 0x02000432 ? 6 : 4), ...int(0x32)];
      expect(read(v, fresh, 0x20000000, styles).headers.size).toBe(0);
    }
  });

  it("restores only the fields present in the eight and twelve byte styles", () => {
    const early = read(0x01080319, [...short, ...models(9), ...word(0), ...int(9)]);
    expect(early.exam).toMatchObject({ open: " (", close: ") ", width: 2, font: 17, fieldFont: 0,
      questionGap: 360 * paperScale, optionGap: 120 * paperScale, gap: .8, right: 2.5, answers: "show" });
    for (const v of [0x01080620, 0x01080621, 0x01080822, 0x01080923]) {
      const list = v <= 0x01080621 ? [...word(1), ...word(22)] : [];
      const { exam } = read(v, [...compact, ...str("〈"), ...str("〉"), ...models(9), ...list, ...int(9)]);
      expect(exam).toMatchObject({ open: "〈", close: "〉", prefix: "", suffix: ".", font: 17,
        fieldFont: 19, answers: "reserve", hideEmbedded: true, width: 2 });
    }
    const old = read(0x01090124, [...compact, ...tokens.slice(0, 24), ...models(9), ...int(9)], 0);
    expect(old.exam).toMatchObject({ prefix: "[", suffix: "]", blankOpen: "", blankClose: "", blankPadding: .5 });
  });

  it("recovers blank field units and ink across the extended short style boundary", () => {
    const extra = [4, 31, 5, 21, ...zeros(12), ...int(0xff661122), ...int(0xff332211)];
    for (const v of [0x01090326, 0x0109072a, 0x0109082c]) {
      const { exam } = read(v, [...compact, ...extra, ...tokens, ...(v === 0x0109082c ? int(42) : models(11))]);
      expect(exam).toMatchObject({ blankOpen: "〔", blankClose: "〕", blankPadding: .4, blankStep: .5,
        blankMinimum: 2.1, lineInk: 0xff661122, font: 17, fieldFont: 19, writing: "show" });
    }
  });

  it("migrates only enabled automatic captions and preserves explicit references", () => {
    const head = [...word(3), ...word(0x2009), ...word(0)];
    const front = [...int(0xa1e00000), ...zeros(8), 15, ...zeros(3), ...word(15), ...word(16), ...zeros(6)];
    const tail = [...zeros(8), ...int(0xff667788), ...zeros(8), ...tokens, ...int(0)];
    for (const v of [0x0109092d, 0x02000331]) {
      const record = [...head, ...front, ...word(1), ...word(2), ...tail];
      const { exam, headers } = read(v, record, 0x90000000);
      expect(exam).toMatchObject({ width: 3, font: 16, fieldFont: 15, lineInk: 0xff667788, writing: "omit" });
      expect(headers).toEqual(new Map([[0x2009, 3], [0x4009, 1], [0x200a, 2], [0x400a, 2]]));
      expect(read(v, [...front, ...word(3), ...word(0), ...tail]).headers.size).toBe(0);
    }
    const current = read(0x02000432, [...front, ...tail]);
    expect(current.exam).toMatchObject({ lineInk: 0xff667788, writing: "omit" });
    expect(current.headers.size).toBe(0);
  });
});
