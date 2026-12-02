import type { ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";

/** "1.", "(2)" and "③" begin something new; "1）×8" and "(60×1000" do not. */
const BEGINS = /^\s*(?:\d{1,3}\s*[.．、](?!\d)|[（(]\s*\w{1,2}\s*[）)]|[⑴-⒇①-⑳])/;
/** A sum that has not come to its end: a sign after a number, a letter by itself, a bracket or a word in quotes. A word cut by its line, "well-", is none. */
const UNENDED = /(?:[\d)\]）%”"]|(?<![A-Za-z])[A-Za-z])\s*(?:[+×÷−-]|\\(?:times|div))\s*$/;
/** How far a bracket may be from where it is cut: a long remark in brackets can have paragraphs of its own. */
const NEAR = 60;

/** The text after a bracket that is never closed, and the text before one that was never opened. */
function cutBrackets(text: string): { open?: string; close?: string } {
  const plain = text.replace(/[（(]\s*[a-zA-Z\d]{1,2}\s*[）)]/g, label => "□".repeat(label.length)), open: number[] = [];
  let close: number | undefined;
  for (let at = 0; at < plain.length; at++) {
    if (/[（([]/.test(plain[at])) open.push(at);
    else if (/[）)\]]/.test(plain[at]) && open.pop() === undefined) close ??= at;
  }
  return { ...(open.length ? { open: text.slice(open[open.length - 1] + 1) } : {}), ...(close !== undefined ? { close: text.slice(0, close) } : {}) };
}

/** Whether the second paragraph goes on with what the first one stopped in the middle of, by the words of both. */
export function goesOn(first: string, next: string): boolean {
  // "（6分）" is the score of what is before it.
  if (first.trim() && /^\s*[（(]\s*\d{1,2}\s*分\s*[）)]\s*$/.test(next)) return true;
  if (!first.trim() || !next.trim() || /[。．！？!?；;：:]\s*$|(?<!\d)\.\s*$/.test(first) || BEGINS.test(next)) return false;
  const { open } = cutBrackets(first), { close } = cutBrackets(next);
  return open !== undefined && close !== undefined && open.length <= NEAR && close.length <= NEAR
    || UNENDED.test(first) && /^\s*(?:[\d(（["“]|(?:[a-zA-Z](?![a-zA-Z]))|\\(?:frac|sqrt|left))/.test(next);
}

/**
 * A sum or a remark in brackets that goes on in the next line or page is read as two paragraphs. They are one again where
 * the words leave no doubt: the first stops inside a bracket or after a sign, and the second goes on from there. Where
 * only the place of the line tells, as in "…这个" and "图形…", or a list of formulas one to a line, they stay as they are.
 */
export function joinBrokenLines(document: ChalkLeeDocument): void {
  const joined = new Map<string, string>();
  const plain = (block: any) => block?.type === "paragraph" && !block.attrs.listType && !block.attrs.role && block.content?.length;
  const alike = (one: any, other: any) => JSON.stringify({ ...one.attrs, id: "" }) === JSON.stringify({ ...other.attrs, id: "" });
  const inLine = (node: any) => node?.type === "text" || node?.type === "mathInline";
  const join = (one: any, next: any) => {
    // Formulas stay two: each is checked against the original's, and one made of both is none of them.
    const before = [...one.content], after = [...next.content], first = after[0];
    if (first.type === "text") after[0] = { ...first, text: ` ${first.text.trimStart()}` };
    else before.push({ type: "text", text: " " });
    joined.set(next.attrs.id, joined.get(one.attrs.id) ?? one.attrs.id);
    return { ...one, content: [...before, ...after] };
  };
  const visit = (node: any): void => {
    if (!Array.isArray(node.content) || node.type === "paragraph" || node.type === "table") return;
    const blocks: any[] = [];
    for (const block of node.content) {
      const before = blocks[blocks.length - 1];
      if (plain(before) && plain(block) && alike(before, block) && inLine(before.content[before.content.length - 1]) && inLine(block.content[0])
        && goesOn(importText(before), importText(block))) blocks[blocks.length - 1] = join(before, block);
      else { visit(block); blocks.push(block); }
    }
    node.content = blocks;
  };
  visit(document.content);
  // Both places in the original are the paragraph's now.
  if (joined.size && document.provenance?.anchors) document.provenance.anchors = document.provenance.anchors.map(anchor => joined.has(anchor.nodeId) ? { ...anchor, nodeId: joined.get(anchor.nodeId)! } : anchor);
}
