/**
 * 按等号对齐: the steps of a calculation, each a line of its own, with their equals signs under one another. The first
 * line (原式＝…) says so, and the lines under it that open with a sign go along by themselves; lines with a left side of
 * their own, as in solving an equation, each say that they are lined up with the ones before.
 */
import type { ChalkLeeAlignEquals } from "@chalklee/format";
export const chalkLeeAlignEquals = (value: unknown): ChalkLeeAlignEquals | null => value === "start" || value === "with" || value === "last" ? value : null;

/** A block as saved, or as the editor has it. */
export type EqualsNode = { type?: string; text?: string; attrs?: Record<string, unknown> | null; content?: readonly EqualsNode[] };
/** Which of a line's signs is lined up: the `nth` of those that are not inside something, and where it is written. */
export type EqualsPlace = { nth: number; child: number; offset: number };
export type EqualsMember = { index: number; role: "head" | "with" | "step"; place: EqualsPlace };
export type EqualsGroup = EqualsMember[];

const EQUALS = new Set(["=", "＝", "≈"]);
/** Every sign a step can open with, as drawn. */
export const EQUALS_SIGNS: ReadonlySet<string> = new Set([...EQUALS, "≠", "<", ">", "＜", "＞", "≤", "≥", "≦", "≧", "⩽", "⩾"]);
const COMMANDS: Readonly<Record<string, string>> = {
  approx: "≈", ne: "≠", neq: "≠", lt: "<", gt: ">", le: "≤", leq: "≤", leqslant: "⩽", ge: "≥", geq: "≥", geqslant: "⩾"
};
const OPENING = "(（[［【", CLOSING = ")）]］】", STOPS = "，；。：;";
/** What may stand before the sign a formula opens with: room, a style, the start of its rows. */
const BEFORE_SIGN = /^(?:\s|~|&|\{\}|\\[,;:! ]|\\q?quad(?![A-Za-z])|\\(?:display|text)style(?![A-Za-z])|\\begin\{(?:array|aligned|align\*?|split|gathered|matrix)\}(?:\{[^{}]*\})?)*/;

type Token = { kind: "sign" | "stop" | "open" | "close" | "original"; sign?: string; child: number; offset: number; nth?: number };

/** The signs, brackets and commas of a formula that are not inside a fraction, a root, a script or a pair of \left \right. */
function formulaTokens(latex: string, child: number): Token[] {
  const tokens: Token[] = [];
  let depth = 0;
  for (let at = 0; at < latex.length; at++) {
    const char = latex[at];
    if (char === "\\") {
      const name = /^[A-Za-z]+/.exec(latex.slice(at + 1))?.[0];
      if (!name) { at++; continue; }
      if (!depth && /^(?:text|mathrm|mbox)$/.test(name) && /^\{\s*原式\s*\}/.test(latex.slice(at + 1 + name.length))) {
        tokens.push({ kind: "original", child, offset: at });
      }
      if (name === "left" || name === "begin") depth++;
      else if (name === "right" || name === "end") depth = Math.max(0, depth - 1);
      else if (!depth && COMMANDS[name]) tokens.push({ kind: "sign", sign: COMMANDS[name], child, offset: at });
      at += name.length;
      // The bracket \left or \right draws is no bracket of its own.
      if ((name === "left" || name === "right") && /^\s*[^\\\s]/.test(latex.slice(at + 1))) at += /^\s*/.exec(latex.slice(at + 1))![0].length + 1;
    } else if (char === "{") depth++;
    else if (char === "}") depth = Math.max(0, depth - 1);
    else if (depth) continue;
    else if (EQUALS_SIGNS.has(char)) tokens.push({ kind: "sign", sign: char, child, offset: at });
    else if (OPENING.includes(char)) tokens.push({ kind: "open", child, offset: at });
    else if (CLOSING.includes(char)) tokens.push({ kind: "close", child, offset: at });
    else if (char === "," || STOPS.includes(char)) tokens.push({ kind: "stop", child, offset: at });
    else if (latex.startsWith("原式", at)) tokens.push({ kind: "original", child, offset: at });
  }
  return tokens;
}

function wordTokens(text: string, child: number): Token[] {
  const tokens: Token[] = [];
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (EQUALS_SIGNS.has(char)) tokens.push({ kind: "sign", sign: char, child, offset: at });
    else if (OPENING.includes(char)) tokens.push({ kind: "open", child, offset: at });
    else if (CLOSING.includes(char)) tokens.push({ kind: "close", child, offset: at });
    // 1,000 is one number.
    else if (STOPS.includes(char) || char === "," && !/\d,\d/.test(text.slice(Math.max(0, at - 1), at + 2))) tokens.push({ kind: "stop", child, offset: at });
    else if (text.startsWith("原式", at)) tokens.push({ kind: "original", child, offset: at });
  }
  return tokens;
}

const isLine = (node: EqualsNode) => node.type === "paragraph" || node.type === "blockMath";
const formulaOf = (node: EqualsNode) => String(node.attrs?.latex ?? "");
/** A formula on a line of its own is its one part. */
const partsOf = (node: EqualsNode): readonly EqualsNode[] => node.type === "blockMath" ? [node] : node.content ?? [];
const isFormula = (node: EqualsNode) => node.type === "mathInline" || node.type === "blockMath";
/** Set to the middle or the right, a line has no left edge to be moved from. */
const takesPart = (node: EqualsNode) => node.type === "blockMath" || node.type === "paragraph"
  && !node.attrs?.listType && node.attrs?.textAlign !== "right"
  && (node.attrs?.textAlign !== "center" || node.content?.length === 1 && node.content[0].type === "mathInline");

/** Nothing on it yet. */
const isBlank = (node: EqualsNode) => node.type === "paragraph" && partsOf(node).every(part => part.type === "text" && !part.text?.trim());

/** A number at the start of a new part, including one written on a line of its own.
 * A decimal or a power such as (2)^2 belongs to the calculation. */
const PART_NUMBER = /^\s*(?:解\s*[:：]\s*)?(?:[（(]\s*[\d０-９]{1,2}\s*[)）]|[①-⑳⑴-⒇㉑-㉟㊱-㊿]|[\d０-９]{1,2}(?:、|[.．](?![\d０-９])))/;
function startsNumberedPart(node: EqualsNode): boolean {
  let prefix = "";
  for (const part of partsOf(node)) {
    if (part.type === "text") prefix += part.text ?? "";
    else if (isFormula(part)) {
      prefix += formulaOf(part).replace(BEFORE_SIGN, "").replace(/^\\(?:text|mathrm|mbox)\{([^{}]*)\}/, "$1");
    } else break;
    if (prefix.length >= 32) break;
  }
  const number = PART_NUMBER.exec(prefix);
  return !!number && !/^\s*[=＝^²³×÷*/+＋]/.test(prefix.slice(number[0].length));
}

/** Whether a line opens with a sign, as a step does that goes on from the line above. */
export function chalkLeeOpensWithEquals(node: EqualsNode): boolean {
  if (!isLine(node)) return false;
  for (const part of partsOf(node)) {
    if (part.type === "text") {
      const text = part.text?.trimStart();
      if (text) return EQUALS_SIGNS.has(text[0]);
    } else if (isFormula(part)) {
      const latex = formulaOf(part), rest = latex.slice(BEFORE_SIGN.exec(latex)![0].length);
      if (!rest) continue;
      return EQUALS_SIGNS.has(rest[0]) || Boolean(COMMANDS[/^\\([A-Za-z]+)/.exec(rest)?.[1] ?? ""]);
    } else return false;
  }
  return false;
}

/**
 * The sign a line with a left side of its own is lined up by: the first after 原式; or else the first of the last part
 * between commas that has one, which is what the next line goes on from (当 x＝2 时，y＝…). Signs in brackets are not meant.
 */
export function chalkLeeEqualsPlace(node: EqualsNode): (EqualsPlace & { original: boolean }) | null {
  if (!isLine(node)) return null;
  const tokens = partsOf(node).flatMap((part, child) => part.type === "text" ? wordTokens(part.text ?? "", child) : isFormula(part) ? formulaTokens(formulaOf(part), child) : []);
  let nth = 0;
  for (const token of tokens) if (token.kind === "sign") token.nth = nth++;
  const pick = (brackets: boolean) => {
    let depth = 0, original = false, found: Token | undefined, clause: Token[] = [];
    const settle = () => {
      const next = clause.find(({ sign }) => EQUALS.has(sign!)) ?? (found && EQUALS.has(found.sign!) ? undefined : clause[0]);
      if (next) found = next;
      clause = [];
    };
    for (const token of tokens) {
      if (token.kind === "open") depth++;
      else if (token.kind === "close") depth = Math.max(0, depth - 1);
      else if (brackets && depth) continue;
      else if (token.kind === "original") { original = true; found = undefined; clause = []; }
      else if (token.kind === "sign") { clause.push(token); if (original) break; }
      else if (!original) settle();
    }
    settle();
    return found && { nth: found.nth!, child: found.child, offset: found.offset, original: original && EQUALS.has(found.sign!) };
  };
  // A bracket that is never closed, as in [0，1), hides no sign for good.
  return pick(true) ?? pick(false) ?? null;
}

const STEP: EqualsPlace = { nth: 0, child: 0, offset: 0 };

/** The groups of lines among the blocks of one region that are lined up, each by its first line. */
export function chalkLeeEqualsGroups(nodes: readonly EqualsNode[]): EqualsGroup[] {
  const groups: EqualsGroup[] = [];
  if (!nodes.some(node => isLine(node) && chalkLeeAlignEquals(node.attrs?.alignEquals))) return groups;
  let group: EqualsGroup | null = null, open = false, waiting = false;
  nodes.forEach((node, index) => {
    if (!isLine(node)) { group = null; open = waiting = false; return; }
    const says = takesPart(node) ? chalkLeeAlignEquals(node.attrs?.alignEquals) : null;
    if (isBlank(node) && says !== "start") return;
    const step = takesPart(node) && chalkLeeOpensWithEquals(node);
    const join = says === "with" || says === "last";
    // A saved "with" may run across a part number. Keep each part independently editable.
    if (group && says !== "start" && !step && startsNumberedPart(node)) { group = null; open = false; }
    if (says === "start" || says === "with" && !group && !waiting) { group = null; open = false; waiting = true; }
    if (waiting) {
      const place = step ? STEP : takesPart(node) ? chalkLeeEqualsPlace(node) : null;
      // 解： on a line of its own leaves it to the next.
      if (!place) { waiting = says === "start"; return; }
      group = [{ index, role: "head", place }];
      groups.push(group);
      open = true;
      waiting = false;
    } else if (group && step && (open || join)) { group.push({ index, role: "step", place: STEP }); open = true; }
    else if (group && join) {
      const place = chalkLeeEqualsPlace(node);
      if (place) group.push({ index, role: "with", place });
      open = Boolean(place);
    } else open = false;
    if (says === "last") { group = null; open = false; }
  });
  return groups.filter(({ length }) => length > 1);
}

/** The lines 整理 offers to line up: 原式＝… with steps under it. The first line and the last of its steps. */
export function chalkLeeUnalignedEquals(nodes: readonly EqualsNode[]): Array<{ head: number; last: number }> {
  const found: Array<{ head: number; last: number }> = [];
  let taken: Set<number> | undefined;
  for (let head = 0; head < nodes.length; head++) {
    const node = nodes[head];
    if (!takesPart(node) || !partsOf(node).some(part => (part.text ?? formulaOf(part)).includes("原式"))
      || chalkLeeOpensWithEquals(node) || !chalkLeeEqualsPlace(node)?.original) continue;
    let last = head;
    for (let at = head + 1; at < nodes.length; at++) {
      if (isBlank(nodes[at])) continue;
      if (!takesPart(nodes[at]) || !chalkLeeOpensWithEquals(nodes[at])) break;
      last = at;
    }
    if (last === head) continue;
    taken ??= new Set(chalkLeeEqualsGroups(nodes).flatMap(group => group.map(({ index }) => index)));
    if (!taken.has(head) && !taken.has(last)) found.push({ head, last });
    head = last;
  }
  return found;
}

/** What each of the lines from `from` to `to` says once they are lined up; null where nothing among them can be. */
export function chalkLeeEqualsAligned(nodes: readonly EqualsNode[], from: number, to: number): Map<number, ChalkLeeAlignEquals | null> | null {
  // Steps alone go on from the line above them.
  while (from > 0 && isLine(nodes[from]) && (isBlank(nodes[from]) || chalkLeeOpensWithEquals(nodes[from])) && isLine(nodes[from - 1])) from--;
  const said = new Map<number, ChalkLeeAlignEquals | null>();
  let before: "none" | "side" | "step" = "none", lines = 0, best = 0, last = from;
  for (let index = from; index <= to; index++) {
    const node = nodes[index];
    if (!takesPart(node)) { before = "none"; continue; }
    if (isBlank(node)) continue;
    if (before === "side" && startsNumberedPart(node)) before = "none";
    if (chalkLeeOpensWithEquals(node)) {
      last = index;
      said.set(index, before === "none" ? "start" : null);
      lines = before === "none" ? 1 : lines + 1;
      before = "step";
    } else if (chalkLeeEqualsPlace(node)) {
      // After the steps of one calculation another begins.
      last = index;
      said.set(index, before === "side" ? "with" : "start");
      lines = before === "side" ? lines + 1 : 1;
      before = "side";
    } else { said.set(index, null); if (before === "step") before = "none"; }
    best = Math.max(best, lines);
  }
  if (best < 2) return null;
  // The teacher can select just the first few steps. Keep the boundary on the last selected line.
  let next = to + 1;
  while (next < nodes.length && isBlank(nodes[next])) next++;
  if (lines > 1 && before !== "none" && next < nodes.length && takesPart(nodes[next]) && chalkLeeOpensWithEquals(nodes[next])) {
    said.set(last, "last");
  }
  return said;
}

/** A line's words up to the sign it is lined up by, and from it on; for writing them apart. */
export function chalkLeeEqualsSplit<T extends EqualsNode>(content: readonly T[], place: EqualsPlace): [T[], T[]] {
  const part = content[place.child], before = content.slice(0, place.child), after = content.slice(place.child + 1);
  if (!part) return [before, after];
  const cut = (text: string, make: (text: string) => T): [T[], T[]] => {
    const left = text.slice(0, place.offset), right = text.slice(place.offset);
    return [left.trim() ? [make(left)] : [], [make(right)]];
  };
  const [left, right] = part.type === "text" ? cut(part.text ?? "", text => ({ ...part, text }))
    : cut(formulaOf(part), latex => ({ ...part, attrs: { ...part.attrs, latex } }));
  return [[...before, ...left], [...right, ...after]];
}
