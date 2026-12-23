import { describe, expect, it } from "vitest";
import { pageInkShapes } from "./pageInk";
import { checkSigns, printedSigns, readSigns } from "./printedSigns";

const size = { width: 900, height: 120 }, type = 24, rect = { x: 0, y: 0, width: 900, height: 120 };

/** Signs drawn as they are printed, 40 pixels apart: "b" is a plus whose lower stroke is broken off, "x" is the letter. */
function page(signs: string) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  const paint = (x: number, y: number, width: number, height: number) => {
    for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3);
  };
  [...signs].forEach((sign, index) => {
    const x = 20 + index * 40, y = 40;
    if ("+-÷b".includes(sign)) paint(x, y + 10, 21, 3);
    if (sign === "=") { paint(x, y + 6, 21, 3); paint(x, y + 14, 21, 3); }
    if (sign === "+") paint(x + 9, y, 3, 23);
    if (sign === "b") { paint(x + 9, y, 3, 13); paint(x + 9, y + 16, 3, 7); }
    if (sign === "÷") { paint(x + 8, y + 2, 5, 4); paint(x + 8, y + 17, 5, 4); }
    if (sign === "×") for (let step = 0; step < 21; step++) { paint(x + step, y + step, 3, 2); paint(x + 20 - step, y + step, 3, 2); }
    if (sign === "x") { for (let step = 0; step < 17; step++) { paint(x + step, y + step, 3, 2); paint(x + 16 - step, y + step, 3, 2); } for (const row of [y, y + 15]) { paint(x, row, 6, 2); paint(x + 13, row, 6, 2); } }
  });
  return printedSigns(pageInkShapes(pixels, size), rect, type, pixels, size);
}

describe("signs told by their print", () => {
  it("tells a plus, whole or broken, from a division sign, and the others, from left to right", () => {
    expect(page("+÷-=×b").map(item => item.sign).join("")).toBe("+÷-=×+");
    expect(page("+x+×").map(item => item.sign).join("")).toBe("++×");
  });

  it("reads the signs of a formula and of text alike", () => {
    expect(readSigns("$3 \\times 4 \\div 2$ − 1 = 5").map(item => item.sign).join("")).toBe("×÷-=");
  });

  it("finds a sign printed otherwise between signs that are the same", () => {
    // One sign alike beside it is not enough to be sure of the place.
    expect(checkSigns("$12 \\div 3 = 4$，共 $2 + 5$", page("+=÷")).otherwise).toEqual([]);
    // The letter x is printed with the strokes of a times.
    expect(checkSigns("$y=ax^{2}+bx-4=0$", page("=×-=")).otherwise).toEqual([]);
    expect(checkSigns("$y=36+28-4=0$", page("=×-=")).otherwise).toMatchObject([{ sign: "+", printed: "×" }]);
    const long = "2 − 1 = 1，$5 \\div 5 - 3 = 7$", found = checkSigns(long, page("-=b-=")).otherwise;
    expect(found).toHaveLength(1);
    expect([found[0].sign, found[0].printed, long.slice(found[0].start, found[0].end)]).toEqual(["÷", "+", "\\div"]);
  });

  it("says nothing of a sign whose print is not seen, and does not confirm it by the one next to it", () => {
    const text = "4 × 3 = 12，(50 ÷ 100) ÷ 2 − 1 = 9", checked = checkSigns(text, page("×=÷-="));
    expect(checked.otherwise).toEqual([]);
    expect([...checked.confirmed].filter(at => text[at] === "÷")).toEqual([]);
  });

  it("confirms a sign that is printed as it was read, whatever the sum comes to", () => {
    const text = "26 ÷ 2 = 13，13 ÷ 3 = 39", checked = checkSigns(text, page("÷=÷="));
    expect(checked.otherwise).toEqual([]);
    expect(checked.confirmed.has(text.lastIndexOf("÷"))).toBe(true);
  });
});
