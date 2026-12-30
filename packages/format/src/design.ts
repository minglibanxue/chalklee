import postcss, { type Container, type Declaration, type Root, type Rule } from "postcss";
import selectorParser from "postcss-selector-parser";
import valueParser from "postcss-value-parser";
import { CHALKLEE_ORDINARY_QUESTION, chalkLeeCssForOrdinaryQuestions } from "./styleTable";
import { TABLE_DRAWING, yieldToOwnTables, yieldToPanel } from "./designYield";
import { chalkLeeCssVariables, chalkLeeDeclarationWithLatin, chalkLeeFaceVariableDeclarations } from "./fontFamilies";

export const CHALKLEE_DESIGN_MAX_LENGTH = 100_000;
const rootProperties = /^(color|font(-family|-size|-style|-weight)?|line-height|letter-spacing|word-spacing|text-align|text-rendering)$/;
/**
 * The variables a paper may set: `--design-` ones of its own, and — for the application's own style sheet, which the
 * paper never writes — the `--chalklee-` ones it reads back, such as the prefix and colour a question category numbers
 * itself with. A teacher's own CSS may read those variables; only the style sheet may set them.
 */
const designVariables = /^--design-/;
const paperVariables = /^--(?:design-|chalklee-)/;
const forbiddenProperties = /^(behavior|-moz-binding|zoom|animation.*|transition.*|page|size)$/;
const paintOnlyProperties = /^(color|background-color|border(?:-(?:top|right|bottom|left|block(?:-start|-end)?|inline(?:-start|-end)?))?-color|outline-color|text-decoration-color|text-emphasis-color|-webkit-text-fill-color|-webkit-text-stroke-color)$/i;
const localLayoutProperties = /^(font(?:-family|-size|-style|-weight|-stretch|-kerning|-feature-settings|-variation-settings)?|line-height|letter-spacing|word-spacing|text-align|text-indent|text-rendering|(?:padding|margin)(?:-top|-right|-bottom|-left|-block(?:-start|-end)?|-inline(?:-start|-end)?)?|border(?:-top|-right|-bottom|-left|-block(?:-start|-end)?|-inline(?:-start|-end)?)?(?:-width|-style)?|border-radius)$/i;
const localLayoutClasses = new Set(["chalklee-question-object", "chalklee-question-object-content", "group"]);
const headingParts = new Set(["chalklee-heading-text", "chalklee-heading-number", "chalklee-heading-number-mark"]);
const localLayoutAttributes = new Set([
  "data-node-id", "data-role", "data-chalklee-question", "data-chalklee-region", "data-question-type", "data-question-role", "data-question-number-mode", "data-chalklee-options", "data-chalklee-option"
]);
/** Generated text and floats only decorate: they belong to ::before, ::after or ::marker. */
const decorationProperties = /^(content|float)$/;
const decorationPseudoElements = ["::before", "::after", "::marker", "::before::marker", "::after::marker"];

/**
 * The pseudo-element a selector ends in, taken off it to be put back after its scope: one, or the marker of a ::before
 * or ::after drawn as a list item (::before::marker). "" when it ends in none.
 */
function takePseudoElement(selector: selectorParser.Selector): string {
  const element = (node: selectorParser.Node | undefined) => node?.type === "pseudo" && node.value.startsWith("::") ? node : null;
  const last = element(selector.last);
  if (!last) return "";
  if (!["::before", "::after", "::first-letter", "::first-line", "::marker"].includes(last.value)) throw new Error("不支持此伪元素。");
  last.remove();
  const outer = last.value === "::marker" ? element(selector.last) : null;
  if (!outer || !["::before", "::after"].includes(outer.value)) return last.toString();
  outer.remove();
  return `${outer.toString()}${last.toString()}`;
}
/** Pictures drawn into the CSS itself; nothing is fetched from elsewhere. */
const inlineImage = /^data:image\/(svg\+xml|png|jpeg|gif|webp)[;,]/i;
const protectedSelector = ':not(:where(.chalklee-question-object-head, .chalklee-question-object-head *, .chalklee-question-settings, .chalklee-question-settings *, .chalklee-image-tools, .chalklee-image-tools *, .chalklee-image-resize-controls, .chalklee-image-resize-controls *, .chalklee-table-tools, .chalklee-table-tools *, .chalklee-page-gap, .chalklee-page-gap *, .chalklee-page-gap-table, .chalklee-page-gap-table *, .chalklee-column-page-skip, .chalklee-column-page-skip *, .chalklee-question-frame-label[data-label-style="filled"], .chalklee-question-frame-label[data-label-style="filled"] *))';

/**
 * The document CSS scoped to one paper. On the paper editing controls stay the application's; `keepControls: false`
 * is for previews drawn without any, which may sit inside the application's own panels.
 */
export function compileChalkLeeDesign(css: string, scopeId: string, { keepControls = true, ownSheet = false, panelCss = "" }: { keepControls?: boolean; ownSheet?: boolean; panelCss?: string } = {}): string {
  return compileDesign(css, scopeId, false, keepControls, ownSheet, panelCss).css;
}

/**
 * Compile the scoped sheet and identify styles an isolated question can measure. `ownSheet` is the application's own
 * style sheet rather than a document's CSS: it is the only writer of the `--chalklee-` variables the paper reads back.
 * `panelCss` is that style sheet, given with a document's CSS so the CSS gives way to what the panel sets.
 */
export function compileChalkLeeDesignStyles(css: string, scopeId: string, { ownSheet = false, panelCss = "" }: { ownSheet?: boolean; panelCss?: string } = {}): ChalkLeeDesignSheet {
  return compileDesign(css, scopeId, true, true, ownSheet, panelCss);
}

/** A compiled sheet: the CSS the paper reads, and what measuring it in isolation would need. */
export type ChalkLeeDesignSheet = {
  css: string;
  affectsLayout: boolean;
  measurementCss: string | null;
  /** Even paint-only selectors can depend on the order of mounted siblings. */
  needsContext?: boolean;
};

/** The document's CSS and the style sheet as one paper reads them, in the order they were given. */
export function mergeChalkLeeDesignStyles(...sheets: ReadonlyArray<ChalkLeeDesignSheet | null | undefined>): ChalkLeeDesignSheet | null {
  const present = sheets.filter((sheet): sheet is ChalkLeeDesignSheet => Boolean(sheet));
  if (!present.length) return null;
  const affectsLayout = present.some(sheet => sheet.affectsLayout);
  return {
    css: present.map(sheet => sheet.css).join("\n"),
    affectsLayout,
    ...(present.some(sheet => sheet.needsContext) && { needsContext: true }),
    // A sheet whose rules cannot be replayed on their own leaves the whole measurement to the live page.
    measurementCss: !affectsLayout ? "" : present.some(sheet => sheet.measurementCss === null)
      ? null
      : present.map(sheet => sheet.measurementCss ?? "").join("\n")
  };
}

/**
 * The rules that design how answers and analyses are marked all over the paper, and the selector that keeps them off
 * the kinds of question marked their own way: those set the marks' variables alone, and the rules would still show.
 */
function solutionRules(sheet: Root): { rules: ReadonlySet<Rule>; apart: string } {
  const rules = new Set<Rule>(), kinds: string[] = [];
  let within = false;
  sheet.each(node => {
    if (node.type === "comment") {
      const text = node.text.trim(), kind = /^chalklee-solutions-class-([0-9]+): /.exec(text)?.[1];
      if (kind) kinds.push(kind === "1" ? CHALKLEE_ORDINARY_QUESTION : `[data-chalklee-category="${kind}"]`);
      else if (text.startsWith("chalklee-solutions: ")) within = true;
      else if (text === "end chalklee-solutions") within = false;
    } else if (within && node.type === "rule") rules.add(node);
    else if (within && node.type === "atrule") node.walkRules(rule => { rules.add(rule); });
  });
  return { rules, apart: kinds.length ? `:not(:where(${kinds.flatMap(kind => [kind, `${kind} *`]).join(", ")}))` : "" };
}

function compileDesign(css: string, scopeId: string, prepareMeasurement: boolean, keepControls = true, ownSheet = false, panelCss = "") {
  if (typeof css !== "string" || css.length > CHALKLEE_DESIGN_MAX_LENGTH) throw new Error("文档 CSS 不能超过 100000 字符。");
  if (!/^[a-zA-Z0-9_-]+$/.test(scopeId)) throw new Error("无效的文档样式作用域。");
  // Escaped tokens can conceal URL functions or reserved internal variables.
  if (css.includes("\\") || css.includes("\0")) throw new Error("文档 CSS 暂不支持转义字符。");
  const scope = `[data-chalklee-design="${scopeId}"]`;
  const sheet = postcss.parse(chalkLeeCssForOrdinaryQuestions(css));
  const apart = ownSheet ? null : yieldToOwnTables(sheet, panelCss.trim() ? yieldToPanel(sheet, panelCss) : new Map<Rule, string>());
  if (!ownSheet) labelsFromSettings(sheet);
  const variables = chalkLeeCssVariables(sheet), solutions = solutionRules(sheet);
  let affectsLayout = false;
  let localLayout = true;
  let needsContext = false;
  const rootRules = new Map<Rule, string>();
  sheet.walkAtRules(rule => {
    if (rule.name.toLowerCase() !== "media" || !/^(all|print|screen)$/i.test(rule.params.trim())) {
      throw new Error("文档 CSS 只支持 @media all、screen 或 print；不支持导入、字体下载和动画。");
    }
  });
  sheet.walkRules(rule => {
    if (rule.parent?.type !== "root" && rule.parent?.type !== "atrule") throw new Error("请使用展开的 CSS 选择器，不使用嵌套规则。");
    const selectors: string[] = [];
    let decorationOnly = true;
    let localSelectors = true;
    let headingsOnly = true;
    selectorParser(root => {
      root.each(selector => {
        if (selector.nodes.some(node => node.type === "nesting")) throw new Error("文档 CSS 不支持 & 嵌套选择器。");
        if (selector.toString().trim() === ":root") { selectors.push(scope); headingsOnly = false; }
        else {
          const pseudoElement = takePseudoElement(selector);
          if (!decorationPseudoElements.includes(pseudoElement.trim())) decorationOnly = false;
          selector.walkPseudos(pseudo => {
            if ([":root", ":scope", ":host", ":host-context", "::slotted"].includes(pseudo.value.toLowerCase())) throw new Error("请用单独的 :root 声明文档变量，正文使用普通选择器。");
          });
          if (prepareMeasurement) {
            const heading = selector.first?.type === "tag" && /^h[1-6]$/i.test(selector.first.value);
            headingsOnly &&= heading;
            localSelectors &&= isLocalLayoutSelector(selector, heading);
          }
          // Intersect the final target with the content subtree, regardless of ancestor/sibling selectors.
          selectors.push(`:is(${scope} .chalklee-editor-content, ${scope} .chalklee-editor-content *):is(${selector.toString() || "*"})${solutions.rules.has(rule) ? solutions.apart : ""}${apart?.get(rule) ?? ""}${keepControls ? protectedSelector : ""}${pseudoElement}`);
        }
      });
    }).processSync(rule.selector);
    const isRoot = selectors.includes(scope);
    const faces: [Declaration, ReturnType<typeof chalkLeeFaceVariableDeclarations>][] = [];
    rule.each(node => {
      if (node.type !== "decl" && node.type !== "comment") throw new Error("文档 CSS 不支持嵌套规则。");
      if (node.type === "decl") {
        const usesAnchor = checkDeclaration(node, { isRoot, decorationOnly, subject: "文档 CSS ", ownSheet });
        faces.push([node, chalkLeeFaceVariableDeclarations(node.prop, node.value, variables, node.important)]);
        node.value = chalkLeeDeclarationWithLatin(node.prop, node.value, variables);
        if (prepareMeasurement && !paintOnlyProperties.test(node.prop)) {
          affectsLayout = true;
          localLayout &&= localSelectors && !usesAnchor
            && (node.prop.startsWith("--design-") || node.prop === "background" || localLayoutProperties.test(node.prop)
              || headingsOnly && localHeadingDecoration(node, decorationOnly));
        }
      }
    });
    for (const [node, declarations] of faces) for (const declaration of declarations.reverse()) node.after(postcss.decl(declaration));
    if (!localSelectors) needsContext = true;
    // Outrank the application's print reset as well as its screen defaults.
    const scoped = (targets: string[]) => targets.flatMap(selector => [selector, `#chalklee-print-root ${selector}`]).join(",\n");
    rule.selector = scoped(selectors);
    if (prepareMeasurement && isRoot) rootRules.set(rule, scoped(selectors.filter(selector => selector !== scope)));
  });
  sheet.each(node => { if (!["rule", "atrule", "comment"].includes(node.type)) throw new Error("文档 CSS 必须使用选择器规则。"); });
  const compiled = sheet.toString();
  const result: Omit<ChalkLeeDesignSheet, "measurementCss"> = { css: compiled, affectsLayout };
  if (needsContext) result.needsContext = true;
  if (!localLayout) return { ...result, measurementCss: null };
  if (!affectsLayout) return { ...result, measurementCss: "" };
  // The probe already inherits the live paper's root styles, including relative
  // font sizes. Reapplying a root rule in the probe would apply it twice.
  for (const [rule, selector] of rootRules) {
    if (selector) rule.selector = selector;
    else rule.remove();
  }
  return { ...result, measurementCss: rootRules.size ? sheet.toString() : compiled };
}

/** The off-flow measurement keeps the paper and editor shell around the cloned
 * question. A layout rule must reach its target through that same subtree. */
function isLocalLayoutSelector(selector: selectorParser.Selector, heading: boolean): boolean {
  let editor = false;
  let block = false;
  for (const part of selector.nodes) {
    if (part.type === "combinator") {
      if ((!editor && !block) || !["", ">"].includes(part.value.trim())) return false;
    } else if (part.type === "class") {
      if (part.value === "chalklee-editor-content") editor = true;
      else if (localLayoutClasses.has(part.value) || heading && headingParts.has(part.value)) block = true;
      else return false;
    } else if (part.type === "attribute") {
      if (!localLayoutAttributes.has(part.attribute)) return false;
      block = true;
    } else if (part.type === "tag") {
      block ||= /^(p|h[1-6])$/i.test(part.value);
    } else if (part.type !== "universal") {
      return false;
    }
  }
  return block;
}

/** A range always contains the complete heading, including its number and painted
 * bands. Keep the heading itself in flow and leave document counters to full layout. */
function localHeadingDecoration({ prop, value }: Declaration, pseudo: boolean) {
  if (prop === "position") return value === "relative" || pseudo && value === "absolute";
  if (prop === "display") return /^(block|inline|inline-block|table)$/.test(value);
  if (prop === "content") return pseudo && /^(?:"[^"]*"|'[^']*')$/.test(value);
  return /^(?:min-width|max-width|width|box-sizing|vertical-align|overflow|clip-path|background-clip|box-shadow|outline|outline-offset|(?:-webkit-)?box-decoration-break|text-decoration|text-underline-offset)$/.test(prop)
    || pseudo && /^(height|top|right|bottom|left|pointer-events)$/.test(prop);
}

export function validateChalkLeeDesign(css: string): void { compileChalkLeeDesign(css, "validation"); }

/** One declaration of document or box style CSS: what may be set, and pictures only from the CSS itself. */
function checkDeclaration(node: Declaration, { isRoot, decorationOnly, subject, ownSheet = false }: { isRoot: boolean; decorationOnly: boolean; subject: string; ownSheet?: boolean }) {
  const property = node.prop.toLowerCase();
  const variables = ownSheet ? paperVariables : designVariables;
  if (property.startsWith("--") && !variables.test(property)) throw new Error("自定义变量请使用 --design- 前缀，保留应用和分页变量。");
  if (forbiddenProperties.test(property)) throw new Error(`${subject}不支持 ${property}；纸张尺寸、页边距和分栏请使用 page 参数，不使用动画。`);
  if (decorationProperties.test(property) && (!decorationOnly || isRoot)) throw new Error(`${property} 只能用于 ::before、::after 或 ::marker 装饰。`);
  if (property === "position" && !/^(static|relative|absolute)(\s*!important)?$/i.test(node.value.trim())) throw new Error("position 只能是 static、relative 或 absolute，装饰留在卷面内。");
  if (property === "z-index" && !/^(auto|-[0-5]|[0-3])(\s*!important)?$/i.test(node.value.trim())) throw new Error("z-index 只能是 auto 或 -5 到 3 的整数，避免盖住编辑控件。");
  if (/^overflow(-[xy])?$/.test(property) && !/^(visible|hidden|clip)(\s*!important)?$/i.test(node.value.trim())) throw new Error(`${property} 只能是 visible、hidden 或 clip。`);
  if (isRoot && !variables.test(property) && !rootProperties.test(property)) throw new Error(":root 只用于字体、颜色和 --design- 变量；边框、底色和间距请作用于正文元素。");
  let usesAnchor = false;
  valueParser(node.value).walk(value => {
    if (value.type !== "function") return;
    usesAnchor ||= /^anchor(?:-size)?$/i.test(value.value);
    if (/^url$/i.test(value.value)) {
      const address = value.nodes.map(part => part.value).join("").trim();
      if (!inlineImage.test(address)) throw new Error(`${subject}只能使用写在 CSS 里的图片（data:image/svg+xml 或 data:image/png 等），不能引用网址或文件。`);
      return false;
    }
    if (/^(src|image|image-set|-webkit-image-set|paint|element|expression)$/i.test(value.value)) throw new Error(`${subject}不支持外部资源；装饰图案请用 url("data:image/svg+xml,…")。`);
  });
  return usesAnchor;
}

export const CHALKLEE_BOX_STYLE_CSS_MAX_LENGTH = 20_000;
export const CHALKLEE_BOX_STYLE_NAME = /^[A-Za-z0-9._-]{1,80}$/;
/** Editing controls inside a box stay the application's. */
const boxProtectedSelector = ':not(:where(.chalklee-box-head, .chalklee-box-head *, .chalklee-question-object-head, .chalklee-question-object-head *, .chalklee-question-settings, .chalklee-question-settings *, .chalklee-image-tools, .chalklee-image-tools *, .chalklee-image-resize-controls, .chalklee-image-resize-controls *, .chalklee-table-tools, .chalklee-table-tools *, .chalklee-page-gap, .chalklee-page-gap *, .chalklee-region-assistant, .chalklee-region-assistant *))';

/**
 * A box style's own decoration CSS. Every selector starts with `[data-chalklee-box]`, the box itself, and goes on to
 * its parts: `> [data-chalklee-frame-label]` (the title), `> [data-chalklee-frame-decoration]` (a layer over the
 * whole box for drawn decoration) or the content inside. The CSS applies only to boxes of that style under `root`,
 * a selector the application supplies (one paper, or a gallery of previews); the same rules as document CSS apply.
 * On the paper editing controls inside a box stay the application's; `keepControls: false` is for previews drawn
 * without any, which may sit inside the application's own panels.
 */
export function compileChalkLeeBoxStyleCss(css: string, styleName: string, root: string, { keepControls = true }: { keepControls?: boolean } = {}): string {
  if (typeof css !== "string" || css.length > CHALKLEE_BOX_STYLE_CSS_MAX_LENGTH) throw new Error("框样式的 CSS 不能超过 20000 字符。");
  if (!CHALKLEE_BOX_STYLE_NAME.test(styleName)) throw new Error("无效的框样式名。");
  if (css.includes("\\") || css.includes("\0")) throw new Error("框样式的 CSS 暂不支持转义字符。");
  const box = `${root} [data-chalklee-box][data-box-style="${styleName}"]`;
  const sheet = postcss.parse(css);
  const variables = chalkLeeCssVariables(sheet);
  sheet.walkAtRules(rule => {
    if (rule.name.toLowerCase() !== "media" || !/^(all|print|screen)$/i.test(rule.params.trim())) {
      throw new Error("框样式的 CSS 只支持 @media all、screen 或 print；不支持导入、字体下载和动画。");
    }
  });
  sheet.walkRules(rule => {
    if (rule.parent?.type !== "root" && rule.parent?.type !== "atrule") throw new Error("请使用展开的 CSS 选择器，不使用嵌套规则。");
    const selectors: string[] = [];
    const faces: [Declaration, ReturnType<typeof chalkLeeFaceVariableDeclarations>][] = [];
    let decorationOnly = true;
    selectorParser(selectorRoot => {
      selectorRoot.each(selector => {
        if (selector.nodes.some(node => node.type === "nesting")) throw new Error("框样式的 CSS 不支持 & 嵌套选择器。");
        const first = selector.first;
        if (first?.type !== "attribute" || first.attribute !== "data-chalklee-box" || first.value !== undefined) {
          throw new Error("框样式的选择器须以 [data-chalklee-box] 开头，表示框本身。");
        }
        const pseudoElement = takePseudoElement(selector);
        if (!decorationPseudoElements.includes(pseudoElement.trim())) decorationOnly = false;
        selector.walkPseudos(pseudo => {
          if ([":root", ":scope", ":host", ":host-context", "::slotted"].includes(pseudo.value.toLowerCase())) throw new Error("框样式的选择器不能使用 :root。");
        });
        first.remove();
        selectors.push(`${box}${selector.toString()}${keepControls ? boxProtectedSelector : ""}${pseudoElement}`);
      });
    }).processSync(rule.selector);
    rule.each(node => {
      if (node.type !== "decl" && node.type !== "comment") throw new Error("框样式的 CSS 不支持嵌套规则。");
      if (node.type !== "decl") return;
      checkDeclaration(node, { isRoot: false, decorationOnly, subject: "框样式的 CSS " });
      faces.push([node, chalkLeeFaceVariableDeclarations(node.prop, node.value, variables, node.important)]);
      node.value = chalkLeeDeclarationWithLatin(node.prop, node.value, variables);
    });
    for (const [node, declarations] of faces) for (const declaration of declarations.reverse()) node.after(postcss.decl(declaration));
    rule.selector = selectors.flatMap(selector => [selector, `#chalklee-print-root ${selector}`]).join(",\n");
  });
  sheet.each(node => { if (!["rule", "atrule", "comment"].includes(node.type)) throw new Error("框样式的 CSS 必须使用选择器规则。"); });
  return sheet.toString();
}

export function validateChalkLeeBoxStyleCss(css: string): void { compileChalkLeeBoxStyleCss(css, "validation", "[data-chalklee-validation]"); }

/** The comment that opens a document's heading look in its CSS: `/* chalklee-headings: <id> *\/`, closed by `/* end chalklee-headings *\/`. */
const HEADINGS_OPEN = /^chalklee-headings:\s*([A-Za-z0-9_-]+)$/;
const HEADINGS_CLOSE = "end chalklee-headings";
const HEADING_TAG = /^h[1-6]$/i;

/** The heading look a document's CSS names, such as `band`; null when headings follow the app or a free design. */
export function chalkLeeDesignHeadingsId(css: string | undefined): string | null {
  if (!css?.includes("chalklee-headings")) return null;
  let id: string | null = null;
  try { postcss.parse(css).each(node => { if (!id && node.type === "comment") id = HEADINGS_OPEN.exec(node.text.trim())?.[1] ?? null; }); }
  catch { return null; }
  return id;
}

/**
 * The document CSS with another heading look: rules that style headings themselves (h1 to h6, their ::after and the
 * like, with their words and numbers) and the previous marked look are taken out, then the new look is added, marked
 * with its id, after the rest. `null` leaves headings to the application. Everything else in the CSS stays.
 */
export function chalkLeeDesignWithHeadings(css: string | undefined, headings: { id: string; css: string } | null): string {
  const sheet = postcss.parse(css ?? "");
  let inBlock = false;
  sheet.each(node => {
    if (node.type === "comment") {
      const text = node.text.trim();
      if (HEADINGS_OPEN.test(text)) { inBlock = true; node.remove(); return; }
      if (text === HEADINGS_CLOSE) { inBlock = false; node.remove(); return; }
    }
    if (inBlock) { node.remove(); return; }
    if (node.type === "rule") withoutHeadingSelectors(node);
    else if (node.type === "atrule") {
      node.each(child => { if (child.type === "rule") withoutHeadingSelectors(child); });
      if (!node.nodes?.length) node.remove();
    }
  });
  let rest = sheet.toString().trim();
  if (headings) rest = `${rest ? `${rest}\n` : ""}/* chalklee-headings: ${headings.id} */\n${headings.css.trim()}\n/* ${HEADINGS_CLOSE} */`;
  return rest;
}

/**
 * The document CSS without the custom properties whose names start with the prefix, such as `--design-number-`, and
 * without the rules and at-rules that leaves empty; everything else, comments included, stays as written. A preset
 * that takes over a part of the look uses it, so variables set for that part earlier do not show through the preset.
 */
export function chalkLeeDesignWithoutVariables(css: string | undefined, prefix: string): string {
  const text = css ?? "";
  if (!text.includes(prefix)) return text;
  let sheet: Root;
  try { sheet = postcss.parse(text); }
  catch { return text; }
  let changed = false;
  sheet.walkDecls(declaration => {
    if (!declaration.prop.startsWith(prefix)) return;
    declaration.remove();
    changed = true;
  });
  if (!changed) return text;
  const prune = (container: Container) => container.each(child => {
    if (child.type !== "rule" && child.type !== "atrule") return;
    if (child.nodes) prune(child);
    if (child.nodes && !child.nodes.length) child.remove();
  });
  prune(sheet);
  return sheet.toString();
}

/**
 * What the document CSS draws the numbers of one class of question with — the `--design-number-` variables on the class
 * and what is written on the number itself — and the CSS without it. Numbers scoped to the subquestion list belong to the parts alone.
 * Both are as given where nothing draws them.
 */
export function chalkLeeDesignNumberRules(css: string | undefined, category: number | "subNumbers"): { own: string; rest: string } {
  const text = css ?? "";
  if (!text.includes("--design-number-") && !/::?(before|marker)/.test(text)) return { own: "", rest: text };
  let sheet: Root;
  try { sheet = postcss.parse(text); } catch { return { own: "", rest: text }; }
  const own: string[] = [];
  sheet.walkRules(rule => {
    const mine: { selector: string; number: boolean }[] = [], others: string[] = [];
    try {
      selectorParser(root => {
        root.each(selector => {
          let named: number | null = null, stem = false, subquestions = false;
          selector.walkAttributes(node => {
            if (node.attribute === "data-chalklee-subquestions" && node.parent?.parent?.value !== ":not") subquestions = true;
            if (node.attribute === "data-chalklee-category") named = Number(node.value);
            if (node.attribute === "data-chalklee-region" && node.value === "stem") stem = true;
          });
          const number = stem && selector.nodes.some(node => node.type === "pseudo" && node.value === "::before");
          if ((subquestions ? "subNumbers" : named ?? 1) === category) mine.push({ selector: selector.toString().trim(), number }); else others.push(selector.toString().trim());
        });
      }).processSync(rule.selector);
    } catch { return; }
    const declarations = rule.nodes.filter((node): node is Declaration => node.type === "decl");
    // The number's own words take the whole rule; anywhere else only the variables are about it.
    const taken = (number: boolean) => declarations.filter(node => number || node.prop.startsWith("--design-number-"));
    const drawing = mine.filter(({ number }) => taken(number).length);
    if (!drawing.length) return;
    for (const number of [false, true]) {
      const selectors = drawing.filter(item => item.number === number).map(item => item.selector);
      if (!selectors.length) continue;
      const css = `${selectors.join(", ")} { ${taken(number).map(node => node.toString()).join("; ")}; }`;
      const parent = rule.parent;
      own.push(parent?.type === "atrule" ? `@${parent.name} ${parent.params} { ${css} }` : css);
    }
    // What is left of the rule: all of it for the other questions, the rest of its declarations for these.
    const left = mine.filter(({ number }) => !number).map(item => item.selector), kept = declarations.filter(node => !taken(false).includes(node));
    if (left.length && kept.length) rule.before(rule.clone({ selector: left.join(", "), nodes: kept.map(node => node.clone()) }));
    if (others.length) rule.selector = others.join(", ");
    else {
      const parent = rule.parent;
      rule.remove();
      if (parent?.type === "atrule" && !parent.nodes.length) parent.remove();
    }
  });
  return own.length ? { own: own.join("\n"), rest: sheet.toString().trim() } : { own: "", rest: text };
}

const LABEL_OF_REGION = /\[data-chalklee-region=["']?(answer|analysis)["']?\]/g;
/** A label drawn as text: brackets round it, and the words, with a colon of their own. */
const LABEL_TEXT = /^(["'])([^\p{L}\p{N}]*)([\p{L}\p{N}][^"'\\]*?)([】」』\]）)]*)\1$/u;

/**
 * Draws the labels a document's CSS marks answers and analyses with — their own name between brackets, or words
 * written out, as 解： — by the label the document sets, where it sets one.
 */
function labelsFromSettings(sheet: Root) {
  sheet.walkDecls("content", declaration => {
    const rule = declaration.parent;
    if (rule?.type !== "rule" || !(rule as Rule).selector.match(LABEL_OF_REGION)) return;
    const value = declaration.value.replaceAll("attr(data-label)", "var(--chalklee-label, attr(data-label))"), text = LABEL_TEXT.exec(value.trim());
    declaration.value = text ? [text[2] && `"${text[2]}"`, `var(--chalklee-label, "${text[3]}")`, text[4] && `"${text[4]}"`].filter(Boolean).join(" ") : value;
  });
}

/** The words the document CSS writes out as the label of every answer or analysis, as 解：; none where it writes none. */
export function chalkLeeDesignSolutionLabels(css: string | undefined): { answer?: string; analysis?: string } {
  const text = css ?? "", labels: { answer?: string; analysis?: string } = {};
  if (!text.includes("data-chalklee-region") || !text.includes("content")) return labels;
  let sheet: Root;
  try { sheet = postcss.parse(text); } catch { return labels; }
  sheet.walkDecls("content", declaration => {
    const rule = declaration.parent, words = LABEL_TEXT.exec(declaration.value.trim());
    if (rule?.type !== "rule" || !words) return;
    for (const selector of (rule as Rule).selectors) if (!selector.includes("data-chalklee-category")) for (const [, part] of selector.matchAll(LABEL_OF_REGION)) labels[part as "answer" | "analysis"] = words[3];
  });
  return labels;
}

/**
 * The ground the document CSS puts behind the questions of a class — on the question, its stem, its material or its
 * choices — with the CSS without it; no colour where it puts none. Its answers' own ground is their look's.
 */
export function chalkLeeDesignQuestionGround(css: string | undefined, category: number): { color: string | null; rest: string } {
  const text = css ?? "";
  if (!text.includes("background") || !text.includes("data-chalklee-category")) return { color: null, rest: text };
  let sheet: Root;
  try { sheet = postcss.parse(text); } catch { return { color: null, rest: text }; }
  const colors: string[] = [];
  let found = false;
  sheet.each(rule => {
    if (rule.type !== "rule") return;
    const grounds = rule.nodes.filter((node): node is Declaration => node.type === "decl" && /^background(-|$)/i.test(node.prop));
    if (!grounds.length) return;
    const mine: string[] = [], others: string[] = [];
    try {
      selectorParser(root => root.each(selector => {
        let named: number | null = null;
        selector.walkAttributes(node => { if (node.attribute === "data-chalklee-category") named = Number(node.value); });
        const on = selector.nodes.slice(selector.nodes.findLastIndex(node => node.type === "combinator") + 1);
        const behind = on.length > 0 && on.every(node => node.type === "attribute" && (/^data-chalklee-(category|question|question-group|options)$/.test(node.attribute) || node.attribute === "data-chalklee-region" && /^(stem|material)$/.test(node.value ?? "")));
        (named === category && behind ? mine : others).push(selector.toString().trim());
      })).processSync(rule.selector);
    } catch { return; }
    if (!mine.length) return;
    found = true;
    for (const { value } of grounds) colors.push(...value.match(/#[0-9a-f]{6}\b/gi) ?? []);
    if (others.length) rule.before(rule.clone({ selector: others.join(", ") }));
    rule.selector = mine.join(", ");
    for (const declaration of grounds) declaration.remove();
    if (!rule.nodes.some(node => node.type === "decl")) rule.remove();
  });
  return found ? { color: colors[0]?.toLowerCase() ?? null, rest: sheet.toString().trim() } : { color: null, rest: text };
}

/** The lines, grounds and colours the document CSS draws its tables with, and the CSS without them; none where nothing does. */
export function chalkLeeDesignTableRules(css: string | undefined): { own: string; rest: string } {
  const text = css ?? "";
  if (!text.includes("[data-chalklee-table]")) return { own: "", rest: text };
  let sheet: Root;
  try { sheet = postcss.parse(text); } catch { return { own: "", rest: text }; }
  const own: string[] = [];
  sheet.each(rule => {
    if (rule.type !== "rule") return;
    const tables = rule.selectors.filter(selector => selector.includes("[data-chalklee-table]")), others = rule.selectors.filter(selector => !tables.includes(selector));
    const drawing = rule.nodes.filter((node): node is Declaration => node.type === "decl" && TABLE_DRAWING.test(node.prop));
    if (!tables.length || !drawing.length) return;
    own.push(`${tables.join(", ")} { ${drawing.map(declaration => declaration.toString()).join("; ")}; }`);
    if (others.length) rule.before(rule.clone({ selector: others.join(", ") }));
    rule.selector = tables.join(", ");
    for (const declaration of drawing) declaration.remove();
    if (!rule.nodes.some(node => node.type === "decl")) rule.remove();
  });
  return own.length ? { own: own.join("\n"), rest: sheet.toString().trim() } : { own: "", rest: text };
}

/** The words of a heading, or its number. */
const isHeadingPart = (node: selectorParser.Node) => node.type === "class" && /^chalklee-heading-(?:text|number|number-mark)$/.test(node.value)
  || node.type === "attribute" && node.attribute === "data-chalklee-heading-number";

/**
 * Whether a selector draws headings of one level, or the parts they are made of, their words and their number:
 * `h2`, `h2::before`, `.x h2`, `h2 > .chalklee-heading-text`, `h2 .chalklee-heading-number`; not what follows them,
 * such as `h2 + p`.
 */
function drawsHeadingLevel(selector: selectorParser.Selector, level: number): boolean {
  const nodes = selector.nodes;
  let start = nodes.length;
  while (start > 0 && nodes[start - 1].type !== "combinator") start--;
  const subject = nodes.slice(start);
  const isLevel = (node: selectorParser.Node) => node.type === "tag" && node.value.toLowerCase() === `h${level}`;
  if (subject.some(isLevel)) return true;
  return subject.some(isHeadingPart) && nodes.slice(0, start).some(isLevel);
}

/** A rule's selectors split by whether they draw headings of the level. */
function splitHeadingLevel(rule: Rule, level: number): { level: string[]; rest: string[] } {
  const split = { level: [] as string[], rest: [] as string[] };
  try {
    selectorParser(root => {
      root.each(selector => { (drawsHeadingLevel(selector, level) ? split.level : split.rest).push(selector.toString().trim()); });
    }).processSync(rule.selector);
  } catch { split.rest.push(rule.selector); }
  return split;
}

const ruleText = (selectors: string[], rule: Rule) =>
  `${selectors.join(", ")} { ${rule.nodes.filter((node): node is Declaration => node.type === "decl")
    .map(decl => `${decl.prop}: ${decl.value.replace(/\s+/g, " ").trim()}${decl.important ? " !important" : ""}`).join("; ")} }`;

/**
 * What the document CSS draws headings of one level with, wherever it is written, one rule a line in a spelling that
 * does not depend on how it was typed: two sheets that draw the level alike give the same text. Empty when none.
 */
export function chalkLeeDesignHeadingLevelRules(css: string | undefined, level: number): string {
  if (!css?.trim()) return "";
  let sheet: Root;
  try { sheet = postcss.parse(css); } catch { return ""; }
  const lines: string[] = [];
  sheet.walkRules(rule => {
    const { level: selectors } = splitHeadingLevel(rule, level);
    if (!selectors.length) return;
    const parent = rule.parent?.type === "atrule" ? `@${(rule.parent as postcss.AtRule).name} ${(rule.parent as postcss.AtRule).params} ` : "";
    lines.push(parent + ruleText(selectors, rule));
  });
  return lines.join("\n");
}

/** The heading level a rule of a heading look is for, the first named; rules for none go last. */
function ruleLevel(node: postcss.ChildNode): number {
  return node.type === "rule" ? Number(/(?:^|[\s,>+~(])h([1-6])(?![0-9a-z-])/i.exec(` ${node.selector}`)?.[1] ?? 7) : 7;
}

/**
 * The document CSS with headings of one level drawn by `rules` alone, as one level of the heading look: whatever drew
 * the level before, in the look or outside it, is taken out, and the rules go into the look's block, in level order,
 * where the block stands, so what comes after it still wins over it. The other levels keep their look. The block is
 * named for the preset whose look it now is, else `custom`; with nothing left in it, it goes and headings follow the app.
 */
export function chalkLeeDesignWithHeadingLevel(css: string | undefined, level: number, rules: string, presets: ReadonlyArray<{ id: string; css: string }> = []): string {
  const sheet = postcss.parse(css ?? "");
  const added = postcss.parse(rules);
  // What drew the level before.
  sheet.walkRules(rule => {
    const { level: selectors, rest } = splitHeadingLevel(rule, level);
    if (!selectors.length) return;
    const parent = rule.parent;
    if (rest.length) rule.selector = rest.join(", ");
    else rule.remove();
    if (parent?.type === "atrule" && !parent.nodes?.length) parent.remove();
  });
  let open: postcss.Comment | undefined, close: postcss.Comment | undefined;
  for (const node of sheet.nodes) {
    if (node.type !== "comment") continue;
    const text = node.text.trim();
    if (!open && HEADINGS_OPEN.test(text)) open = node;
    else if (open && !close && text === HEADINGS_CLOSE) close = node;
  }
  if (!open || !close) {
    open?.remove();
    if (!added.nodes.length) return sheet.toString().trim();
    open = postcss.comment({ text: "chalklee-headings: custom" });
    close = postcss.comment({ text: HEADINGS_CLOSE });
    sheet.append(open, close);
  }
  const inside: postcss.ChildNode[] = [];
  for (let node = open.next(); node && node !== close; node = node.next()) inside.push(node);
  const look = [...inside.map(node => node.clone()), ...added.nodes.map(node => node.clone())]
    .map((node, index) => ({ node, index, level: ruleLevel(node) }))
    .sort((a, b) => a.level - b.level || a.index - b.index).map(item => item.node);
  for (const node of inside) node.remove();
  if (!look.some(node => node.type !== "comment")) {
    open.remove(); close.remove();
    return sheet.toString().trim();
  }
  for (const node of look) node.raws.before = "\n";
  close.raws.before = "\n";
  open.after(look);
  // The block is a preset's look when it draws every level as that preset does.
  const text = look.map(node => node.toString()).join("\n");
  const same = (a: string, b: string) => [1, 2, 3, 4, 5, 6].every(each => chalkLeeDesignHeadingLevelRules(a, each) === chalkLeeDesignHeadingLevelRules(b, each));
  const named = presets.find(preset => preset.css.trim() && same(text, preset.css))?.id ?? "custom";
  open.text = `chalklee-headings: ${named}`;
  return sheet.toString().trim();
}

/** Drop the selectors whose subject is a heading; the rule goes when none is left. */
function withoutHeadingSelectors(rule: Rule) {
  const kept: string[] = [];
  selectorParser(root => {
    root.each(selector => {
      // The subject is the last compound: what follows the last combinator.
      const nodes = selector.nodes;
      let start = nodes.length;
      while (start > 0 && nodes[start - 1].type !== "combinator") start--;
      const isHeading = (node: selectorParser.Node) => node.type === "tag" && HEADING_TAG.test(node.value), subject = nodes.slice(start);
      const heading = subject.some(isHeading) || subject.some(isHeadingPart) && nodes.slice(0, start).some(isHeading);
      if (!heading) kept.push(selector.toString().trim());
    });
  }).processSync(rule.selector);
  if (!kept.length) rule.remove();
  else rule.selector = kept.join(", ");
}
