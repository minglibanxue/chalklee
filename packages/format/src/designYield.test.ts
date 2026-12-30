import { describe, expect, it } from "vitest";
import { chalkLeeDesignQuestionGround, chalkLeeDesignSolutionLabels, chalkLeeOwnLookCss, chalkLeeStyleTableCss, compileChalkLeeDesignStyles, type ChalkLeeStyleTable } from "./index";

const table = (paragraphs: Record<string, object>): ChalkLeeStyleTable => ({
  version: 1, paragraphs: Object.fromEntries(Object.entries(paragraphs).map(([id, look]) => [id, { id, name: id, look }]))
});
/** The document's compiled rules, without the scope every selector carries. */
const drawn = (css: string, panelCss: string) => compileChalkLeeDesignStyles(css, "paper", { panelCss }).css
  .replace(/,\n#chalklee-print-root [^\n]*?(?=,\n| \{)/g, "")
  .replaceAll(':is([data-chalklee-design="paper"] .chalklee-editor-content, [data-chalklee-design="paper"] .chalklee-editor-content *)', "")
  .replace(/:not\(:where\(\.chalklee-question-object-head,[^{]*?\)\)(?=,\n| \{|::)/g, "");
const styled = (css: string, paragraphs: Record<string, object>) => drawn(css, chalkLeeStyleTableCss(table(paragraphs)));

describe("a document's CSS beside the panel's settings", () => {
  it("is compiled as it stands where the panel sets nothing it does", () => {
    const css = "h1, h2 { font-size: 20pt !important; margin: 4pt auto !important; }\np { color: #333333; }";
    expect(styled(css, { h1: { color: "#0000ff" } })).toBe(drawn(css, ""));
  });

  it("leaves what the panel sets for a heading to it, and draws the rest", () => {
    const css = styled("h1, h2 { font-size: 20pt !important; font-weight: bold !important; }", { h1: { fontSizePt: 15 } });
    expect(css).toMatch(/:is\(h1\):not\(:where\(\[data-pstyle="h1"\]\)\)[^{]*\{ font-size: 20pt !important/);
    expect(css).toMatch(/:is\(h1\) \{ font-weight: bold !important/);
    expect(css).toMatch(/:is\(h2\) \{ font-size: 20pt !important; font-weight: bold !important/);
  });

  it("leaves a heading's number to what the panel sets for it alone", () => {
    const css = styled("h1 { font-size: 30pt !important; }\nh1 [data-chalklee-heading-number] { font-size: 12pt !important; letter-spacing: 3pt; }", { h1: { number: { fontSizePt: 20 } } });
    expect(css).toMatch(/:is\(h1\) \{ font-size: 30pt !important/);
    expect(css).toMatch(/:is\(h1 \[data-chalklee-heading-number\]\):not\(:where\(\[data-pstyle="h1"\] \.chalklee-heading-number, [^{]*\{ font-size: 12pt !important/);
    expect(css).not.toMatch(/:is\(h1 \[data-chalklee-heading-number\]\) \{ font-size/);
    expect(css).toMatch(/letter-spacing: 3pt/);
  });

  it("leaves the lines and grounds of a table drawn its own way to it, and none of its room", () => {
    const css = drawn("[data-chalklee-table] td, blockquote { border: 1pt solid #fac8a0 !important; padding: 3pt !important; }", "");
    expect(css).toMatch(/:not\(:where\(\[data-chalklee-table\]\[data-table-look\], \[data-chalklee-table\]\[data-table-look\] \*\)\)[^{]*\{ border: 1pt solid #fac8a0 !important/);
    expect(css).toMatch(/:is\(\[data-chalklee-table\] td\) \{ padding: 3pt !important/);
    expect(css).toMatch(/:is\(blockquote\) \{ border: 1pt solid #fac8a0 !important; padding: 3pt !important/);
  });

  it("leaves the ground behind a class of questions to the panel, and its answers their own", () => {
    const css = styled('[data-chalklee-category="2"] [data-chalklee-region="stem"], [data-chalklee-category="2"] [data-chalklee-region="answer"] { background: #e5e5e5; }', { "q.2": { background: "#fff3e0" } });
    expect(css).toMatch(/region="stem"\]\):not\(:where\([^{]*\{ background: #e5e5e5/);
    expect(css).toMatch(/region="answer"\]\) \{ background: #e5e5e5/);
  });

  it("draws the labels the CSS writes by the label the document sets", () => {
    const css = ':is([data-chalklee-region="answer"], [data-chalklee-region="analysis"])::before { content: "【" attr(data-label) "】"; }\n[data-chalklee-region="analysis"] > p::before { content: "解："; }\n[data-chalklee-region="analysis"]::after { content: "★"; }\nh2::before { content: "第"; }';
    const compiled = drawn(css, "");
    expect(compiled).toContain('content: "【" var(--chalklee-label, attr(data-label)) "】"');
    expect(compiled).toContain('content: var(--chalklee-label, "解：")');
    expect(compiled).toContain('content: "★"');
    expect(compiled).toContain('content: "第"');
    expect(chalkLeeDesignSolutionLabels(css)).toEqual({ analysis: "解：" });
  });

  it("finds the ground the CSS puts behind a class of questions, and takes it off", () => {
    const css = '[data-chalklee-category="2"] [data-chalklee-region="stem"], [data-chalklee-category="2"] [data-chalklee-options], h2 { padding: 2pt; background: #E5E5E5; }\n[data-chalklee-category="3"] { background: #ffffee; }\n[data-chalklee-category="2"] [data-chalklee-region="answer"] { background: #eeeeff; }';
    const { color, rest } = chalkLeeDesignQuestionGround(css, 2);
    expect(color).toBe("#e5e5e5");
    expect(rest).toMatch(/h2 \{ padding: 2pt; background: #E5E5E5/);
    expect(rest.match(/#E5E5E5/g)).toHaveLength(1);
    expect(rest).toMatch(/\[data-chalklee-options\] \{ padding: 2pt/);
    expect(rest).toContain("#ffffee");
    expect(rest).toContain("#eeeeff");
    expect(chalkLeeDesignQuestionGround(css, 4)).toEqual({ color: null, rest: css });
  });

  it("gives up one side of a margin and keeps the others", () => {
    const css = styled("h2 { margin: 9pt auto 11pt !important; }", { h2: { spaceBeforePt: 40 } });
    expect(css).toMatch(/:not\(:where\(\[data-pstyle="h2"\]\)\)[^{]*\{ margin-top: 9pt !important/);
    expect(css).toMatch(/:is\(h2\) \{ margin-right: auto !important; margin-bottom: 11pt !important; margin-left: auto !important/);
  });

  it("gives way however much its selector says about the same part of a question", () => {
    const css = styled('[data-chalklee-category="3"] [data-chalklee-region="analysis"][data-label="解析"] > p:first-of-type { margin-left: 0 !important; }', { "q.3.analysis": { indentLeftChars: 2 } });
    expect(css).toContain(':not(:where([data-chalklee-category="3"] [data-chalklee-region="analysis"] p');
    expect(css.match(/\{/g)).toHaveLength(1);
  });

  it("gives a class's parts back to a setting on the whole class, but not the colour answers are marked in", () => {
    const css = '[data-chalklee-category="2"] [data-chalklee-region="stem"] p { font-family: serif; }\n[data-chalklee-category="2"] [data-chalklee-region="answer"] p { color: #ff0000; }\n[data-chalklee-region="stem"] p { line-height: 2; }';
    const out = styled(css, { "q.2": { fontFamilies: ["KaiTi"], color: "#0000ff", lineHeight: 1.5 } });
    expect(out.match(/:not\(:where\(\[data-chalklee-category="2"\] \*\)\)/g)).toHaveLength(1);
  });

  it("only stops shouting where a rule is about a narrower case", () => {
    const css = styled("[data-chalklee-table] p { color: #ff0000 !important; }", { body: { color: "#0000ff" } });
    expect(css).toMatch(/:is\(\[data-chalklee-table\] p\):not\(:where\(\[data-chalklee-table\]\[data-table-look\][^{]*\{ color: #ff0000;? \}/);
    expect(css).toMatch(/:not\(:where\(\[data-pstyle="body"\][^{]*\{ color: #ff0000 !important/);
    expect(styled("[data-chalklee-table] p { color: #ff0000; }", { body: { color: "#0000ff" } })).toBe(drawn("[data-chalklee-table] p { color: #ff0000; }", ""));
  });

  it("gives way to one question drawn its own way", () => {
    const own = chalkLeeOwnLookCss(undefined, 2, { text: { fontSizePt: 14 } }, "q-1");
    expect(drawn('[data-chalklee-category="2"] [data-chalklee-region="stem"] p { font-size: 10pt !important; }', own)).toContain('[data-node-id="q-1"]');
  });

  it("leaves all questions sharing a local override out of the document rule", () => {
    const own = chalkLeeOwnLookCss(undefined, 2, { text: { fontSizePt: 14 } }, ["q-1", '"] *', "q-3"]);
    const css = drawn('[data-chalklee-category="2"] [data-chalklee-region="stem"] p { font-size: 10pt !important; }', own);
    expect(css).toContain('[data-node-id="q-1"]');
    expect(css).toContain('[data-node-id="q-3"]');
    expect(own).not.toContain('"] *');
  });

  it("keeps generated text and the paper's own variables out of it", () => {
    const css = "h2::before { color: #ffffff !important; }\n:root { color: #222222; --design-primary: #ff7242; }";
    expect(styled(css, { h2: { color: "#0000ff" }, body: { color: "#0000ff" } })).toBe(drawn(css, ""));
  });

  it("still refuses nested rules", () => {
    expect(() => styled("h1 { font-size: 20pt; & span { color: red; } }", { h1: { fontSizePt: 15 } })).toThrow();
  });
});
