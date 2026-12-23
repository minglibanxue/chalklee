import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { blankSettings, choiceSettings, optionLabel, printedAnswers } from "./choices";
import { numberedNotes } from "./noteLayout";
import { readFootnote } from "./notes";
import { readTable, type TableStyles } from "./table";

const word = (n: number) => [n & 255, n >>> 8 & 255];
const int = (n: number) => [...word(n), ...word(n >>> 16)];
const zero = (n: number) => Array(n).fill(0);
const line = (style: number, text: string, objects: number[] = []) => {
  const length = text.replace(/[\x04-\x08]/g, "").length;
  return [...word(1), ...int(text.length), ...Buffer.from(text, "utf16le"),
    ...length ? [...word(length), ...word(1)] : [], ...objects, ...word(style), ...word(0), ...word(150), ...zero(5)];
};
const data = (body: number[]) => new Binary(Uint8Array.from([...zero(8), ...int(0x02000837), ...body]));
const header = [...word(0x180), ...int(1), ...word(1), ...word(1)];
const end = [...word(65535), ...zero(3), ...[0, 0, 1, 1, 0].flatMap(word), ...zero(3),
  ...zero(14), ...int(9000), ...int(4000)];
const note = [...word(0xc0), ...int(0), ...word(0), ...int(2), ...line(3, "说明"), ...line(2, "解答"), ...word(65535), 0];

function settings(mask: number, extra = 0): TableStyles {
  const fields = new Uint8Array(46);
  fields[10] = mask;
  fields[11] = extra;
  const exam = choiceSettings(new Binary(fields), 0, []);
  return {
    colors: { palette: [], theme: "#111", fonts: new Map(), exam },
    paragraphs: new Map([[1, { type: 8, series: 2 }], [2, { type: 9 }], [3, { type: 0 }], [4, { type: 0x29 }]])
  };
}

describe("nested printed content", () => {
  it("uses different default styles for compact data and layout cells and reads the entire column list", () => {
    const styles = settings(0);
    styles.cells = new Map([[1, { fill: 0xff567812, rules: Array(6).fill(undefined) }]]);
    const row = [...word(0), ...int(1), ...line(3, "文").slice(0, -7)];
    const geometry = [...zero(14), ...int(24000), ...int(4000)];
    const columns = [2, ...zero(9), ...int(210), ...int(350), ...int(40)];
    const grid = (type: number, mask: number, extra: number[]) => {
      const stream = new Binary(Uint8Array.from([...zero(8), ...int(0x01050005), ...word(type), ...header.slice(2),
        ...row, mask, ...extra, ...geometry]));
      const result = readTable(stream, 12, "grid", () => [], stream.byteLength, styles);
      expect(result.geometryEnd).toBe(stream.byteLength);
      return result.table.rows[0][0];
    };
    expect(grid(0x50, 0, []).background).toBe("#567812");
    const framed = grid(0x180, 0, [...word(3000), ...columns]);
    expect(framed.printColumns).toMatchObject({ count: 2, balance: true });
    expect(framed.background).toBeUndefined();
    expect(grid(0x180, 0x30, [...word(7), ...word(1), ...word(3000), 0]).background).toBe("#567812");
  });

  it("carries the tab leader and right alignment through cell and footnote formatting", () => {
    const styles = { ...settings(0), runs: new Map() };
    styles.colors.tabs = new Map([[1, 0xc004]]);
    const item = line(3, "项目\t12");
    const input = data([...header, ...word(0), ...int(1), ...item, ...end]);
    const { table } = readTable(input, 12, "grid", () => [], input.byteLength, styles);
    const stream = data([...word(0xc0), ...int(0), ...word(0), ...int(1), ...item, ...word(65535), 0]);
    const { rows } = readFootnote(stream, 12, stream.byteLength, 1, styles);
    for (const block of [table.rows[0][0].blocks[0], rows[0]]) {
      expect(block).toMatchObject({ print: { tabs: [{ right: true, leader: "middleDot" }] } });
    }
  });

  it.each([8, 2])("keeps editable cell and note contents when the answer is masked (%i)", mask => {
    const styles = settings(mask);
    const flag = mask === 8 ? "printHidden" : "printSpaceOnly";
    const input = data([...header, ...word(0), ...int(3), ...line(1, "问题"), ...line(2, "答案\x07", note),
      ...line(3, "后记"), ...end]);
    const { table, geometryEnd } = readTable(input, 12, "grid", () => [], input.byteLength, styles);
    expect(geometryEnd).toBe(input.byteLength);
    const blocks = table.rows[0][0].blocks;
    expect(blocks).toHaveLength(5);
    expect(blocks.map(b => !!b[flag])).toEqual([false, true, true, true, false]);
    expect(blocks[1]).toMatchObject({ inlines: [{ text: "答案" }, { noteRef: expect.any(String) }] });
    expect(blocks[4]).toMatchObject({ inlines: [{ text: "后记" }] });
    const stream = data(note);
    const { rows } = readFootnote(stream, 12, stream.byteLength, 1, styles);
    expect(rows.map(b => !!b[flag])).toEqual([false, true]);
    expect(rows[1].inlines[0]).toMatchObject({ text: "解答" });
  });

  it("moves the printed number past omitted note rows and leaves editable labels intact", () => {
    const stream = data([...word(0xc0), ...int(0), ...word(0), ...int(3), ...line(2, "答"), ...line(2, "解"),
      ...line(3, "附记"), ...word(65535), 0]);
    const { rows } = readFootnote(stream, 12, stream.byteLength, 2, settings(8));
    const saved = JSON.stringify(rows);
    const visible = numberedNotes(rows).filter(b => !b.printHidden);
    expect(visible).toMatchObject([{ inlines: [{ text: "② " }, { text: "附记" }] }]);
    expect(JSON.stringify(rows)).toBe(saved);
    const reserved = readFootnote(stream, 12, stream.byteLength, 2, settings(2)).rows;
    expect(numberedNotes(reserved)).toBe(reserved);
  });

  it.each([36, 46, 50] as const)("keeps the original answer and prints the configured marks for a %i-byte exam style", size => {
    const record = new Uint8Array(size);
    record[2] = 6;
    record[11] = 2;
    record.set([...word(0x2713), ...word(0x2717)], size === 36 ? 16 : size - 4);
    record.set([...word(6), ...word(7)], size === 36 ? 20 : 22);
    record.set(int(0xff112233), size === 36 ? 32 : size - 8);
    const tokens = ["（", "）", "[", "]"];
    const styles = settings(0);
    styles.colors.fonts = new Map([[6, { color: "#cc3333" }], [7, { color: "#3333cc" }]]);
    const mark = (c: string) => [...word(0x26), ...int(0), ...word(0x3000), 0, 1, ...word(c.charCodeAt(0))];
    const pair = [...word(0x26), ...int(0), ...word(0x2000), 3, 2, ...Buffer.from("ABCAC", "utf16le")];
    const item = line(3, "\x08对，\x08错，\x08。", [...mark("T"), ...mark("F"), ...pair]);
    const stream = data([...header, ...word(0), ...int(1), ...item, ...end]);
    const read = () => {
      styles.colors.exam = choiceSettings(new Binary(record), 0, tokens, size);
      const [block] = readTable(stream, 12, "grid", () => [], stream.byteLength, styles).table.rows[0][0].blocks;
      if (block.kind !== "paragraph") throw new Error();
      return block;
    };
    const row = read();
    const text = (parts: typeof row.inlines) => parts.map(i => i.kind === "text" ? i.text : "").join("");
    expect(text(row.inlines)).toBe("（T）对，（F）错，（AC）。");
    expect(text(printedAnswers(row.inlines))).toBe("（✓）对，（✗）错，（I,III）。");
    expect(optionLabel(row.print!.choices!, 2)).toBe("[III]");
    expect(row.print?.choices?.fields).toMatchObject([
      { color: "#cc3333", enlarge: true }, { color: "#3333cc", enlarge: true }, { color: "#112233" }
    ]);
    record[11] |= 128;
    const hidden = read();
    expect(text(printedAnswers(hidden.inlines))).toBe("（　　）对，（　　）错，（　　）。");
    expect(text(hidden.inlines)).toBe(text(row.inlines));
    expect(() => choiceSettings(new Binary(record.subarray(0, -1)), 0, tokens, size)).toThrow(RangeError);
  });

  it("transfers only unpinned adjacent option numbers and leaves the following row intact", () => {
    const marker = (flags: number) => [...word(0x27), ...word(1), ...word(flags)];
    const rows = [
      ...line(1, "\x08\x08甲\x08乙", [...marker(0), ...marker(1), ...marker(0x8000)]),
      ...line(1, "\x08\x08丙", [...marker(0x8000), ...marker(0)]),
      ...line(3, "后文")
    ];
    const input = data([...header, ...word(0), ...int(3), ...rows, ...end]);
    const { table, geometryEnd } = readTable(input, 12, "grid", () => [], input.byteLength, settings(0));
    expect(geometryEnd).toBe(input.byteLength);
    const blocks = table.rows[0][0].blocks;
    expect(blocks.map(b => b.kind === "paragraph" && b.inlines.map(i => i.kind === "text" ? i.text : "").join("")))
      .toEqual(["A．甲　B．乙", "A．　B．丙", "后文"]);
  });

  it("reads independent choice fields and option markers inside cells and notes", () => {
    const styles = settings(129, 128);
    const marker = [...word(0x27), ...word(1), ...word(0x8000)];
    const choice = [...word(0x26), ...int(0), ...word(0x2000), 0, 2, ...word(65), ...word(66)];
    const pair = [...line(1, "选\x08。", choice), ...line(1, "\x08甲\x08乙", [...marker, ...marker])];
    const input = data([...header, ...word(0), ...int(2), ...pair, ...end]);
    const { table, geometryEnd } = readTable(input, 12, "grid", () => [], input.byteLength, styles);
    expect(geometryEnd).toBe(input.byteLength);
    const stream = data([...word(0xc0), ...int(0), ...word(0), ...int(2), ...pair, ...word(65535), 0]);
    const foot = readFootnote(stream, 12, stream.byteLength, 1, styles);
    expect(foot.end).toBe(stream.byteLength);
    for (const [number, blocks] of [table.rows[0][0].blocks, foot.rows].entries()) {
      const [q, choices] = blocks;
      expect(q).toMatchObject({ print: { choices: {
        fields: [{ inline: number + 1, width: 3 }], marks: { rule: true, triangle: true }
      } } });
      if (q.kind !== "paragraph" || choices.kind !== "paragraph") throw new Error();
      const text = (parts: typeof q.inlines) => parts.map(i => i.kind === "text" ? i.text : "").join("");
      expect(text(q.inlines)).toContain("选（AB）。");
      expect(text(printedAnswers(q.inlines))).toContain("选（　　）。");
      expect(choices.optionStarts).toHaveLength(2);
      expect(text(choices.inlines)).toBe("A．甲　B．乙");
    }
  });

  it("applies level masks within the cell's own question family", () => {
    const styles = settings(0);
    styles.colors.hidden = new Uint8Array(32);
    styles.colors.hidden[17] = 4;
    const input = data([...header, ...word(0), ...int(3), ...line(1, "问题"), ...line(4, "分问"), ...line(2, "答案"), ...end]);
    const { table } = readTable(input, 12, "grid", () => [], input.byteLength, styles);
    expect(table.rows[0][0].blocks.map(b => !!b.printHidden)).toEqual([false, true, false]);
  });

  it("keeps separate rule and hidden-answer markers for blanks and multiple choice", () => {
    const { exam } = settings(1 | 64, 129).colors;
    const blank = blankSettings(3, exam);
    expect(blank.marks).toEqual({ rule: false, thick: true, triangle: true });
    expect(exam?.choiceMarks).toEqual({ rule: true, thick: true, triangle: false });
    expect(settings(32 | 128).colors.exam?.choiceMarks.triangle).toBe(false);
    const shown = settings(32 | 128, 128).colors.exam;
    expect(shown?.choiceMarks.triangle).toBe(true);
    expect(printedAnswers([{ kind: "math", mathml: "<math/>", latex: "A", printBlank: blank }])).toMatchObject([{ text: "________" }]);
  });
});
