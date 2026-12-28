import { createHash } from "node:crypto";
import type { ChalkLeeArchiveAssetInput, ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import { importSectionLabel, isImportAnswerHeading, normalizeImportNumber } from "../../shared/conversion/answerSource";
import type { ImportAnswerReport, ImportNotice } from "../../shared/conversion/types";

type Node = any;
// Every check of a draft compares the same pictures again: each is hashed once, and its bytes never change in place.
const pictureHashes = new WeakMap<object, string>();
const pictureHash = (data: ChalkLeeArchiveAssetInput["data"]) => {
  let hash = pictureHashes.get(data as object);
  if (!hash) pictureHashes.set(data as object, hash = createHash("sha256").update(data as Uint8Array).digest("hex"));
  return hash;
};
export interface ImportQuestionSource { nodeId: string; refs: string[]; answerFor?: string }
const solution = (node: Node) => ["questionAnswer", "questionAnalysis"].includes(node.type);
const question = (node: Node) => ["question", "questionGroup"].includes(node.type);
const walk = (node: Node, visit: (node: Node) => void) => { visit(node); node.content?.forEach((child: Node) => walk(child, visit)); };
const number = (node: Node) => normalizeImportNumber(node.attrs?.number?.label ?? "");
// A list printed with “，” in one copy may be recognised with “、” in the other.
const punctuation: Record<string, string> = { "。": ".", "．": ".", "，": ",", "、": ",", "；": ";", "：": ":", "？": "?", "！": "!", "（": "(", "）": ")" };
// A blank to fill in may be recognised as a blank, as an empty underline in a
// formula, or as a run of underscores; all of them are the same blank.
const BLANK = "□";
// Do not use NFKC here: it would equate a printed superscript such as x² with x2.
const textKey = (text: string) => text.replace(/[。．，、；：？！（）]/g, value => punctuation[value]).replace(/[_＿]{2,}|＿/g, BLANK).replace(/\s/g, "");
// What a solved copy may add to the paper's masthead: "（解析版）", "（含答案）", "参考答案".
const SOLVED_COPY = /^\(?[^()]{0,6}(?:答案|解析|详解|教师)[^()]{0,4}\)?$/;
// A solved copy may misprint a section's ordinal; its title is otherwise the same.
const headerKey = (text: string) => textKey(text).replace(/^[一二三四五六七八九十]+[,.]/, "");
const hasSolution = (node: Node): boolean => solution(node) && !!node.content?.length || (node.content ?? []).some(hasSolution);
const hasBody = (node: Node): boolean => !solution(node) && (node.type === "text" && !!node.text?.trim()
  || ["mathInline", "blockMath", "image", "imageInline", "blank"].includes(node.type) || (node.content ?? []).some(hasBody));
// The paper and its solved copy are typeset and recognised separately, so one
// formula can be spelt differently. Only spellings that cannot change the
// mathematics are unified; every digit, letter and operator still counts.
// The same symbol may be recognised as a formula command in one copy and as a
// printed character in the other.
const symbols: Record<string, string> = { geqslant: "≥", geq: "≥", ge: "≥", leqslant: "≤", leq: "≤", le: "≤", neq: "≠", ne: "≠", gt: ">", lt: "<", mid: "|", vert: "|", lvert: "|", rvert: "|",
  angle: "∠", triangle: "△", parallel: "∥", perp: "⊥", cdot: "·", times: "×", div: "÷", pm: "±", because: "∵", therefore: "∴", odot: "⊙", circ: "°",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", theta: "θ", vartheta: "θ", lambda: "λ", mu: "μ", pi: "π",
  rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", omega: "ω", Delta: "Δ", Sigma: "Σ", Omega: "Ω" };
// A system of equations is printed with one brace either way: `\begin{cases}` or `\left\{\begin{aligned}…\right.`
// (or an array). The alignment marks `&` only place the rows.
const SYSTEM = /\\\{\s*\\begin\{(aligned|array)\}(?:\{[^{}]*\})?([\s\S]*?)\\end\{\1\}\s*\.|\\begin\{cases\}([\s\S]*?)\\end\{cases\}/g;
// A row break `\\` is its own token: in `\\ (x-2)` the space follows the break
// and is not the spacing command `\ `.
const ROW_BREAK = "\uE000";
const latexKey = (latex: string) => latex
  .replace(/\\\\/g, ROW_BREAK)
  .replace(/\\underline\s*\{(?:\s|~|\\text\s*\{\s*\}|\\q?quad(?![a-zA-Z])|\\[,;:! ]|\\hspace\*?\s*\{[^{}]*\}|\\h?phantom\s*\{[^{}]*\})*\}|(?:\\_\s*){2,}/g, BLANK)
  .replace(/\\([a-zA-Z]+)(?![a-zA-Z])/g, (command, name: string) => symbols[name] ?? command)
  .replace(/\^\s*\{?\s*°\s*\}?/g, "°")
  .replace(/\\(?:left|right)(?![a-zA-Z])/g, "")
  .replace(SYSTEM, (_, _environment, aligned: string | undefined, cases: string | undefined) => `\\begin{cases}${(aligned ?? cases ?? "").replace(/&/g, "")}\\end{cases}`)
  .replace(/\\(?:text|mathrm|textrm|textnormal)\s*\{([^{}]*)\}/g, "$1")
  .replace(/\\(?:quad|qquad)(?![a-zA-Z])|\\[,;:! ]|~/g, "")
  .replace(/\\[dt]frac(?![a-zA-Z])/g, "\\frac")
  .replace(/\\%/g, "%")
  .replace(/\s/g, "")
  .replace(/([\^_])\{(\\[a-zA-Z]+|[^{}\\])\}/g, "$1$2")
  .replace(/\uE000/g, "\\\\");
/** A formula as printed, whichever of the equivalent spellings a copy was read with. */
export const printedFormula = latexKey;
// A title's score may be a formula in one copy ("（$8\times 3=24$ 分）") and plain text in the other.
const printedLine = (node: Node): string => node.type === "text" ? node.text ?? ""
  : ["mathInline", "blockMath"].includes(node.type) ? latexKey(node.attrs?.latex ?? "") : (node.content ?? []).map(printedLine).join("");
interface QuestionPrint { text: string; tables: string; figures: string[] }
/** What a question says, without how a copy happened to lay it out: a number
 * may be recognised as text in one copy and as a formula in the other, figures
 * may sit in a different paragraph, and table cells may be split differently. */
const questionPrint = (root: Node, includeSolutions = false): QuestionPrint => {
  let text = "";
  const tables: string[] = [], figures: string[] = [];
  const visit = (node: Node, table: boolean) => {
    if (solution(node) && !includeSolutions) return;
    const add = (value: string) => { if (table) tables.push(...value); else text += value; };
    if (node.type === "text") return add(textKey(node.text ?? ""));
    if (["mathInline", "blockMath"].includes(node.type)) return add(latexKey(node.attrs?.latex ?? ""));
    if (["image", "imageInline"].includes(node.type)) { figures.push(node.attrs?.assetId ?? ""); return; }
    if (node.type === "blank") return add(`${BLANK}${node.attrs?.label ?? ""}`);
    const [open, close] = node.type === "option" ? [`«${node.attrs?.label ?? ""}`, "»"] : node !== root && question(node) ? [`〔${number(node)}`, "〕"] : ["", ""];
    text += open;
    node.content?.forEach((child: Node) => visit(child, table || node.type === "table"));
    text += close;
  };
  visit(root, false);
  // A copy whose stem still begins with the question's own printed number, "(16)" or "16.", says the same.
  const own = number(root);
  if (own && /^\d+$/.test(own)) text = text.replace(new RegExp(`^\\(${own}\\)|^${own}[.,](?!\\d)`), "");
  return { text, tables: tables.sort().join(""), figures };
};
const pairs = (value: string) => {
  const chars = [...value], counts = new Map<string, number>();
  for (let at = 0; at + 1 < chars.length; at++) counts.set(chars[at] + chars[at + 1], (counts.get(chars[at] + chars[at + 1]) ?? 0) + 1);
  return counts;
};
/** Shared character pairs. On its own it only asks about a likely repeat; it
 * joins a slightly different copy only after the agent has linked the two. */
const resemblance = (left: string, right: string) => {
  const a = pairs(left), b = pairs(right);
  let shared = 0, total = 0;
  for (const [pair, count] of a) shared += Math.min(count, b.get(pair) ?? 0);
  for (const count of [...a.values(), ...b.values()]) total += count;
  return total ? 2 * shared / total : 0;
};
/** How much of what one says is said in the other: the share of its character pairs found there. */
const coverage = (part: string, whole: string) => {
  const a = pairs(part), b = pairs(whole);
  let shared = 0, total = 0;
  for (const [pair, count] of a) { shared += Math.min(count, b.get(pair) ?? 0); total += count; }
  return total ? shared / total : 1;
};
const differenceAt = (left: string, right: string): [string, string] => {
  const a = [...left], b = [...right];
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  const excerpt = (chars: string[]) => chars.slice(Math.max(0, at - 8), at + 12).join("") || "（无）";
  return [excerpt(a), excerpt(b)];
};
/** Where the paper and its solved copy were read differently, in words the teacher can find on the page: the marks of
 * the comparison taken out, and the place left unquoted where only a formula's or a table's spelling differs. */
const readDifferently = (number: string, left: string, right: string) => {
  const plain = (value: string) => value.replace(/[〔〕»]/g, "").replace(/«/g, " ");
  const [mine, theirs] = differenceAt(plain(left), plain(right));
  const quoted = [mine, theirs].every(part => /[\u4e00-\u9fff]/.test(part));
  return `第${number}题与后面带解析的重复题目印得不完全一致${quoted ? `（本题“${mine}”，带解析处“${theirs}”）` : ""}，已把答案和解析并入本题，请核对。`;
};
const firstDifference = (left: string, right: string) => { const [a, b] = differenceAt(left, right); return `原题“${a}”，解析版“${b}”`; };
/** The child list a copy's child solutions can go to: one with as many children. */
const childList = (target: Node, list: Node): Node[] | undefined => {
  const existing = target.content?.find((old: Node) => old.type === "subQuestionList");
  return existing?.content?.length === list.content.length ? existing.content : undefined;
};
/** A copy split into a different number of parts can only bring the solutions printed for the whole question. */
const placeable = (target: Node, source: Node): boolean => (source.content ?? []).every((region: Node) => {
  if (region.type !== "subQuestionList" || !hasSolution(region)) return true;
  const children = childList(target, region);
  return !!children && region.content.every((child: Node, index: number) => placeable(children[index], child));
});

/** Pages converted after the others. Only their questions can be repeats, and only their titles reprinted: what was
 * there before was reconciled when converted, and answers waiting for their questions are not titles. */
export interface RepeatScope {
  added: ReadonlySet<string>;
  /** The pages before ended in the paper's solved copy, which these go on with until a masthead of their own. */
  continued: boolean;
}

/** Titles printed again at the end of the paper, with nothing after them, once the whole original is here: what they
 * headed has gone to the paper's questions. */
export function dropTrailingRepeatedTitles(document: ChalkLeeDocument) {
  const blocks = document.content.content as Node[], seen = new Set<string>(), repeated = new Set<Node>();
  for (const node of blocks) {
    const text = ["heading", "paragraph"].includes(node.type) ? headerKey(printedLine(node)) : "";
    if (text && seen.has(text)) repeated.add(node);
    else if (text) seen.add(text);
  }
  let end = blocks.length;
  while (end > 0 && repeated.has(blocks[end - 1])) end--;
  if (end === blocks.length) return;
  const gone = new Set(blocks.slice(end).map(node => node.attrs.id));
  document.content.content = blocks.slice(0, end);
  if (document.provenance?.anchors) document.provenance.anchors = document.provenance.anchors.filter(anchor => !gone.has(anchor.nodeId));
}

/** Fold a repeated solved question into its original, while retaining both source
 * references. Without the agent's answerFor link, text, mathematics, options and
 * child questions must agree exactly, or the copy must be printed under the paper's
 * own masthead again, where only one question of its number is nearly the same, and
 * the two have figures, cropped from other pages and perhaps cut apart, or neither. With
 * the link, a copy that differs only slightly (a misprint or misrecognition in one of
 * them) is joined as well. Either way the original keeps its wording and the teacher
 * is told what differs. Under the masthead printed again, a question of the paper read
 * broken apart is put together from its copy read whole, and a printing that is mostly
 * the paper again leaves out its copies that bring no answer.
 * `more`: pages of the original are still to be converted. */
export function reconcileRepeatedQuestions(document: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[], sources: ImportQuestionSource[] = [], scope?: RepeatScope, more = false) {
  // Most figures never need a pixel comparison. Hash only after the question
  // number, wording and tables have matched another occurrence.
  const pictures = new Map(assets.map(asset => [asset.id, asset.data]));
  const figureKey = (id: string) => {
    const data = pictures.get(id);
    return data ? pictureHash(data) : id;
  };
  // Solutions are excluded, so merging answers into a question keeps its print valid.
  const prints = new WeakMap<Node, QuestionPrint>();
  const print = (node: Node) => { if (!prints.has(node)) prints.set(node, questionPrint(node)); return prints.get(node)!; };
  const matches = (left: Node, right: Node, figures: "pixels" | "count" | "ignore") => {
    const a = print(left), b = print(right);
    if (number(left) !== number(right) || a.text !== b.text || a.tables !== b.tables) return false;
    const key = (value: QuestionPrint) => figures === "pixels" ? value.figures.map(figureKey).sort().join() : String(value.figures.length);
    return figures === "ignore" || key(a) === key(b);
  };
  const before = new Set<string>(), beforeFormulas = new Map<string, number>();
  const inspect = (root: Node, ids: Set<string>, formulas: Map<string, number>) => walk(root, node => {
    if (node.attrs?.id) ids.add(node.attrs.id);
    if (["mathInline", "blockMath"].includes(node.type)) formulas.set(node.attrs.latex, (formulas.get(node.attrs.latex) ?? 0) + 1);
  });
  inspect(document.content, before, beforeFormulas);
  const claims = new Map(sources.filter(source => source.answerFor).map(source => [source.nodeId, source.answerFor!]));
  const refOwners = new Map<string, string[]>();
  for (const source of sources) for (const ref of source.refs) refOwners.set(ref, [...(refOwners.get(ref) ?? []), source.nodeId]);
  // A question's first paragraph, its stem's (or its material's): where it starts, and what answerFor points to.
  const firstRef = new Map(sources.flatMap(source => source.refs.length ? [[source.nodeId, source.refs[0]] as const] : []));
  const issues: string[] = [], links: ImportAnswerReport["links"] = [], notices: ImportNotice[] = [];
  // The copies that may be the same as a question before them, kept both: what whoever organized the paper is asked about.
  const kept: { id: string; number: string }[] = [];
  const unanswered: Node[] = [];
  const removed = new Map<string, string>();
  const originals: { node: Node; paper: string; label: string }[] = [];
  let paper = "", masthead = false, printedAgain = false, continuing = !!scope?.continued;
  const remember = (node: Node) => originals.push({ node, paper, label: number(node) });
  // Each masthead's first line, and all its lines read together, to the paper it heads.
  const mastheads = new Map<string, string>();
  // The masthead being read: its first line and all its lines so far. Title lines that read as the start of an earlier
  // masthead wait until the next ones show whether they print it again; those that did go with the copy's questions.
  let first = "", title = "", pending: { lines: string; ids: string[] } | undefined;
  const reprintedTitles = new Set<string>();
  // Each printing of a paper under its masthead printed again: how many of its questions are like one of the paper's,
  // and the copies like one that bring no answer, kept until it is known whether the printing is the paper's again.
  let printing = 0;
  const printings = new Map<number, { questions: number; alike: number; copies: [Node, Node][] }>();
  const printedBefore = (lines: string) => mastheads.get(lines)
    ?? [...mastheads].find(([printed]) => printed.length >= 8 && lines.startsWith(printed) && SOLVED_COPY.test(lines.slice(printed.length)))?.[1];
  const startsBefore = (lines: string) => lines.length >= 8 && [...mastheads.keys()].some(printed => printed.length > lines.length && printed.startsWith(lines));
  // Whatever stays unresolved at delivery is shown to the teacher, not kept silently twice. Whoever organized the paper
  // is told where both copies start, so it can link the two without looking for them.
  const unresolved = (node: Node, issue: string, original?: Node) => {
    const from = original && firstRef.get(original.attrs.id), copy = firstRef.get(node.attrs.id);
    issues.push(issue + (from || copy ? `（${[from && `原题题干从 ${from} 起`, copy && `解析版这道题从 ${copy} 起`].filter(Boolean).join("，")}）` : ""));
    notices.push({ message: `第${number(node)}题与前面的同号题目可能是同一道题，未能合并，两处均已保留。`, questionIds: [node.attrs.id] });
    kept.push({ id: node.attrs.id, number: number(node) });
    remember(node);
  };
  // Figures printed side by side may be one picture in one copy and cut apart in the other: two copies agree in
  // figures when both have some, or neither.
  const pictured = (left: Node, right: Node) => !print(left).figures.length === !print(right).figures.length;
  // The digits and letters a question prints, but for its options' labels and formula commands; a power read as a
  // superscript digit is that digit.
  const characters = (node: Node) => [...(print(node).text + print(node).tables).replace(/«[A-Za-z]?|\\[a-zA-Z]+/g, "")
    .replace(/[⁰¹²³⁴-⁹]/g, digit => String("⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(digit))).replace(/[^0-9A-Za-z]/g, "")].sort().join("");
  const conflict = (left: Node, right: Node): boolean => {
    for (const region of right.content ?? []) {
      const existing = left.content?.find((old: Node) => old.type === region.type);
      const said = (node: Node) => { const value = questionPrint(node, true); return value.text + value.tables; };
      if (solution(region) && existing?.content?.length && said(existing) !== said(region)) return true;
      const children = region.type === "subQuestionList" ? childList(left, region) : undefined;
      if (children && region.content.some((child: Node, index: number) => conflict(children[index], child))) return true;
    }
    return false;
  };
  const merge = (target: Node, source: Node) => {
    removed.set(source.attrs.id, target.attrs.id);
    for (const region of source.content) {
      const existing = target.content.find((old: Node) => old.type === region.type);
      if (solution(region)) {
        if (!existing) target.content.push(region);
        else if (!existing.content.length) existing.content = region.content;
      } else if (region.type === "subQuestionList") {
        const children = childList(target, region);
        if (children) region.content.forEach((child: Node, index: number) => merge(children[index], child));
      }
    }
    // Anchors for the suppressed stem still locate its surviving question.
    const surviving = new Set<string>(); walk(target, child => { if (child.attrs?.id) surviving.add(child.attrs.id); });
    walk(source, child => { if (child.attrs?.id && !surviving.has(child.attrs.id) && !removed.has(child.attrs.id)) removed.set(child.attrs.id, target.attrs.id); });
  };
  const blocks = document.content.content as Node[];
  // Where a question read broken apart, or a copy's lines left after it, can go on no further: the next numbered
  // question, a masthead, a part's title or an answer heading.
  const ends = (node: Node) => question(node) ? !!number(node) : ["heading", "paragraph"].includes(node.type)
    && (node.type === "heading" && node.attrs.level === 1 || node.attrs.textAlign === "center" || !!importSectionLabel(importText(node)) || isImportAnswerHeading(importText(node)));
  const says = (node: Node) => { const value = questionPrint(node); return value.text + value.tables; };
  // A part read as a paragraph prints its number, which the copy has as its part's.
  const partSays = (node: Node) => says(node).replace(/^(?:\(\d+\)|[①-⑳])/, "");
  // The paper's question read broken apart, its titles, paragraphs and table each on its own up to the next question,
  // where its solved copy is read whole: together they say what the copy says, and each of them is said in it. The
  // paper's question then takes the copy's parts, and the lines it was broken into go.
  const brokenApart = (copy: Node) => {
    const label = number(copy), own = originals.filter(entry => entry.paper === paper && entry.label === label);
    if (own.length !== 1 || hasSolution(own[0].node)) return;
    const original = own[0].node, solved = says(copy);
    let text = print(original).text, tables = print(original).tables, figures = print(original).figures.length;
    let best: { parts: Node[]; score: number; figures: number } | undefined;
    const parts: Node[] = [];
    for (let at = blocks.indexOf(original) + 1; at < blocks.length && blocks[at] !== copy && !ends(blocks[at]); at++) {
      const block = blocks[at], value = questionPrint(block);
      if (removed.has(block.attrs.id) || coverage(partSays(block), solved) < 0.8) break;
      parts.push(block); text += value.text; tables = [...tables + value.tables].sort().join(""); figures += value.figures.length;
      const score = resemblance(text + tables, solved);
      if (!best || score > best.score) best = { parts: [...parts], score, figures };
    }
    if (!best || best.score < 0.8 || !best.figures !== !print(copy).figures.length) return;
    return { original, parts: best.parts };
  };
  const rebuild = (original: Node, parts: Node[], copy: Node) => {
    const keep = original.attrs.id;
    for (const node of [copy, ...parts, ...original.content]) walk(node, child => { if (child.attrs?.id && !removed.has(child.attrs.id)) removed.set(child.attrs.id, keep); });
    // The copy's own parts stay, now the paper's question's.
    walk({ content: copy.content }, child => { if (child.attrs?.id) removed.delete(child.attrs.id); });
    original.type = copy.type; original.content = copy.content; prints.delete(original);
    const gone = new Set(parts);
    originals.splice(0, originals.length, ...originals.filter(entry => !gone.has(entry.node)));
  };
  // The question a solved copy has just joined. The copy's lines left after it that say what that question says, such
  // as its parts read as paragraphs, are the copy's too.
  let joined: Node | undefined;
  for (const node of blocks) {
    if (question(node)) joined = undefined;
    else if (joined && ["heading", "paragraph"].includes(node.type) && (!scope || scope.added.has(node.attrs.id)) && !ends(node)) {
      const value = partSays(node);
      if (value && coverage(value, says(joined)) >= 0.9) { removed.set(node.attrs.id, joined.attrs.id); continue; }
      if (value) joined = undefined;
    } else joined = undefined;
    if (["heading", "paragraph"].includes(node.type)) {
      const text = importText(node);
      // A paper starts at its first title line. A centred subtitle under it, or
      // a solved copy printing only the main title, still belongs to that paper.
      // A reading passage's letter ("A", "B篇"), centred over its passage, and the
      // small titles under a part are inside a paper, not the start of another.
      // The paper's own masthead printed again over its solved copy may be read as an ordinary title, or broken over
      // two lines: read together, its lines are that masthead once more, or it with a word such as "（解析版）" after it.
      const inside = node.type === "heading" && node.attrs.level >= 3 || /^\s*(?:(?:passage|text)\s*)?[A-H]\s*篇?\s*$/i.test(text);
      const key = textKey(text);
      if (key && !inside && !importSectionLabel(text) && !isImportAnswerHeading(text)) {
        const lines = (masthead ? title : pending?.lines ?? "") + key;
        const earlier = (masthead || pending ? undefined : mastheads.get(key)) ?? printedBefore(lines);
        if (node.type === "heading" && node.attrs.level === 1 || node.attrs.textAlign === "center" || earlier) {
          if (!masthead) {
            first = pending ? first : key; paper = first; printedAgain = false; printing++;
            if (scope?.added.has(node.attrs.id)) continuing = false;
          }
          if (earlier) { paper = earlier; printedAgain = true; [...pending?.ids ?? [], node.attrs.id].forEach(id => reprintedTitles.add(id)); }
          title = lines; masthead = true; pending = undefined;
        } else if (!masthead && startsBefore(lines)) {
          if (!pending) first = key;
          pending = { lines, ids: [...pending?.ids ?? [], node.attrs.id] };
        } else pending = undefined;
      }
    }
    if (!question(node)) continue;
    if (masthead) { mastheads.set(first, paper); mastheads.set(title, paper); }
    masthead = false; pending = undefined;
    if (!hasBody(node)) continue;
    if (scope && !scope.added.has(node.attrs.id)) { remember(node); continue; }
    const claim = claims.get(node.attrs.id);
    const owners = claim ? refOwners.get(claim) ?? [] : [];
    const likeness = (entry: { node: Node }) => matches(entry.node, node, "count") ? 1 : resemblance(print(entry.node).text + print(entry.node).tables, print(node).text + print(node).tables);
    // Restrict expensive checks of wording, solutions and figures to earlier questions with this number.
    const label = number(node), sameNumber = label ? originals.filter(entry => entry.label === label) : [];
    const twins = printedAgain || continuing ? sameNumber.filter(entry => entry.paper === paper && likeness(entry) >= 0.8) : [];
    if (printedAgain || continuing) {
      const count = printings.get(printing) ?? { questions: 0, alike: 0, copies: [] };
      count.questions++; if (twins.length === 1) count.alike++;
      // One that brings nothing is left out only when it has every digit and letter of the paper's question, however
      // they were read in order: a version of the question with other numbers is another question.
      if (!hasSolution(node) && !claim && twins.length === 1 && characters(twins[0].node) === characters(node) && pictured(twins[0].node, node)) count.copies.push([twins[0].node, node]);
      printings.set(printing, count);
    }
    if (!hasSolution(node)) {
      // Asked about at the end, if it is still a question of its own: it may yet be found to be part of one.
      if (claim) unanswered.push(node);
      remember(node); continue;
    }
    const candidates = claim ? originals.filter(entry => owners.length === 1 && entry.node.attrs.id === owners[0])
      : sameNumber.filter(entry => entry.paper === paper && matches(entry.node, node, "count"));
    if (!claim && !candidates.length) {
      const alike = sameNumber.filter(entry => !hasSolution(entry.node)
        && resemblance(print(entry.node).text + print(entry.node).tables, print(node).text + print(node).tables) >= 0.8);
      // Under the paper's own masthead printed again, the solved copy is that paper once more: its question of the
      // same number, read nearly the same, is the paper's, when only one could be and the two agree in figures, parts
      // and answers. The paper keeps its wording and the teacher is told where the two were read differently.
      const same = printedAgain || continuing ? alike.filter(entry => entry.paper === paper) : [], target = same.length === 1 ? same[0].node : undefined;
      if (target && pictured(target, node) && placeable(target, node) && !conflict(target, node)) {
        notices.push({ message: readDifferently(number(target), print(target).text + print(target).tables, print(node).text + print(node).tables), questionIds: [target.attrs.id] });
        merge(target, node); joined = target;
        links.push({ sourceNodeId: node.attrs.id, questionNodeId: target.attrs.id, number: number(target), regions: node.content.filter(solution).map((region: Node) => region.type) });
        continue;
      }
      const broken = !alike.length && (printedAgain || continuing) ? brokenApart(node) : undefined;
      if (broken) {
        rebuild(broken.original, broken.parts, node); joined = broken.original;
        notices.push({ message: `第${number(node)}题在前面被拆成了几段，已按后面带解析的同一道题整理成一道题，请核对。`, questionIds: [broken.original.attrs.id] });
        links.push({ sourceNodeId: node.attrs.id, questionNodeId: broken.original.attrs.id, number: number(node), regions: node.content.filter(solution).map((region: Node) => region.type) });
        continue;
      }
      if (alike.length) unresolved(node, `第${number(node)}题前面已有内容相近的同号题目，像是解析版重复印出的题。是同一道题时，在解析版 question/questionGroup 上用 answerFor 指向原题题干 ref；确属不同题目时可直接完成。`, alike[0].node);
      else remember(node);
      continue;
    }
    const target = candidates.length === 1 ? candidates[0].node : undefined;
    const printed = (node: Node) => print(node).text + print(node).tables;
    const differs = !!target && !matches(target, node, claim ? "ignore" : "count");
    // Linked by whoever organized the paper, a copy read a little differently is joined; under the paper's own masthead
    // printed again, as nearly the same as it would be joined without the link.
    const close = differs && !!claim && number(target) === number(node) && placeable(target, node)
      && resemblance(printed(target), printed(node)) >= (printedAgain || continuing ? 0.8 : 0.9);
    if (!target || differs && !close) {
      const detail = target ? `第一处不同：${firstDifference(printed(target), printed(node))}。` : "";
      unresolved(node, `第${number(node)}题的解析版未关联到唯一且题干、公式、选项和小问一致的原题。${detail}请核对 answerFor 来源；识别有误时对照原图修订，不按题号强行合并。`, target);
      continue;
    }
    if (!claim && !printedAgain && !continuing && !matches(target, node, "pixels")) {
      unresolved(node, `第${number(node)}题在题卷与解析版重复，但图片不同；请查看两处原图，确认是同一道题后，在解析版 question/questionGroup 上用 answerFor 指向原题题干 ref。`, target);
      continue;
    }
    if (conflict(target, node)) {
      unresolved(node, `第${number(node)}题重复版本的答案或解析冲突，请对照原稿整理，不能覆盖已有答案。`, target);
      continue;
    }
    const regions = node.content.filter(solution).map((region: Node) => region.type);
    // Being split into child questions in only one copy is not worth a note.
    const [here, solved] = [printed(target), printed(node)].map(value => value.replace(/[〔〕]/g, ""));
    if (differs && here !== solved) notices.push({ message: readDifferently(number(target), here, solved), questionIds: [target.attrs.id] });
    merge(target, node); joined = target;
    links.push({ sourceNodeId: node.attrs.id, questionNodeId: target.attrs.id, number: number(target), regions });
  }
  // A printing most of whose questions are like the paper's is the paper again, as a solved copy printing its answers
  // apart: its copies that bring no answer are the paper's questions. A paper printing its masthead on each part, as a
  // weekly paper on each issue, has only a few questions like those before.
  for (const { questions, alike, copies } of printings.values()) {
    if (alike < 3 || alike < questions * 0.6) continue;
    for (const [target, copy] of copies) if (!removed.has(target.attrs.id) && !removed.has(copy.attrs.id))
      walk(copy, child => { if (child.attrs?.id && !removed.has(child.attrs.id)) removed.set(child.attrs.id, target.attrs.id); });
  }
  // A repeated masthead/section can disappear only when every question in its
  // following section has moved. Unique instructions and scoring notes survive.
  // With pages still to come, the last section title stays: what they bring is
  // printed under it, and its answers are found in that section.
  const lastSection = more ? blocks.findLastIndex(node => ["heading", "paragraph"].includes(node.type) && !!importSectionLabel(importText(node))) : -1;
  const knownHeaders = new Set<string>();
  for (let at = 0; at < blocks.length; at++) {
    const node = blocks[at];
    if (!["heading", "paragraph"].includes(node.type)) continue;
    const text = headerKey(printedLine(node));
    if (scope && !scope.added.has(node.attrs.id)) { if (text) knownHeaders.add(text); continue; }
    let end = at + 1;
    while (end < blocks.length && !["heading", "paragraph"].includes(blocks[end].type)) end++;
    const following = blocks.slice(at + 1, end).filter(question);
    // Consecutive masthead lines share the next question's section.
    if (!following.length) {
      let next = end;
      while (next < blocks.length && !question(blocks[next])) next++;
      if (next < blocks.length) following.push(blocks[next]);
    }
    const repeated = reprintedTitles.has(node.attrs.id) || !!text && knownHeaders.has(text);
    if (repeated && at !== lastSection && following.length && following.every(item => removed.has(item.attrs.id))) removed.set(node.attrs.id, removed.get(following[0].attrs.id)!);
    else if (text) knownHeaders.add(text);
  }
  for (const node of unanswered) if (!removed.has(node.attrs.id)) issues.push(`${number(node) ? `第${number(node)}题` : "没有题号的题目"}的 answerFor 没有对应答案或解析，请先完成解析版题目。`);
  document.content.content = blocks.filter(node => !removed.has(node.attrs.id));
  if (document.provenance?.anchors) document.provenance.anchors = document.provenance.anchors.map(anchor => ({ ...anchor, nodeId: removed.get(anchor.nodeId) ?? anchor.nodeId }));
  const after = new Set<string>(), afterFormulas = new Map<string, number>(); inspect(document.content, after, afterFormulas);
  return { issues, links, notices, unresolved: kept.filter(copy => after.has(copy.id)), removedIds: [...before].filter(id => !after.has(id)),
    removedFormulas: new Map([...beforeFormulas].map(([latex, count]) => [latex, count - (afterFormulas.get(latex) ?? 0)])) };
}
