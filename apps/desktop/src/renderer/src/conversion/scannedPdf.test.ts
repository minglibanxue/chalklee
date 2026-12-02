import { describe, expect, it, vi } from "vitest";
vi.mock("./pdfNativeText", () => ({ pdfNativeGeometry: vi.fn(async (page: { hidden?: boolean }) => ({ fullPageImage: !!page.hidden, invisibleText: !!page.hidden })) }));
import { mostlyScanned } from "./scannedPdf";

const words = "第一讲 速算与巧算。例1 计算下面各题，看谁算得又对又快。".repeat(4);
/** Pages by kind: "text" has a text layer, "scan" none, "hidden" a scanner's invisible text over the page's picture. */
const pdf = (kinds: string[]) => {
  const asked: number[] = [];
  return { asked, numPages: kinds.length, getPage: async (number: number) => {
    asked.push(number);
    const kind = kinds[number - 1];
    return { hidden: kind === "hidden", getTextContent: async () => ({ items: kind === "scan" ? [] : [{ str: words }] }) };
  } } as never as { asked: number[]; numPages: number; getPage(number: number): Promise<never> };
};

describe("whether a PDF is mostly scans", () => {
  it("looks at a few pages spread through it", async () => {
    const book = pdf(Array(195).fill("scan"));
    expect(await mostlyScanned(book)).toBe(true);
    expect(book.asked).toEqual([17, 49, 82, 114, 147, 179]);
  });

  it("takes a scanner's hidden text for a scan, and a text layer for none", async () => {
    expect(await mostlyScanned(pdf(Array(40).fill("hidden")))).toBe(true);
    expect(await mostlyScanned(pdf(Array(40).fill("text")))).toBe(false);
    // Half and half is not most.
    expect(await mostlyScanned(pdf(Array.from({ length: 6 }, (_, at) => at % 2 ? "scan" : "text")))).toBe(false);
  });

  it("stops when the PDF is no longer shown", async () => {
    expect(await mostlyScanned(pdf(Array(40).fill("scan")), () => false)).toBeUndefined();
  });
});
