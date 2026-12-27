import { describe, expect, it, vi } from "vitest";
import type { PreparedImport } from "../../shared/conversion/types";
import { BOOK_PAGES, bookOutline, bookRemarks, drawnChoices, plainBrokenFormulas, readsAsBook, unshownFormulas, type BookOutline } from "./bookStructure";
import { assignPdfSourceRoles } from "./pdfReferenceSource";

/** A book as its pages were read, with empty pages to make it one: a line that starts with "#" is a title. */
const book = (...pages: string[][]) => pagesOf([...pages, ...Array.from({ length: Math.max(0, BOOK_PAGES + 1 - pages.length) }, () => [])]);
function pagesOf(pages: string[][]): PreparedImport {
  const units = pages.map((lines, page) => ({
    id: `page_${page + 1}`, label: `第 ${page + 1} 页`, page: page + 1, text: "", images: [], nativeReferences: true,
    blocks: lines.map((line, index) => ({
      type: line.startsWith("#") ? "heading" : "paragraph",
      attrs: { id: `page_${page + 1}_source_${index + 1}`, ...(line.startsWith("#") ? { level: 2 } : {}) },
      content: [{ type: "text", text: line.replace(/^#+\s*/, "") }]
    }))
  }));
  assignPdfSourceRoles(units as never);
  return { sourcePath: "/b.pdf", sourceHash: "0".repeat(64), warnings: [], units } as unknown as PreparedImport;
}

/** As book(), where "[图 N]" is a drawing alone on its line that the page's reading gave question number N. */
function bookWithDrawings(...pages: string[][]): PreparedImport {
  const filled = [...pages, ...Array.from({ length: Math.max(0, BOOK_PAGES + 1 - pages.length) }, () => [])];
  const units = filled.map((lines, page) => {
    const images: { id: string; questionNumber: string }[] = [];
    const blocks = lines.map((line, index) => {
      const id = `page_${page + 1}_source_${index + 1}`, drawing = line.match(/^\[图 (\d+)\]$/);
      if (!drawing) return { type: line.startsWith("#") ? "heading" : "paragraph", attrs: { id, ...(line.startsWith("#") ? { level: 2 } : {}) }, content: [{ type: "text", text: line.replace(/^#+\s*/, "") }] };
      const asset = `page_${page + 1}_figure_${images.length + 1}`;
      images.push({ id: asset, questionNumber: drawing[1] });
      return { type: "paragraph", attrs: { id }, content: [{ type: "imageInline", attrs: { id: `${id}_image`, assetId: asset, widthPt: 100 } }] };
    });
    return { id: `page_${page + 1}`, label: `第 ${page + 1} 页`, page: page + 1, text: "", images, nativeReferences: true, blocks };
  });
  assignPdfSourceRoles(units as never);
  return { sourcePath: "/b.pdf", sourceHash: "0".repeat(64), warnings: [], units } as unknown as PreparedImport;
}

const chapter = (name: string, ...exercises: string[]) => [
  `# ${name}`, "# 二、例题精讲", "例1 三个苹果和两个梨一共有几个？", "分析与解 三加二等于五，一共有五个。", "例2 五个苹果吃了两个，还剩几个？", "解 五减二等于三。",
  "# 练习题", ...exercises
];
const questionsOf = (outline: BookOutline) => outline.fragments.flatMap(fragment => fragment.blocks as { type?: string; number?: string; stem?: unknown[]; analysis?: unknown[] }[]).filter(block => block.type === "question");

describe("the structure a chaptered book prints", () => {
  const exercises = ["1. 一加一等于几？", "2. 二加二等于几？", "3. 三加三等于几？"];

  it("keeps a figure in the subquestion line it is printed in, whatever number its reading gave it", () => {
    const line = (id: string, text: string, image?: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text },
      ...(image ? [{ type: "imageInline", attrs: { id: `${id}_image`, assetId: image, widthPt: 100 } }] : [])] });
    const units = [
      { id: "page_1", label: "第 1 页", page: 1, text: "", nativeReferences: true, images: [{ id: "page_1_figure_1", questionNumber: "1" }],
        blocks: [line("page_1_source_1", "1. 下面每个汉字代表一个数字."), line("page_1_source_2", "(1) ", "page_1_figure_1"), line("page_1_source_3", "2. 下面每个字母代表一个数字."),
          line("page_1_source_4", "3. 下面的汉字各代表一个数字.")] },
      // Read on its own, this page showed no number before its subquestions; the reading put down 1 for its figures.
      { id: "page_2", label: "第 2 页", page: 2, text: "", nativeReferences: true, images: [{ id: "page_2_figure_1", questionNumber: "1" }, { id: "page_2_figure_2", questionNumber: "2" }],
        blocks: [line("page_2_source_1", "求出它们各是几。"), line("page_2_source_2", "(1) ", "page_2_figure_1"), line("page_2_source_3", "(2) ", "page_2_figure_2"), line("page_2_source_4", "第2题图")] }
    ];
    assignPdfSourceRoles(units as never);
    const numbers = Object.assign({}, ...units.map(unit => (unit as { sourceQuestionNumbers?: Record<string, string> }).sourceQuestionNumbers));
    expect(numbers.page_2_source_2_figure).toBe("3");
    // A caption printed under it still names its question.
    expect([numbers.page_2_source_3_figure, numbers.page_2_source_4]).toEqual(["2", "2"]);
  });

  it("leaves drawings going on with a question at the top of the next page with it, whatever number that page's reading gave them", () => {
    const outline = bookOutline(bookWithDrawings(
      chapter("第一讲 数字谜", "1. 下面每个汉字代表一个数字. 求出这些汉字各是几.", "2. 下面每个字母代表一个数字.", "3. 下面的汉字各代表一个数字."),
      // Read on its own, the page shows no number before these drawings; its reading put down 1 for them.
      ["求出它们各是几。", "[图 1]", "[图 1]"],
      chapter("第二讲 减法", ...exercises), chapter("第三讲 乘法", ...exercises)))!;
    const stem = (number: string) => JSON.stringify(questionsOf(outline).find(question => question.number === number)!.stem);
    expect(stem("3")).toContain("page_2_source_2");
    expect(stem("1")).not.toContain("page_2_");
  });

  it("still takes a drawing opening a page, or beside a question begun on it, to the question its caption named", () => {
    const outline = bookOutline(bookWithDrawings(
      chapter("第一讲 填数", "1. 将 1 到 5 填入圈内.", "2. 将 1 到 8 填入圈内."),
      // "（第 2 题）" over the page, and "（第 3 题）" in a row with question 4's own drawing.
      ["[图 2]", "3. 将 1 到 6 填入下图.", "4. 将 1 到 7 填入下图.", "[图 3]", "[图 4]"],
      chapter("第二讲 减法", ...exercises), chapter("第三讲 乘法", ...exercises)))!;
    const stem = (number: string) => JSON.stringify(questionsOf(outline).find(question => question.number === number)!.stem);
    expect(stem("2")).toContain("page_2_source_1");
    expect(stem("3")).toContain("page_2_source_4");
    expect(stem("4")).toContain("page_2_source_5");
  });

  it("tells examples with their solutions and exercises apart in every chapter, and starts its numbers again", () => {
    const outline = bookOutline(book(chapter("第一讲 加法", ...exercises), chapter("第二讲 减法", ...exercises), chapter("第三讲 乘法", ...exercises)))!;
    expect(outline.questions).toBe(15);
    expect(outline.gaps).toEqual([]);
    expect(questionsOf(outline).map(question => question.number)).toEqual(Array.from({ length: 3 }, () => ["", "", "1", "2", "3"]).flat());
    expect(questionsOf(outline).slice(0, 3).map(question => !!question.analysis)).toEqual([true, true, false]);
    expect(outline.exercises.map(item => item.number)).toEqual(Array.from({ length: 3 }, () => ["1", "2", "3"]).flat());
    expect(new Set(outline.exercises.map(item => item.part)).size).toBe(3);
  });

  it("names the numbers nobody read, where the next one is", () => {
    const outline = bookOutline(book(chapter("第一讲 加法", "1. 一加一等于几？", "4. 四加四等于几？"), chapter("第二讲 减法", ...exercises), chapter("第三讲 乘法", ...exercises)))!;
    expect(outline.gaps.map(gap => gap.missing)).toEqual([["2", "3"]]);
    expect(outline.gaps[0].ref).toBe("page_1_source_9");
  });

  it("keeps the answers at the end out of the questions", () => {
    const chapters = [chapter("第一讲 加法", ...exercises), chapter("第二讲 减法", ...exercises)];
    const answers = ["# 习题解答", "# 第一讲 加法", "练习题 1. 2 2. 4 3. 6", "# 第二讲 减法", "练习题 1. 2 2. 4 3. 6", "# 第三讲 乘法", "练习题 1. 2 2. 4 3. 6"];
    expect(bookOutline(book(...chapters, chapter("第三讲 乘法", ...exercises), answers))!.questions).toBe(15);
    // The chapters named again over the answers make no book.
    expect(bookOutline(book(...chapters, answers))).toBeUndefined();
  });

  it("leaves papers, one unit's worksheet and workbooks of lettered choices to the usual way, however long", () => {
    const numbered = (count: number) => Array.from({ length: count }, (_, index) => `${index + 1}. 这是第几道题？`);
    for (const title of ["# 期中测试卷", "# 单元测试题（一）", "# 期末模拟试卷", "# 第一单元 分数的认识"]) {
      expect(bookOutline(pagesOf([[title, ...numbered(8)]])), title).toBeUndefined();
      expect(bookOutline(book([title, ...numbered(8)])), title).toBeUndefined();
    }
    expect(bookOutline(book(...["一", "二", "三", "四"].map(set => [`# 综合测试题（${set}）`, ...numbered(8)])))).toBeUndefined();
    const choices = Array.from({ length: 8 }, (_, index) => [`${index + 1}. 哪一个最大？`, "A. 一 B. 二 C. 三 D. 四"]).flat();
    expect(bookOutline(book(...["一", "二", "三"].map(number => [`# 第${number}讲 比较`, "# 练习题", ...choices])))).toBeUndefined();
  });

  it("leaves a compilation of topics, each numbered under its title and keyed after it, to the usual way", () => {
    const topic = (name: string) => [`# ${name}`, ...Array.from({ length: 6 }, (_, index) => `${index + 1}. He ____ (be) at home yesterday.`),
      "# 参考答案", ...Array.from({ length: 6 }, (_, index) => `${index + 1}．【答案】was`)];
    const names = ["专题01 宾语从句100题", "专题02 状语从句100题", "专题03 动词时态100题"];
    expect(bookOutline(book(["# 目录", ...names.map((name, index) => `${name} ${index * 10 + 3}`)], ...names.map(topic)))).toBeUndefined();
  });

  it("takes three chapters on a few pages for no book either", () => {
    const pages = ["加法", "减法", "乘法"].map((name, index) => chapter(`第${"一二三"[index]}讲 ${name}`, ...exercises));
    expect(bookOutline(pagesOf(pages))).toBeUndefined();
    expect(bookOutline(book(...pages))).toBeDefined();
  });
});

describe("what a book says after an example", () => {
  const outline = { examples: [{ stem: "例1 一共有几个？", lines: [
    { ref: "a", text: "解 三加二等于五。", words: true }, { ref: "b", text: "上面这道题用的是加法，后面几道题也可以这样做。", words: true }, { ref: "c", text: "[图片 x]", words: false }] }] } as unknown as BookOutline;
  const remarks = (...answers: unknown[]) => {
    let at = 0;
    const ask = vi.fn(async () => { const answer = answers[at++]; if (answer instanceof Error) throw answer; return JSON.stringify(answer); });
    return bookRemarks(outline, {} as never, new AbortController().signal, undefined, ask as never);
  };

  it("takes it out only where a quick answer and one thought over say the same", async () => {
    expect([...await remarks({ from: 2 }, { from: 2 })]).toEqual(["b"]);
    expect([...await remarks({ from: 2 }, { from: 3 })]).toEqual([]);
    expect([...await remarks({ from: 0 })]).toEqual([]);
  });

  it("never starts it with a picture, and keeps everything where no answer comes", async () => {
    expect([...await remarks({ from: 3 }, { from: 3 })]).toEqual([]);
    expect([...await remarks(new Error("模型请求超时，请重试。"))]).toEqual([]);
    expect([...await remarks({ from: 2 }, new Error("模型请求超时，请重试。"))]).toEqual([]);
  });
});

describe("a formula that cannot be set", () => {
  it("becomes its words, and its paragraph is given back; the others stay", () => {
    const input = book(["一段文字", "另一段文字"]);
    const blocks = input.units[0].blocks as any[];
    blocks[0].content = [{ type: "text", text: "因为 " }, { type: "mathInline", attrs: { latex: "\\frac{3 \\times 4" } }];
    blocks[1].content = [{ type: "mathInline", attrs: { latex: "3 \\times 4" } }];
    expect(plainBrokenFormulas(input)).toEqual(["page_1_source_1"]);
    expect((input.units[0].blocks as any[])[0].content[1]).toEqual({ type: "text", text: "3 ×4" });
    expect((input.units[0].blocks as any[])[1].content[0].attrs.latex).toBe("3 \\times 4");
  });

  it("is told apart by a long equals sign over a glyph without a name", () => {
    const input = book(["一段文字"]);
    (input.units[0].blocks as any[])[0].content = [{ type: "mathInline", attrs: { latex: "a \\xlongequal{\\text{\uE123} b" } }];
    expect(plainBrokenFormulas(input)).toEqual(["page_1_source_1"]);
    expect((input.units[0].blocks as any[])[0].content[0]).toEqual({ type: "text", text: expect.stringMatching(/^a ?=\s*b$/) });
  });

  it("points out a formula that may not be shown, and keeps it", () => {
    const input = book(["一", "二", "三"]);
    const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
    (input.units[0].blocks as any[])[0].content = [{ type: "text", text: "和是" }, math("\\multicolumn{2}{c}{3}")];
    (input.units[0].blocks as any[])[1].content = [math("\\frac{1}{2}"), math("\\begin{cases}a=1\\\\b=2\\end{cases}")];
    (input.units[0].blocks as any[])[2].content = [math("\\overrightarrow{AB}\\perp\\vec{m}")];
    const before = structuredClone(input.units[0].blocks);
    expect(unshownFormulas(input)).toEqual(["page_1_source_1"]);
    expect(input.units[0].blocks).toEqual(before);
  });
});

describe("the practice and the numbers of a book's examples", () => {
  const exercises = ["# 练习题", "1. 一加一等于几？", "2. 二加二等于几？", "3. 三加三等于几？"];
  const lay = (...examples: string[]) => bookOutline(book(...["一", "二", "三"].map(number => [`# 第${number}讲 练一练`, "# 例题精讲", ...examples, ...exercises])))!;
  const first = (outline: BookOutline) => outline.examples.slice(0, outline.examples.length / 3).map(({ stem, lines }) => [stem, ...lines.map(line => line.text)].join(" / "));

  it("gives each practice its own question and solution after its example, whatever its number", () => {
    expect(first(lay("例1 有三个苹果，一共几个？", "解 三个。", "变式1 有五个苹果，一共几个？", "解 五个。", "例2 有四个梨，一共几个？", "解 四个。", "【变式1】有六个梨，一共几个？", "解 六个。", "跟踪训练2 有七个梨，一共几个？", "【练3】有八个梨，一共几个？", "解 八个。"))).toEqual([
      "例1 有三个苹果，一共几个？ / 解 三个。", "变式1 有五个苹果，一共几个？ / 解 五个。", "例2 有四个梨，一共几个？ / 解 四个。",
      "【变式1】有六个梨，一共几个？ / 解 六个。", "跟踪训练2 有七个梨，一共几个？", "【练3】有八个梨，一共几个？ / 解 八个。"
    ]);
  });

  it("follows numbers with two parts, and says which of them are missing", () => {
    const outline = lay("【例1-1】有三个苹果，一共几个？", "解 三个。", "【例1-2】有五个苹果，一共几个？", "解 五个。", "【例2-1】有四个梨，一共几个？", "解 四个。");
    expect(first(outline)).toEqual(["【例1-1】有三个苹果，一共几个？ / 解 三个。", "【例1-2】有五个苹果，一共几个？ / 解 五个。", "【例2-1】有四个梨，一共几个？ / 解 四个。"]);
    expect(outline.gaps).toEqual([]);
    expect(lay("例1-1 有三个苹果，一共几个？", "例1-3 有五个苹果，一共几个？", "例2-2 有四个梨，一共几个？").gaps.slice(0, 2).map(gap => gap.missing)).toEqual([["1-2"], ["2-1"]]);
    expect(first(lay("例1 有三个苹果，一共几个？", "例1-1 有五个苹果，一共几个？"))).toHaveLength(2);
  });

  it("keeps a mention of a practice or an earlier number in the solution it is printed in", () => {
    expect(first(lay("例1 有三个苹果，一共几个？", "解 三个。", "变式1的解法和例1相同。", "练2次就会了。", "例1-1的方法也行。", "例2的方法更快。", "例2和例3以后再讲。"))).toEqual([
      "例1 有三个苹果，一共几个？ / 解 三个。 / 变式1的解法和例1相同。 / 练2次就会了。 / 例1-1的方法也行。 / 例2的方法更快。 / 例2和例3以后再讲。"
    ]);
  });
});

describe("whether a long scan reads as a chaptered book", () => {
  const long = (pages: string[][]) => [...pages, ...Array.from({ length: Math.max(0, BOOK_PAGES + 1 - pages.length) }, () => ["正文"])];
  const lesson = (number: string) => [`第${number}讲 认识数`, "例1 三个苹果和两个梨一共有几个？", "练习题", "1. 一加一等于几？", "2. 二加二等于几？"];

  it("takes one whose chapters have examples or exercises, and no shorter original", () => {
    expect(readsAsBook(long([lesson("一"), lesson("二"), lesson("三")]))).toBe(true);
    expect(readsAsBook(long([lesson("一"), lesson("二")]))).toBe(false);
    expect(readsAsBook([lesson("一"), lesson("二"), lesson("三")])).toBe(false);
  });

  it("does not take a contents page's names, a textbook's units or a paper's sections for chapters of questions", () => {
    expect(readsAsBook(long([["目录", "第一讲 认识数", "第二讲 加法", "第三讲 减法", "第四讲 乘法"]]))).toBe(false);
    expect(readsAsBook(long([["第一单元 春天", "课文写了春天的景色。"], ["第二单元 夏天", "课文写了夏天的景色。"], ["第三单元 秋天", "课文写了秋天的景色。"]]))).toBe(false);
    expect(readsAsBook(long([["期中测试卷", "一、选择题", "1. 一加一等于几？"], ["二、填空题", "2. 二加二等于几？"], ["三、解答题", "3. 三加三等于几？"]]))).toBe(false);
    expect(readsAsBook(long(["1", "2", "3"].map(unit => [`Unit ${unit} My day`, "一、根据句意填空", "1. He ____ to school.", "2. She ____ a book."])))).toBe(false);
  });

  it("leaves a workbook of lettered choices to the checks made for them", () => {
    const choices = (number: string) => [`第${number}讲 认识数`, "练习题", ...[1, 2, 3].flatMap(at => [`${at}. 一加一等于几？`, "A. 1 B. 2 C. 3 D. 4"])];
    expect(readsAsBook(long([choices("一"), choices("二"), choices("三")]))).toBe(false);
  });

  it("finds a page whose choices may be drawings, in a row or line by line, but not letters in a sentence", () => {
    expect(drawnChoices(["1. 哪个图形是圆？", "A. B. C. D."], 4)).toBe(true);
    expect(drawnChoices(["1. 哪个图形是圆？", "A.", "B.", "C."], 3)).toBe(true);
    expect(drawnChoices(["A. 圆 B. 方"], 0)).toBe(false);
    expect(drawnChoices(["5. 两个门分别开在 B、E 处 C. 点不变"], 2)).toBe(false);
    expect(drawnChoices(["下面哪个图形是圆？", "A B C D"], 4)).toBe(true);
    expect(drawnChoices(["如图，A、B 两点相距 5 米。", "A、B、C 三点在一条直线上。"], 1)).toBe(false);
    expect(drawnChoices(["如图，求阴影的面积。", "A", "B", "C", "D"], 1)).toBe(false);
    expect(drawnChoices(["(A) 图(2)＞图(1)", "(B) 图(3)＞图(1)"], 1)).toBe(false);
    expect(drawnChoices(["A. 圆形 B. 方形"], 1)).toBe(false);
  });
});
