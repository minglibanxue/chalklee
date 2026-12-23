import { DOMParser } from "linkedom";
import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { formText } from "./formText";

const word = (n: number) => [n & 255, n >> 8 & 255];
function frame(text: string, runs: number[], width: number, height: number) {
  const header = [...Array(8).fill(0), 0x37, 8, 0, 2];
  const bytes = new Binary(Uint8Array.from([...header, ...[...runs, 1, 25, 100].flatMap(word)]));
  const fonts = new Map([[1, { size: 12, color: "#d00000", bold: true }], [2, { size: 10, color: "#101010" }]]);
  const labels = formText(bytes, [{ text, runs: header.length, trailer: header.length + runs.length * 2, font: 1 }], [0, 0], [width, height], fonts, new Set([1]));
  return [...new DOMParser().parseFromString(`<svg>${labels}</svg>`, "image/svg+xml").querySelectorAll("text")];
}

describe("text on full-page EE forms", () => {
  it("keeps tab gaps and differently colored runs inside the frame", () => {
    const labels = frame("甲乙\t\t丙&丁", [4, 1, 3, 2], 20000, 2200);
    expect(labels.map(t => t.textContent)).toEqual(["甲乙", "丙&丁"]);
    expect(labels.map(t => t.getAttribute("fill"))).toEqual(["#d00000", "#101010"]);
    const [a, b] = labels.map(t => ({ x: Number(t.getAttribute("x")), width: Number(t.getAttribute("textLength")) }));
    expect(a.x).toBeGreaterThan(0);
    expect(b.x).toBeGreaterThan(a.x + a.width);
    expect(b.x + b.width).toBeCloseTo(20000 - a.x);
  });

  it("sets narrow ideographic labels vertically and keeps wider instructions together", () => {
    const labels = frame("填写示例", [4, 1], 1600, 6800);
    expect(labels.map(t => t.textContent)).toEqual(["填", "写", "示", "例"]);
    const positions = labels.map(t => Number(t.getAttribute("y")));
    expect(positions.every((y, i) => !i || y > positions[i - 1])).toBe(true);
    expect(frame("填写示例", [4, 1], 7200, 1600)).toHaveLength(1);
  });
});
