import { describe, expect, it } from "vitest";
import { chalkLeeQuestionSpacePt, isChalkLeeOrdinaryApart, chalkLeeDrawnNumbering, CHALKLEE_ORDINARY_QUESTION,
  chalkLeeCategoryEnsured, chalkLeeCategoryName, chalkLeeCategoryNamed, chalkLeeFreeCategory,
  CHALKLEE_CATEGORY_NUMBER_BADGES, CHALKLEE_OFFERED_CATEGORIES, chalkLeeCategoryBadgeSplit, chalkLeeCategoryNumberDeclarations, chalkLeeCategoryNumberText,
  chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, chalkLeeCategoryRelabeled, chalkLeeCategorySpacePt, chalkLeeOwnLookCss, chalkLeeStyleTableForOwnLook, chalkLeeParagraphLook, chalkLeeQuestionNumbering,
  chalkLeeStyleTableCategories, chalkLeeStyleTableWithoutCategory, isChalkLeeCategoryName,
  chalkLeeParagraphLookDeclarations, chalkLeeParagraphLooks, chalkLeeQuestionStyleKey, chalkLeeQuestionStyleKeys, chalkLeeStyleKeyFor,
  chalkLeeStyleSelector, chalkLeeStyleTableCss, chalkLeeStyleTableWithStrong, chalkLeeStyleTableIsEmpty, chalkLeeStyleTableIssues, isChalkLeeStyleKey,
  type ChalkLeeParagraphLook, type ChalkLeeParagraphStyle, type ChalkLeeStyleTable
} from "./styleTable";
import { compileChalkLeeDesignStyles, mergeChalkLeeDesignStyles, validateChalkLeeDesign } from "./design";

const style = (id: string, look: ChalkLeeParagraphLook, basedOn?: string): ChalkLeeParagraphStyle => ({ id, name: id, ...(basedOn ? { basedOn } : {}), look });
const table = (paragraphs: Record<string, ChalkLeeParagraphStyle>, lists?: Record<string, unknown>): ChalkLeeStyleTable => ({ version: 1, paragraphs, lists: lists as ChalkLeeStyleTable["lists"] });

describe("ChalkLee style table", () => {
  it("gives the fields a style sets and leaves the rest to the application", () => {
    const look = chalkLeeParagraphLook(table({ h2: style("h2", { fontSizePt: 14, fontWeight: "bold" }) }), "h2");
    expect(look).toEqual({ fontSizePt: 14, fontWeight: "bold" });
    expect(chalkLeeParagraphLook(undefined, "h2")).toEqual({});
    expect(chalkLeeParagraphLook(table({ h2: style("h2", {}) }), "h4")).toEqual({});
  });

  it("takes what a style leaves out from the style it is based on, the nearest one winning", () => {
    const styles = table({
      h2: style("h2", { fontSizePt: 14, color: "#aa0000" }),
      "h2.example": style("h2.example", { color: "#0000aa" }, "h2"),
      "h2.example.small": style("h2.example.small", { fontSizePt: 12 }, "h2.example")
    });
    expect(chalkLeeParagraphLook(styles, "h2.example.small")).toEqual({ fontSizePt: 12, color: "#0000aa" });
  });

  it("stops at a base that is missing or loops, so a hand-edited file cannot hang the editor", () => {
    expect(chalkLeeParagraphLook(table({ body: style("body", { lineHeight: 1.6 }, "gone") }), "body")).toEqual({ lineHeight: 1.6 });
    const loop = table({ a: style("a", { color: "#111111" }, "b"), b: style("b", { fontSizePt: 11 }, "a") });
    expect(chalkLeeParagraphLook(loop, "a")).toEqual({ color: "#111111", fontSizePt: 11 });
  });

  it("draws an indent in characters by the size of the words, until a later one says points", () => {
    const styles = table({
      base: style("base", { firstLineIndentChars: 2, firstLineIndentPt: 21, indentLeftChars: 1, indentLeftPt: 10.5 }),
      "role.note": { ...style("role.note", { firstLineIndentPt: 30 }), basedOn: "base" }
    });
    expect(chalkLeeParagraphLookDeclarations(chalkLeeParagraphLook(styles, "base"))).toEqual(["text-indent: 2em", "margin-left: 1em"]);
    expect(chalkLeeParagraphLook(styles, "role.note")).toEqual({ firstLineIndentPt: 30, indentLeftChars: 1, indentLeftPt: 10.5 });
    expect(chalkLeeStyleTableIssues(table({ body: style("body", { indentLeftChars: 40 }) }))).toHaveLength(1);
  });

  it("writes a paragraph's look where the paragraph is drawn, headings included", () => {
    const styles = table({
      h2: style("h2", { fontSizePt: 14, spaceBeforePt: 12, textAlign: "center" }),
      body: style("body", { lineHeight: 1.75, firstLineIndentPt: 21 }),
      "q.stem": style("q.stem", { fontWeight: "bold" }),
      "role.byline": style("role.byline", { color: "#666666" })
    });
    const css = chalkLeeStyleTableCss(styles);
    expect(css).toContain('[data-pstyle="h2"] { font-size: 14pt; text-align: center; margin-top: 12pt; margin-left: auto; margin-right: auto; }');
    expect(css).toMatch(/\[data-pstyle="body"\]:not\(:where\(.+\)\) \{ line-height: 1\.75; \}/);
    // A first line set in is for running text: a cell's words, a list's and a centred line's stay where they are.
    expect(css).toMatch(/\[data-pstyle="body"\].+:not\(:where\(td \*, th \*, \[data-chalklee-list\], .+center.+\)\) \{ text-indent: 21pt; \}/);
    expect(css).toMatch(/\[data-chalklee-region="stem"\] p, .+ \{ font-weight: 700; \}/);
    expect(css).toContain('[data-pstyle="role.byline"] { color: #666666; }');
    // A template's tag round a heading's words takes the heading's own colours.
    expect(chalkLeeStyleTableCss(table({ h2: style("h2", { color: "#ffc000", background: "#00b050" }) }))).toContain('[data-pstyle="h2"] > .chalklee-heading-text { color: inherit; background-color: #00b050; }');
    expect(chalkLeeStyleTableCss(undefined)).toBe("");
    expect(chalkLeeStyleTableCss(table({ h2: style("h2", {}) }))).toBe("");
  });

  it("sets an option's letter in the option's face, size, weight and colour, of its class as well", () => {
    const css = chalkLeeStyleTableCss(table({
      "q.option": style("q.option", { fontFamilies: ["KaiTi"], fontSizePt: 12, fontWeight: "bold", color: "#c00000", spaceBeforePt: 6 }),
      "q.2.option": style("q.2.option", { italic: true })
    }));
    expect(css).toMatch(/^\[data-chalklee-option\]\S*:not\(.*\) > \.chalklee-option-marker \{ font-family: KaiTi; font-size: 12pt; font-weight: 700; color: #c00000; \}$/m);
    expect(css).toMatch(/^\[data-chalklee-category="2"\] \[data-chalklee-option\].* > \.chalklee-option-marker \{ font-style: italic; \}$/m);
    // A class bold as a whole has bold letters too, and an option to tick keeps its letter out of sight.
    expect(chalkLeeStyleTableCss(table({ "q.2": style("q.2", { fontWeight: "bold" }) }))).toMatch(/^:where\(.*:not\(\[data-marker="circle"\].*\) > \.chalklee-option-marker \{ font-weight: 700; \}$/m);
    // Nothing of the option's paragraphs: its spacing stays with its words.
    expect(css).not.toMatch(/chalklee-option-marker \{[^}]*margin/);
  });

  it("leaves 一类题's 题间距 before every question and a class's own before its questions", () => {
    let styles = chalkLeeCategoryNumberingWith(undefined, 1, { spaceBeforePt: 14, label: "例" });
    // 一类 keeps its spacing, as it keeps its frame; its numbers are the paper's.
    expect(styles?.categories?.["1"]).toEqual({ spaceBeforePt: 14 });
    styles = chalkLeeCategoryNumberingWith(styles, 2, { spaceBeforePt: 24 });
    const css = chalkLeeStyleTableCss(styles);
    expect(css).toContain(":root { --chalklee-question-spacing: 14pt; }");
    expect(css).toContain('[data-following-block="question"][data-following-category="2"] { --chalklee-following-space: 24pt; }');
    // The sheet compiles under a document's scope, :root included.
    expect(() => compileChalkLeeDesignStyles(css, "doc-one", { ownSheet: true })).not.toThrow();
    expect(chalkLeeCategorySpacePt(styles, 3)).toBeNull();
    expect(chalkLeeStyleTableIssues({ version: 1, paragraphs: {}, categories: { 2: { spaceBeforePt: 400 } } })).toEqual(["例题的题间距须在 0 至 144 磅之间"]);
    // Cleared, 二类 follows 一类 again.
    expect(chalkLeeCategoryNumberingWith(styles, 2, { spaceBeforePt: null })?.categories?.["2"]).toBeUndefined();
  });

  it("draws the words of a question in parts before its parts as its stem, of its class as well", () => {
    const part = (mode: string) => `.group[data-question-number-mode="${mode}"] [data-chalklee-region="material"] p`;
    expect(chalkLeeStyleSelector("q.stem")!.split(", ")).toEqual(['[data-chalklee-region="stem"] p', part("auto"), part("fixed")]);
    // The class is written on the question in parts itself.
    expect(chalkLeeStyleSelector("q.2.stem")!.split(", ")).toEqual([
      '[data-chalklee-category="2"] [data-chalklee-region="stem"] p', `[data-chalklee-category="2"]${part("auto")}`, `[data-chalklee-category="2"]${part("fixed")}`
    ]);
  });

  it("says nothing for a style no paragraph can take", () => {
    expect(chalkLeeStyleTableCss(table({ h9: style("h9", { fontSizePt: 12 }), "q.stem.x": style("q.stem.x", { fontSizePt: 12 }) }))).toBe("");
  });

  it("resolves a node to the style it is drawn by", () => {
    expect(chalkLeeStyleKeyFor({ type: "heading", attrs: { level: 3 } })).toBe("h3");
    expect(chalkLeeStyleKeyFor({ type: "heading", attrs: { level: 9 } })).toBe("h1");
    expect(chalkLeeStyleKeyFor({ type: "paragraph", attrs: { role: " byline " } })).toBe("role.byline");
    expect(chalkLeeStyleKeyFor({ type: "paragraph", attrs: {} })).toBe("body");
    expect(chalkLeeStyleKeyFor({ type: "question", attrs: {} })).toBe(null);
    expect(chalkLeeStyleKeyFor(null)).toBe(null);
  });

  // The editor asks with a live ProseMirror node, whose type is an object rather than a name: answered null there, no
  // paragraph would carry `data-pstyle` and the sheet would draw nothing at all.
  it("resolves a ProseMirror node as well as document JSON", () => {
    expect(chalkLeeStyleKeyFor({ type: { name: "heading" }, attrs: { level: 4 } })).toBe("h4");
    expect(chalkLeeStyleKeyFor({ type: { name: "paragraph" }, attrs: {} })).toBe("body");
    expect(chalkLeeStyleKeyFor({ type: { name: "question" }, attrs: {} })).toBe(null);
    expect(chalkLeeStyleKeyFor({ type: {} })).toBe(null);
  });

  it("knows the keys a style may be written for", () => {
    expect(["h1", "h6", "body", "q.stem", "q.option", "q.answer", "q.analysis", "role.byline"].every(isChalkLeeStyleKey)).toBe(true);
    expect(["h7", "h0", "q.", "q.a b", "role.", ""].some(isChalkLeeStyleKey)).toBe(false);
    expect(chalkLeeStyleSelector("q.option")).toBe("[data-chalklee-option] p");
    expect(chalkLeeStyleSelector("h9")).toBe(null);
  });

  it("tells an empty sheet from one that says something", () => {
    expect(chalkLeeStyleTableIsEmpty(undefined)).toBe(true);
    expect(chalkLeeStyleTableIsEmpty(table({}))).toBe(true);
    expect(chalkLeeStyleTableIsEmpty(table({ h1: style("h1", {}) }))).toBe(false);
  });

  it("styles a question's parts by its class, 一类 by the questions' own looks", () => {
    expect(CHALKLEE_OFFERED_CATEGORIES).toEqual([1, 2, 3]);
    expect(chalkLeeQuestionStyleKey(2, "stem")).toBe("q.2.stem");
    expect(chalkLeeQuestionStyleKey(4)).toBe("q.4");
    expect(chalkLeeQuestionStyleKey(1, "stem")).toBe("q.stem");
    // A 二类 stem follows every question's stem, and then the class's own look.
    expect(chalkLeeQuestionStyleKeys(2, "stem")).toEqual(["q.stem", "q.2.stem"]);
    // So does a 普通题's, which looks as every question's until it has a look of its own.
    expect(chalkLeeQuestionStyleKeys(1, "stem")).toEqual(["q.stem", "q.1.stem"]);
    expect(chalkLeeQuestionStyleKeys(undefined, "option")).toEqual(["q.option", "q.1.option"]);
    expect(chalkLeeQuestionStyleKeys("练习", "answer")).toEqual(["q.answer", "q.1.answer"]);
    expect(chalkLeeStyleTableIsEmpty({ version: 1, paragraphs: {}, categories: { 2: {} } })).toBe(false);
    expect(isChalkLeeStyleKey("q.1.stem")).toBe(true);
    expect(isChalkLeeStyleKey("q.2.stem")).toBe(true);
  });

  it("calls a class by its name, else by the prefix it prints, and finds it by either or its place", () => {
    const sheet: ChalkLeeStyleTable = { version: 1, paragraphs: {}, categories: { 3: { label: "巩固" }, 4: { label: "辨" } } };
    expect([1, 2, 3, 4, 11, 20].map(kind => chalkLeeCategoryName(sheet, kind))).toEqual(["普通题", "例题", "巩固", "辨", "十一类题", "二十类题"]);
    // 例题 printing nothing, or another word, is 例题 still; one never named goes by what it prints.
    expect(chalkLeeCategoryName(chalkLeeCategoryRelabeled(sheet, 2, ""), 2)).toBe("例题");
    expect(chalkLeeCategoryRelabeled(sheet, 2, "典例")?.categories?.["2"]).toEqual({ kind: "例题", label: "典例" });
    expect(chalkLeeCategoryName({ ...sheet, categories: { 2: { label: "典例" } } }, 2)).toBe("典例");
    // Back to its own prefix, the name says itself and is not written.
    expect(chalkLeeCategoryRelabeled(chalkLeeCategoryRelabeled(undefined, 2, "典例"), 2, "例")?.categories?.["2"]).toBeUndefined();
    expect(chalkLeeCategoryNamed({ ...sheet, categories: { 5: { kind: "跟踪训练", label: "训练" } } }, "跟踪训练")).toBe(5);
    expect(chalkLeeCategoryNamed(sheet, "巩固")).toBe(3);
    expect(chalkLeeCategoryNamed(sheet, "例")).toBe(2);
    expect(chalkLeeCategoryNamed(sheet, "【例】")).toBe(2);
    // 例题 was a class's name once; it is found by what it printed.
    expect(chalkLeeCategoryNamed(sheet, "例题")).toBe(2);
    expect(chalkLeeCategoryNamed(sheet, "辨")).toBe(4);
    expect(chalkLeeCategoryNamed(sheet, "二类题")).toBe(2);
    expect(chalkLeeCategoryNamed(sheet, "一类")).toBe(1);
    expect(chalkLeeCategoryNamed(sheet, "练习")).toBe(null);
    expect(chalkLeeCategoryNamed(undefined, "练习")).toBe(3);
    // A new class comes after the three every document has, whatever it prints.
    expect(chalkLeeFreeCategory(sheet, [2])).toBe(5);
    expect(chalkLeeFreeCategory(sheet, [5])).toBe(6);
    const added = chalkLeeCategoryEnsured(sheet, "变式", [2])!;
    expect(added.category).toBe(5);
    expect(chalkLeeCategoryNumbering(added.table, 5)?.label).toBe("变式");
    expect(chalkLeeCategoryEnsured(undefined, "变式")?.category).toBe(4);
    expect(chalkLeeCategoryEnsured(undefined, "练习")?.category).toBe(3);
    expect(chalkLeeCategoryEnsured(undefined, "例题")?.category).toBe(2);
    expect(chalkLeeCategoryNumbering(sheet, 4)?.label).toBe("辨");
    expect(chalkLeeCategoryNumbering(sheet, 2)?.label).toBe("例");
    expect(chalkLeeCategoryNumbering(sheet, 5)?.label).toBe("");
    expect(chalkLeeCategoryNumbering(sheet, 1)).toBe(null);
    expect(chalkLeeCategoryNumbering(sheet, "巩固")).toBe(null);
  });

  it("keeps a class added after the first three in the sheet, even with its numbering all the defaults", () => {
    const withLabel = chalkLeeCategoryNumberingWith(undefined, 2, { label: "典例" })!;
    expect(withLabel.categories?.[2]).toEqual({ label: "典例" });
    // Taking the prefix off again leaves the class there: the document still has it.
    // 二类 is in every document: back to its defaults, it is not written. A class after 三类 stays listed.
    expect(chalkLeeCategoryNumberingWith(withLabel, 2, { label: null })).toBeUndefined();
    expect(chalkLeeCategoryNumberingWith(withLabel, 2, { label: "例" })).toBeUndefined();
    expect(chalkLeeCategoryNumberingWith(undefined, 4, { label: "" })?.categories).toEqual({ 4: {} });
    const kept = chalkLeeCategoryNumberingWith(table({ body: style("body", { lineHeight: 1.6 }) }), 3, { brackets: true })!;
    expect(kept.categories?.[3]).toEqual({ brackets: true });
    expect(chalkLeeStyleTableCategories(chalkLeeCategoryNumberingWith(kept, 4, { label: "变式" }))).toEqual([3, 4]);
    // 一类 takes the paper's numbers: only its frame is written.
    expect(chalkLeeCategoryNumberingWith(undefined, 1, { label: "例", boxStyleRef: "box.card" })?.categories).toEqual({ 1: { boxStyleRef: "box.card" } });
    expect(chalkLeeStyleTableIssues(withLabel).join("\n")).toBe("");
    expect(chalkLeeStyleTableIssues({ version: 1, paragraphs: {}, categories: { 例题: {} } }).join("\n")).toContain("按第几类记");
    expect(chalkLeeStyleTableIssues({ version: 1, paragraphs: {}, categories: { 2: { label: "很长很长很长很长的前缀" } } }).join("\n")).toContain("8 个字以内");
    expect(chalkLeeStyleTableIssues({ version: 1, paragraphs: {}, categories: { 2: { color: "red" } } }).join("\n")).toContain("颜色须写成");
    expect(chalkLeeStyleTableIssues({ version: 1, paragraphs: {}, categories: { 2: { boxStyleRef: "a b" } } }).join("\n")).toContain("外框");
  });

  it("takes a class off with its looks", () => {
    const sheet: ChalkLeeStyleTable = {
      version: 1,
      paragraphs: { "q.3.stem": { id: "q.3.stem", name: "三类题的题干", look: { color: "#aa0000" } }, body: style("body", { lineHeight: 1.6 }) },
      categories: { 2: { label: "例" }, 3: { brackets: true }, 4: { label: "变式", numberStyle: "sub" } }
    };
    const without = chalkLeeStyleTableWithoutCategory(sheet, 3)!;
    expect(chalkLeeStyleTableCategories(without)).toEqual([2, 4]);
    expect(Object.keys(without.paragraphs)).toEqual(["body"]);
    expect(chalkLeeStyleTableWithoutCategory({ version: 1, paragraphs: {}, categories: { 2: {} } }, 2)).toBe(undefined);
  });

  it("writes a look's declarations in the order a paper reads them", () => {
    expect(chalkLeeParagraphLookDeclarations({
      fontFamilies: ["SimSun", "Noto Serif SC"], fontSizePt: 12, fontWeight: "bold", italic: true, underline: true,
      color: "#111111", textAlign: "justify", lineHeight: 1.5, spaceBeforePt: 6, spaceAfterPt: 6,
      firstLineIndentPt: 24, indentLeftPt: 12, indentRightPt: 6, background: "#f5f5f5",
      border: { style: "solid", widthPt: 0.5, color: "#cccccc" }, paddingPt: { top: 2, right: 3, bottom: 2, left: 3 }
    })).toEqual([
      'font-family: SimSun, "Noto Serif SC"', "font-size: 12pt", "font-weight: 700", "font-style: italic",
      "text-decoration: underline", "color: #111111", "text-align: justify", "line-height: 1.5",
      "margin-top: 6pt", "margin-bottom: 6pt", "text-indent: 24pt", "margin-left: 12pt", "margin-right: 6pt",
      "background: #f5f5f5", "border: 0.5pt solid #cccccc", "padding: 2pt 3pt 2pt 3pt"
    ]);
    expect(chalkLeeParagraphLookDeclarations({ border: { style: "none", widthPt: 0, color: "#000000" } })).toEqual([]);
  });

  it("draws a border on the sides a look names, the others cleared", () => {
    const border = { style: "solid" as const, widthPt: .75, color: "#cccccc" };
    expect(chalkLeeParagraphLookDeclarations({ border, borderSides: ["bottom", "top"] })).toEqual(["border: 0", "border-top: 0.75pt solid #cccccc", "border-bottom: 0.75pt solid #cccccc"]);
    // All four named is the same as none, and sides without a border draw nothing.
    expect(chalkLeeParagraphLookDeclarations({ border, borderSides: ["top", "right", "bottom", "left"] })).toEqual(["border: 0.75pt solid #cccccc"]);
    expect(chalkLeeParagraphLookDeclarations({ borderSides: ["bottom"] })).toEqual([]);
  });

  it("draws a category's numbering with the paper's own variables, which only the application's sheet may set", () => {
    // The editor compiles the style sheet beside the document's CSS, as the application's own sheet: the --chalklee-
    // variables it writes must pass there, or a category numbering would take the editor down.
    const numbering = { ...table({}), categories: { 2: { label: "例", numberStyle: "sub" as const, color: "#3b5b92", labelColor: "#3b5b92" } } };
    const sheet = chalkLeeStyleTableCss(numbering);
    expect(sheet).toContain("--chalklee-number-before");
    expect(() => compileChalkLeeDesignStyles(sheet, "doc-one", { ownSheet: true })).not.toThrow();
    // A document's own CSS reads those variables; it does not set them, nor name variables of its own outside --design-.
    expect(() => validateChalkLeeDesign(sheet)).toThrow("--design-");
    expect(() => validateChalkLeeDesign(":root { --chalklee-number-color: #3b5b92 }")).toThrow("--design-");
    expect(() => validateChalkLeeDesign(":root { --design-primary: #3b5b92 }")).not.toThrow();
    expect(() => validateChalkLeeDesign(":root { --mine: #3b5b92 }")).toThrow("--design-");
  });

  it("draws a class's numbers as one piece, a teacher's own numbers too, in looks the paper's sheet takes", () => {
    for (const numberLook of CHALKLEE_CATEGORY_NUMBER_BADGES) {
      const sheet = chalkLeeStyleTableCss({ ...table({}), categories: { 2: { numberLook, labelColor: "#3b5b92" } } });
      expect(() => compileChalkLeeDesignStyles(sheet, "doc-one", { ownSheet: true }), numberLook).not.toThrow();
      // Numbers typed by the teacher are drawn in the piece as well, written as the class writes its own.
      expect(sheet, numberLook).toContain('[data-chalklee-category="2"]:where(:not([data-own-number])) > .chalklee-question-object-head .chalklee-question-number::before');
    }
    // A piece sets the number apart: no 【】. 双色 leaves a gap after 例 where its colours meet.
    const duo = chalkLeeCategoryNumbering({ ...table({}), categories: { 2: { numberLook: "duo", brackets: true } } }, 2)!;
    expect(duo.brackets).toBe(false);
    expect(chalkLeeCategoryNumberText(duo, 1)).toBe("例1");
    expect(chalkLeeCategoryNumberDeclarations(duo)).toContain('--chalklee-number-before: "例\u2002"');
    expect(chalkLeeCategoryBadgeSplit(duo)).toBe("calc(1.3em)");
    // Its words are written apart from the number, in a colour of their own, and the scoped sheet keeps them so.
    expect(chalkLeeCategoryNumberDeclarations(duo)).toContain('--chalklee-number-words: "例\u2002"');
    const scoped = compileChalkLeeDesignStyles(chalkLeeStyleTableCss({ ...table({}), categories: { 2: { numberLook: "duo" } } }), "doc-one", { ownSheet: true }).css;
    expect(scoped).toMatch(/\)::before::marker \{[^}]*color: #ffffff/);
    // One colour throughout: nothing to split.
    expect(chalkLeeCategoryBadgeSplit({ ...duo, badge: "filled" })).toBe("0px");
    expect(chalkLeeStyleTableIssues({ ...table({}), categories: { 2: { numberLook: "stamp" as never } } })).toEqual(["例题的题号样子不认识"]);
  });

  it("draws one question's number its own way over its class's, and leaves the rest of the class alone", () => {
    const sheet = { ...table({}), categories: { 2: { label: "例", numberLook: "filled" as const, color: "#3b5b92" } } };
    const css = chalkLeeOwnLookCss(sheet, 2, { numberLook: "duo", color: "#aa0000", spaceBeforePt: 20 }, "q_7");
    expect(css).toContain('[data-node-id="q_7"]');
    expect(css).toContain("--chalklee-number-color: #aa0000");
    expect(css).toContain("--chalklee-question-spacing: 20pt");
    expect(() => compileChalkLeeDesignStyles(css, "doc-one", { ownSheet: true })).not.toThrow();
    // As words again though its class is drawn as a piece.
    expect(chalkLeeQuestionNumbering(sheet, { category: 2, ownLook: { numberLook: "none" } })?.badge ?? null).toBeNull();
    expect(chalkLeeQuestionNumbering(sheet, { category: 2 })?.badge).toBe("filled");
    // A frame is drawn on the question itself; a name that is no id draws nothing.
    expect(chalkLeeOwnLookCss(sheet, 2, { boxStyleRef: "box.note" }, "q_7")).toBe("");
    expect(chalkLeeOwnLookCss(sheet, 2, { color: "#aa0000" }, '"] *')).toBe("");
  });

  it("writes one question's words its own way over its class's, and answers keep a colour of their own", () => {
    const sheet = table({ "q.stem": { id: "q.stem", name: "题干", look: { fontSizePt: 12 } }, "q.2": { id: "q.2", name: "例题", look: { italic: true } },
      "q.2.answer": { id: "q.2.answer", name: "例题的答案", look: { color: "#00aa00" } } });
    const own = { text: { fontSizePt: 14, color: "#aa0000", underline: true } };
    const css = chalkLeeOwnLookCss(sheet, 2, own, "q_7"), rule = (part: string) => css.split("\n").find(line => line.includes(part))!;
    expect(rule("stem")).toMatch(/font-size: 14pt.*text-decoration: underline.*color: #aa0000/);
    expect(rule("answer")).toContain("font-size: 14pt");
    expect(rule("answer")).not.toContain("color: #aa0000");
    expect(() => compileChalkLeeDesignStyles(css, "doc-one", { ownSheet: true })).not.toThrow();
    // As a whole class's: under its parts, save where those or every question's say otherwise.
    const all = chalkLeeStyleTableForOwnLook(sheet, 2, own)!;
    const looks = (key: string) => all.paragraphs[key]?.look;
    expect([looks("q.2"), looks("q.2.stem"), looks("q.2.option"), looks("q.2.answer")]).toEqual([{ italic: true, ...own.text }, { fontSizePt: 14 }, undefined, { color: "#00aa00" }]);
    expect(chalkLeeStyleTableIssues(all)).toEqual([]);
    // All 普通题 so: in words of their own, what the other classes start from staying as it is.
    const plain = chalkLeeStyleTableForOwnLook(sheet, 1, { ...own, spaceBeforePt: 20, color: "#aa0000" })!;
    expect([plain.paragraphs["q.stem"].look, plain.paragraphs["q.1"].look, plain.paragraphs["q.1.stem"].look]).toEqual([{ fontSizePt: 12 }, own.text, { fontSizePt: 14 }]);
    expect(plain.categories).toEqual({ 1: { color: "#aa0000", apart: { spaceBeforePt: 20 } } });
    expect(chalkLeeParagraphLooks(plain, chalkLeeQuestionStyleKeys(2, "stem"))).toEqual({ fontSizePt: 12 });
  });

  it("gives 普通题 a look of its own: the paper's numbers drawn another way, its words and space apart from the rest's", () => {
    const sheet: ChalkLeeStyleTable = { ...table({ "q.1.stem": style("q.1.stem", { color: "#aa0000" }) }),
      categories: { 1: { numberLook: "filled", color: "#3b5b92", spaceBeforePt: 8, apart: { spaceBeforePt: 16 } } } };
    expect(chalkLeeStyleTableIssues(sheet)).toEqual([]);
    expect([chalkLeeQuestionSpacePt(sheet, 1), chalkLeeQuestionSpacePt(sheet, 2), isChalkLeeOrdinaryApart(sheet)]).toEqual([16, 8, true]);
    // Still counted with the paper: no number of a class's, only how it is drawn.
    expect([chalkLeeCategoryNumbering(sheet, 1), chalkLeeQuestionNumbering(sheet, {})]).toEqual([null, null]);
    expect(chalkLeeDrawnNumbering(sheet, undefined)).toEqual({ label: "", numberStyle: "plain", color: "#3b5b92", labelColor: null, brackets: false, badge: "filled" });
    const css = chalkLeeStyleTableCss(sheet), rules = css.split("\n");
    expect(() => compileChalkLeeDesignStyles(css, "doc-one", { ownSheet: true })).not.toThrow();
    expect(rules).toContain(`${CHALKLEE_ORDINARY_QUESTION} [data-chalklee-region="stem"] p, ${[..."auto fixed".split(" ")].map(mode => `${CHALKLEE_ORDINARY_QUESTION}.group[data-question-number-mode="${mode}"] [data-chalklee-region="material"] p`).join(", ")} { color: #aa0000; }`);
    expect(rules).toContain(":root { --chalklee-question-spacing: 8pt; }");
    expect(rules).toContain('[data-following-block="question"]:not([data-following-category]) { --chalklee-following-space: 16pt; }');
    // In a colour alone the number is written as the paper writes it.
    const coloured = chalkLeeStyleTableCss({ ...table({}), categories: { 1: { color: "#3b5b92" } } });
    expect(coloured).toContain("--chalklee-number-color: #3b5b92");
    expect(coloured).not.toContain("--chalklee-number-after");
    // Its entry takes how numbers are drawn, not how they are written or counted; a document's CSS calls it the first class.
    expect(chalkLeeCategoryNumberingWith(undefined, 1, { numberLook: "pill", label: "例", brackets: true, numberStyle: "chinese" })?.categories).toEqual({ 1: { numberLook: "pill" } });
    expect(compileChalkLeeDesignStyles('[data-chalklee-category="1"] { color: red; }', "doc-one").css).toContain(`:is(${CHALKLEE_ORDINARY_QUESTION})`);
  });

  it("draws one 普通题's number as a piece, or as the paper's again where the rest are in pieces", () => {
    const piece = chalkLeeOwnLookCss(undefined, 1, { numberLook: "pill" }, "q_7");
    expect(piece).toContain('--chalklee-number-after: ""');
    expect(() => compileChalkLeeDesignStyles(piece, "doc-one", { ownSheet: true })).not.toThrow();
    expect(chalkLeeOwnLookCss({ ...table({}), categories: { 1: { numberLook: "pill" } } }, 1, { numberLook: "none" }, "q_7")).toBe("");
  });

  it("writes a class's numbers in words of their own, and lays a ground of its own under its answers", () => {
    const written = { ...table({}), categories: { 1: { words: { fontSizePt: 14 } }, 2: { solutionFill: "#fde9d9", solutionSpacePt: 0, words: { fontFamilies: ["KaiTi"], fontWeight: "normal" as const } } } };
    expect(chalkLeeStyleTableIssues(written)).toEqual([]);
    const css = chalkLeeStyleTableCss(written);
    // Over whatever the document's own CSS draws the number with.
    expect(css).toMatch(/\[data-chalklee-category="2"\][^{}]*::before[^{}]*\{[^}]*font-family: "?KaiTi"?[^}]*!important[^}]*font-weight: 400 !important/);
    expect(css).toMatch(/::before[^{}]*\{[^}]*font-size: 14pt !important/);
    expect(css).toMatch(/\[data-chalklee-category="2"\] \[data-chalklee-region="analysis"\][^{}]*\{ background: #fde9d9; \}/);
    expect(css).toContain('[data-chalklee-category="2"] { --chalklee-solution-space: 0pt; }');
    expect(() => compileChalkLeeDesignStyles(css, "doc-one", { ownSheet: true })).not.toThrow();
    expect(chalkLeeStyleTableIssues({ ...table({}), categories: { 2: { solutionFill: "peach", solutionSpacePt: 90, words: { fontSizePt: 2 } } } })).toHaveLength(3);
    expect(chalkLeeCategoryNumberingWith(written, 2, { words: null, solutionFill: null, solutionSpacePt: null })?.categories?.["2"]).toBeUndefined();
    // The ground reaches past labels that stand without a frame.
    expect(css).toMatch(/--chalklee-solution-ground-reach: calc\(-1 \* [^;]*\) 0 #fde9d9, [^;]* 0 #fde9d9;/);
  });

  it("keeps a number drawn as one piece within its line when its words are made larger", () => {
    const css = (numbering: object) => chalkLeeStyleTableCss({ ...table({}), categories: { 2: numbering } } as ChalkLeeStyleTable);
    expect(css({ numberLook: "duo", words: { fontSizePt: 14 } })).toContain("line-height: clamp(1.15em, 1lh - 2pt, 1.5em)");
    // As it has been where the size is the piece's own, or the number is only words.
    expect(css({ numberLook: "duo", words: { fontWeight: "normal" } })).not.toContain("1lh");
    expect(css({ words: { fontSizePt: 14 } })).not.toContain("1lh");
  });

  it("lays a class's ground behind its stem and options alone, reaching past the words with no room taken from them", () => {
    const look = { background: "#e5e5e5", paddingPt: { top: 2, right: 4, bottom: 3, left: 3 }, lineHeight: 1.9 };
    const paper = (more: object, own: object = look) => ({ ...table({}), paragraphs: { "q.2": { id: "q.2", name: "例题", look: own } }, categories: { 2: more } }) as ChalkLeeStyleTable;
    const asked = paper({ groundScope: "asked" }), css = chalkLeeStyleTableCss(asked);
    expect(chalkLeeStyleTableIssues(asked)).toEqual([]);
    // As far left behind subquestions set in line with the stem as behind the stem itself.
    expect(css).toMatch(/\[data-chalklee-subquestions\]\) \{ background: #e5e5e5; box-shadow: calc\(-3pt - var\(--chalklee-sub-indent, 0pt\)\) 0 #e5e5e5, 4pt 0 #e5e5e5; \}/);
    expect(css).not.toMatch(/\[data-chalklee-category="2"\] \{[^}]*background/);
    expect(css).toContain("line-height: 1.9");
    expect(() => compileChalkLeeDesignStyles(css, "doc-one", { ownSheet: true })).not.toThrow();
    // The whole question's where nothing says so, or where it is framed as one piece.
    for (const whole of [paper({}), paper({ groundScope: "asked" }, { ...look, border: { style: "solid", widthPt: 1, color: "#000000" } })]) {
      expect(chalkLeeStyleTableCss(whole)).toContain("background: #e5e5e5");
      expect(chalkLeeStyleTableCss(whole)).not.toContain("[data-chalklee-options]");
    }
    expect(chalkLeeStyleTableIssues(paper({ groundScope: "stem" }))).toHaveLength(1);
  });

  it("draws a paragraph's ground as wide as its words, where they are aligned", () => {
    const css = (look: object) => chalkLeeStyleTableCss({ ...table({}), paragraphs: { "role.key": { id: "role.key", name: "结论", look } } } as ChalkLeeStyleTable);
    expect(css({ background: "#fdeada", fitWords: true, textAlign: "center", indentLeftPt: 0 })).toMatch(/width: fit-content/);
    expect(css({ background: "#fdeada", fitWords: true, textAlign: "center", indentLeftPt: 0 })).toMatch(/margin-left: 0pt; margin-left: auto/);
    expect(css({ background: "#fdeada", fitWords: true, textAlign: "center", indentRightPt: 0 })).toMatch(/margin-right: 0pt;[^}]*margin-right: auto/);
    // Nothing to be as wide as the words.
    expect(css({ fitWords: true, textAlign: "center" })).not.toContain("fit-content");
  });

  it("draws the bold words of running text as they are set, and only bold again when that is taken off", () => {
    const strong = chalkLeeStyleTableWithStrong(undefined, { color: "#ff0080", background: "#fdeada", fontWeight: "normal" })!;
    expect(chalkLeeStyleTableIssues(strong)).toEqual([]);
    expect(chalkLeeStyleTableCss(strong)).toMatch(/p strong[^{}]*\{ [^}]*color: #ff0080[^}]*font-weight: inherit/);
    expect(chalkLeeStyleTableWithStrong(strong, { ...strong.strong, color: null })?.strong).toEqual({ background: "#fdeada", fontWeight: "normal" });
    expect(chalkLeeStyleTableWithStrong(strong, null)).toBeUndefined();
  });

  it("calls a class by the name it was given, whatever it prints, and says what is wrong with one", () => {
    const named = chalkLeeCategoryRelabeled(undefined, 2, "典例");
    expect([chalkLeeCategoryName(named, 2), chalkLeeCategoryNumbering(named, 2)?.label]).toEqual(["例题", "典例"]);
    const bare = chalkLeeCategoryRelabeled(named, 2, "");
    expect([chalkLeeCategoryName(bare, 2), chalkLeeCategoryNumbering(bare, 2)?.label ?? ""]).toEqual(["例题", ""]);
    // Written before classes had names, what it prints says the name.
    expect(chalkLeeCategoryName({ ...table({}), categories: { 2: { label: "典例" } } }, 2)).toBe("典例");
    expect(chalkLeeStyleTableIssues({ ...table({}), categories: { 4: { kind: " ", label: "变式", appliesTo: [""] } } })).toHaveLength(2);
    expect(chalkLeeStyleTableIssues({ ...table({}), categories: { 4: { kind: "变式", appliesTo: ["变式", "跟踪"] } } })).toEqual([]);
  });

  it("reads the document's CSS and the style sheet as one sheet, in that order", () => {
    const page = compileChalkLeeDesignStyles("p { color: #123456; }", "doc-one");
    const sheet = compileChalkLeeDesignStyles(chalkLeeStyleTableCss(table({ h1: style("h1", { fontSizePt: 22 }) })), "doc-one", { ownSheet: true });
    const merged = mergeChalkLeeDesignStyles(page, sheet)!;
    expect(merged.css.indexOf("color: #123456")).toBeLessThan(merged.css.indexOf('[data-pstyle="h1"]'));
    expect(merged.affectsLayout).toBe(true);
    // A paragraph style is drawn anywhere on the paper, so it cannot be replayed on a question measured alone.
    expect(merged.measurementCss).toBe(null);
    expect(mergeChalkLeeDesignStyles(null, undefined)).toBe(null);
    expect(mergeChalkLeeDesignStyles(compileChalkLeeDesignStyles("p { color: red; }", "doc-one"))).toEqual({
      css: compileChalkLeeDesignStyles("p { color: red; }", "doc-one").css, affectsLayout: false, measurementCss: ""
    });
  });
});
