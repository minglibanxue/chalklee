import postcss, { type Declaration, type Root, type Rule } from "postcss";
import selectorParser from "postcss-selector-parser";
import valueParser from "postcss-value-parser";
import { CHALKLEE_ORDINARY_QUESTION } from "./styleTable";

const SIDES = ["top", "right", "bottom", "left"] as const;
const LOGICAL: Readonly<Record<string, readonly string[]>> = {
  block: ["top", "bottom"], "block-start": ["top"], "block-end": ["bottom"],
  inline: ["left", "right"], "inline-start": ["left"], "inline-end": ["right"]
};
const FONT = ["font-family", "font-size", "font-style", "font-weight", "line-height"];
/** What a whole question's setting reaches by inheritance alone, so a rule on its paragraphs would hide it. */
const INHERITED = new Set([...FONT, "color", "text-align", "text-indent"]);

/** What a declaration sets, by the names the panel's own fields are told apart by; [] for what no field sets. */
function settles(property: string): string[] {
  const name = property.toLowerCase();
  if (FONT.includes(name) || ["color", "text-align", "text-indent"].includes(name)) return [name];
  if (name === "font") return FONT;
  if (name === "background" || name.startsWith("background-")) return ["background"];
  if (name === "text-decoration" || name.startsWith("text-decoration-")) return ["text-decoration"];
  if (/^border(-(top|bottom)-(left|right))?-radius$/.test(name)) return ["border-radius"];
  if (/^(page-)?break-before$/.test(name)) return ["break-before"];
  if (/^(page-)?break-after$/.test(name)) return ["break-after"];
  const box = /^(margin|padding|border)(?:-(top|right|bottom|left|block-start|block-end|block|inline-start|inline-end|inline))?(?:-(?:width|style|color))?$/.exec(name);
  if (!box) return [];
  return (box[2] ? LOGICAL[box[2]] ?? [box[2]] : SIDES).map(side => `${box[1]}-${side}`);
}

/** `margin` and `padding` a side at a time, so one side can give way and the rest stay; null where they cannot be told apart. */
function sides(declaration: Declaration): Declaration[] | null {
  if (!/^(margin|padding)$/i.test(declaration.prop)) return null;
  const values = valueParser(declaration.value).nodes.filter(node => node.type !== "space" && node.type !== "comment");
  if (!values.length || values.length > 4 || values.some(node => node.type === "div" || node.type === "function" && /^(var|env)$/i.test(node.value))) return null;
  const [top, right = top, bottom = top, left = right] = values.map(node => valueParser.stringify(node));
  return [top, right, bottom, left].map((value, index) => declaration.clone({ prop: `${declaration.prop.toLowerCase()}-${SIDES[index]}`, value }));
}

/**
 * The kind of text a selector is about: a heading level, a class of question, a part of one, a paragraph's use. Any
 * other condition — in a table, in a box, after another heading — is kept as itself, and makes the selector a
 * narrower case than the kind alone. null when it cannot be read as one.
 */
function about(selector: selectorParser.Selector): Set<string> | null {
  const kinds = new Set<string>();
  for (const node of selector.nodes) {
    if (node.type === "combinator") { if (!["", ">"].includes(node.value.trim())) return null; }
    else if (node.type === "tag") {
      const tag = node.value.toLowerCase();
      if (!["p", "div", "span"].includes(tag)) kinds.add(/^h[1-6]$/.test(tag) ? `style:${tag}` : `tag:${tag}`);
    } else if (node.type === "class") {
      if (!["chalklee-editor-content", "chalklee-question-object", "chalklee-question-object-content"].includes(node.value)) kinds.add(node.toString().trim());
    } else if (node.type === "attribute") {
      const { attribute } = node, value = node.operator === "=" ? node.value : undefined;
      if (attribute === "data-chalklee-category" && value) kinds.add(`class:${value}`);
      else if (attribute === "data-chalklee-region" && value) kinds.add(`part:${value}`);
      else if (/^data-chalklee-options?$/.test(attribute)) kinds.add("part:option");
      else if (attribute === "data-role" && value) kinds.add(`style:role.${value}`);
      else if (attribute === "data-pstyle" && value) kinds.add(`style:${value}`);
      else if (attribute === "data-chalklee-heading-number") kinds.add(".chalklee-heading-number");
      // What every question, every answer or every block carries says nothing narrower.
      else if (attribute === "data-label" || !node.operator && ["data-chalklee-question", "data-node-id", "data-question-style"].includes(attribute)) continue;
      else kinds.add(node.toString().trim());
    } else if (node.type === "pseudo") {
      // Any of several parts: whichever of them a rule is about.
      if (node.value.toLowerCase() === ":is") for (const inner of node.nodes) about(inner)?.forEach(kind => kinds.add(kind));
      // A place among its own neighbours is not another kind of text.
      else if (!/^:(first|last|only|nth|nth-last)-(child|of-type)$/i.test(node.value)) kinds.add(node.toString().trim());
    } else if (node.type !== "universal" && node.type !== "comment") return null;
  }
  return kinds;
}

const ORDINARY = '[data-chalklee-category="1"]';
const branches = (selector: string): selectorParser.Selector[] => {
  let found: selectorParser.Selector[] = [];
  selectorParser(root => { found = [...root.nodes]; }).processSync(selector.replaceAll(CHALKLEE_ORDINARY_QUESTION, ORDINARY));
  return found;
};
const drawsWords = (selector: selectorParser.Selector) => !selector.nodes.some(node => node.type === "pseudo" && node.value.startsWith("::"));

type Setting = { selector: string; on: string | null; kinds: Set<string>; ownQuestion: boolean };

/** Where the panel sets each thing, read off its own style sheet. */
function panelSettings(panelCss: string): Map<string, Setting[]> {
  const settings = new Map<string, Setting[]>();
  postcss.parse(panelCss).walkRules(rule => {
    const settled = new Set<string>();
    rule.each(node => { if (node.type === "decl") settles(node.prop).forEach(name => settled.add(name)); });
    if (!settled.size) return;
    for (const branch of branches(rule.selector)) {
      if (!drawsWords(branch) || branch.toString().trim() === ":root") continue;
      const conditions = branch.clone() as selectorParser.Selector;
      const ownQuestion = conditions.some(node => node.type === "attribute" && node.attribute === "data-node-id");
      // The panel's own `:where(…)`s keep it off other text; they do not say what it is about.
      conditions.walkPseudos(pseudo => { if (/^:(where|not)$/i.test(pseudo.value)) pseudo.remove(); });
      const setting: Setting = { selector: branch.toString().trim().replaceAll(ORDINARY, CHALKLEE_ORDINARY_QUESTION), on: drawnOn(conditions), kinds: about(conditions) ?? new Set(), ownQuestion };
      for (const name of settled) settings.set(name, [...settings.get(name) ?? [], setting]);
    }
  });
  return settings;
}

const PARTS_OF_A_PAPER: Readonly<Record<string, string>> = {
  "data-chalklee-category": "question", "data-chalklee-question": "question", "data-chalklee-region": "region", "data-chalklee-option-label": "letter"
};

/** What a selector ends on — a heading of one level, a paragraph, a question, a table; null where it does not say. */
function drawnOn(selector: selectorParser.Selector): string | null {
  const last = selector.nodes.slice(selector.nodes.findLastIndex(node => node.type === "combinator") + 1);
  for (const node of last) {
    if (node.type === "tag") return node.value.toLowerCase();
    if (node.type === "class" && node.value === "chalklee-question-object") return "question";
    if (node.type === "class" && node.value === "chalklee-heading-text") return "heading words";
    if (node.type === "class" && /^chalklee-heading-number(-mark)?$/.test(node.value) || node.type === "attribute" && node.attribute === "data-chalklee-heading-number") return "heading number";
    if (node.type === "class" && node.value === "chalklee-option-marker") return "letter";
    if (node.type !== "attribute") continue;
    if (node.attribute === "data-pstyle" && node.value) return /^h[1-6]$/.test(node.value) ? node.value : "p";
    if (node.attribute.startsWith("data-chalklee-")) return PARTS_OF_A_PAPER[node.attribute] ?? node.attribute;
  }
  return null;
}

/** A heading and a paragraph, a table and what is in it, or two uses of a paragraph, are never the same text. */
const elsewhere = (setting: Setting, on: string | null, kinds: ReadonlySet<string>) => Boolean(on && setting.on && on !== setting.on)
  || [...setting.kinds].some(kind => kind.startsWith("style:")) && [...kinds].some(kind => kind.startsWith("style:") && !setting.kinds.has(kind));

/** Whether the panel's setting speaks for the same text as a rule, or for a narrower kind of it. */
const speaksFor = (setting: Setting, kinds: ReadonlySet<string>) =>
  [...kinds].every(kind => setting.kinds.has(kind) || setting.ownQuestion && kind.startsWith("class:"));

/** A class of question set as a whole, over a rule on the parts of that same class. Answers marked in a colour or on a ground keep it. */
const holds = (setting: Setting, kinds: ReadonlySet<string>, name: string) =>
  (INHERITED.has(name) || name === "background" && !kinds.has("part:answer") && !kinds.has("part:analysis")) && !(name === "color" && (kinds.has("part:answer") || kinds.has("part:analysis"))) && setting.kinds.size === 1 && [...setting.kinds][0].startsWith("class:") && [...setting.kinds].every(kind => kinds.has(kind))
  && [...kinds].every(kind => setting.kinds.has(kind) || kind.startsWith("part:"));

/**
 * Makes a document's CSS give way to what a teacher sets on the panel, however strongly it was written. A rule about
 * the same text leaves the panel's to it; a rule about a narrower case (in a table, in a box) still goes first where
 * it says more, but no longer by `!important`. Everything the panel does not set is drawn as it was.
 *
 * Returns what to add after each rule's selector, once compiled, to keep it off the text the panel speaks for.
 */
export function yieldToPanel(sheet: Root, panelCss: string): Map<Rule, string> {
  const apart = new Map<Rule, string>(), settings = panelSettings(panelCss);
  if (!settings.size) return apart;
  sheet.walkRules(rule => {
    // A nested rule is refused when the sheet is compiled.
    if (rule.nodes.some(node => node.type !== "decl" && node.type !== "comment")) return;
    const declarations = rule.nodes.filter((node): node is Declaration => node.type === "decl");
    if (!declarations.some(declaration => settles(declaration.prop).some(name => settings.has(name)))) return;
    const read = branches(rule.selector).map(branch => {
      const selector = branch.toString().trim(), words = selector !== ":root" && drawsWords(branch);
      return { selector: selector.replaceAll(ORDINARY, CHALKLEE_ORDINARY_QUESTION), words, kinds: words ? about(branch) : null, on: drawnOn(branch) };
    });
    /** One declaration on one of the rule's selectors: whom it gives way to, and whom it only stops shouting over. */
    const placed = (declaration: Declaration, branch: typeof read[number]) => {
      const away = new Set<string>(), quiet = new Set<string>();
      const names = settles(declaration.prop);
      // `font` says five things at once, and giving way in one would lose the rest.
      const shorthand = names.length > 1 && declaration.prop.toLowerCase() === "font";
      if (branch.words) for (const name of names) for (const setting of settings.get(name) ?? []) {
        const whole = Boolean(branch.kinds && !shorthand && holds(setting, branch.kinds, name));
        if (!whole && elsewhere(setting, branch.on, branch.kinds ?? new Set())) continue;
        if (whole) away.add(`${setting.selector} *`);
        else if (!shorthand && branch.kinds && speaksFor(setting, branch.kinds)) away.add(setting.selector);
        else if (declaration.important) quiet.add(setting.selector);
      }
      return { away: [...away].join(", "), quiet: [...quiet].join(", ") };
    };
    const parts: { selector: string; apart: string; declarations: Declaration[] }[] = [];
    const write = (selector: string, where: string, declaration: Declaration) => {
      const last = parts.at(-1);
      if (last && last.apart === where && last.selector === selector) last.declarations.push(declaration);
      else parts.push({ selector, apart: where, declarations: [declaration] });
    };
    let changed = false;
    // A selector at a time: rules of one selector keep the order they were written in, and different selectors on one
    // element are still told apart by how much they say, not by where they stand.
    for (const branch of read) for (const declaration of declarations) {
      const whole = placed(declaration, branch);
      const pieces = whole.away || whole.quiet ? sides(declaration) ?? [declaration] : [declaration];
      for (const piece of pieces) {
        const { away, quiet } = pieces.length > 1 ? placed(piece, branch) : whole;
        if (away || quiet) changed = true;
        const except = [away, quiet].filter(Boolean).join(", ");
        // Quietly first: where it still shouts, it is the louder of the two anyway.
        if (quiet) write(branch.selector, away ? `:not(:where(${away}))` : "", piece.clone({ important: false }));
        write(branch.selector, except ? `:not(:where(${except}))` : "", piece.clone());
      }
    }
    if (!changed) return;
    for (const part of parts) {
      const copy = rule.clone({ selector: part.selector, nodes: [] });
      copy.append(...part.declarations);
      rule.before(copy);
      if (part.apart) apart.set(copy, part.apart);
    }
    rule.remove();
  });
  return apart;
}

/** A table drawn its own way, which the document's CSS for tables is not for. */
const OWN_TABLES = "[data-chalklee-table][data-table-look]";
/** What a table's style draws: its lines, grounds and colours. Its room, width and words are no part of one. */
export const TABLE_DRAWING = /^(?:border(?!-(?:collapse|spacing))|background|color$)/i;

/** Leaves the lines, grounds and colours of tables drawn their own way to them; the rest of the CSS for tables stays theirs too. */
export function yieldToOwnTables(sheet: Root, apart: Map<Rule, string>) {
  // Read before any is written: a copy put after its rule would be walked, and copied, in its turn.
  const rules: Rule[] = [];
  sheet.walkRules(rule => { rules.push(rule); });
  for (const rule of rules) {
    if (!rule.selector.includes("[data-chalklee-table]") || rule.nodes.some(node => node.type !== "decl" && node.type !== "comment")) continue;
    const tables = rule.selectors.filter(selector => selector.includes("[data-chalklee-table]")), others = rule.selectors.filter(selector => !tables.includes(selector));
    const drawing = rule.nodes.filter((node): node is Declaration => node.type === "decl" && TABLE_DRAWING.test(node.prop));
    if (!drawing.length) continue;
    const given = apart.get(rule) ?? "", copy = rule.clone({ selector: tables.join(", "), nodes: [] });
    copy.append(...drawing.map(declaration => declaration.clone()));
    rule.after(copy);
    apart.set(copy, `${given}:not(:where(${OWN_TABLES}, ${OWN_TABLES} *))`);
    if (others.length) {
      const rest = rule.clone({ selector: others.join(", ") });
      rule.before(rest);
      if (given) apart.set(rest, given);
      rule.selector = tables.join(", ");
    }
    for (const declaration of drawing) declaration.remove();
    if (!rule.nodes.some(node => node.type === "decl")) { rule.remove(); apart.delete(rule); }
  }
  return apart;
}
