import { describe, expect, it } from "vitest";
import { chalkLeeOwnLookCss, chalkLeeStyleTableCss, compileChalkLeeDesignStyles, type ChalkLeeStyleTable } from "./index";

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
    expect(css).toMatch(/:is\(\[data-chalklee-table\] p\) \{ color: #ff0000;? \}/);
    expect(css).toMatch(/:not\(:where\(\[data-pstyle="body"\][^{]*\{ color: #ff0000 !important/);
    expect(styled("[data-chalklee-table] p { color: #ff0000; }", { body: { color: "#0000ff" } })).toBe(drawn("[data-chalklee-table] p { color: #ff0000; }", ""));
  });

  it("gives way to one question drawn its own way", () => {
    const own = chalkLeeOwnLookCss(undefined, 2, { text: { fontSizePt: 14 } }, "q-1");
    expect(drawn('[data-chalklee-category="2"] [data-chalklee-region="stem"] p { font-size: 10pt !important; }', own)).toContain('[data-node-id="q-1"]');
  });

  it("keeps generated text and the paper's own variables out of it", () => {
    const css = "h2::before { color: #ffffff !important; }\n:root { color: #222222; --design-primary: #ff7242; }";
    expect(styled(css, { h2: { color: "#0000ff" }, body: { color: "#0000ff" } })).toBe(drawn(css, ""));
  });

  it("still refuses nested rules", () => {
    expect(() => styled("h1 { font-size: 20pt; & span { color: red; } }", { h1: { fontSizePt: 15 } })).toThrow();
  });
});
