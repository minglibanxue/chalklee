import type { QuestionAssetHashes, QuestionContentNode as Node } from "./contentEdit";

/** The original node tree, minus known layout, per-paper properties and solutions.
 * Unknown nodes, attributes and marks stay in the comparison. */
const paperAttributes = new Set(["id", "number", "score", "difficulty", "tags", "note", "citation", "typeName", "category", "kind",
  "yearUnset", "gradeUnset", "region", "regionSource", "nonRegional", "styleRef", "ownLook", "answerSpace", "roomPt", "solvedRoomPt"]);
const pictureLayout = new Set(["id", "widthPt", "heightPt", "textAlign", "spaceBeforePt", "spaceAfterPt", "layout",
  "insetPt", "offsetYPt", "freeFloat", "besideQuestionId", "pictureAnchor", "studentAnchor", "imagePairId"]);
const omitted = new Map<string, ReadonlySet<string>>([
  ["question", paperAttributes], ["questionGroup", paperAttributes],
  ["questionAnswer", new Set(["id", "styleRef"])], ["questionAnalysis", new Set(["id", "styleRef"])],
  ["questionStem", new Set(["id"])], ["questionMaterial", new Set(["id"])],
  ["subQuestionList", new Set(["id", "columns", "besideStem"])],
  ["optionGroup", new Set(["id", "styleRef", "layout"])], ["option", new Set(["id", "styleRef"])],
  ["paragraph", new Set(["id", "textAlign", "indentLeftPt", "indentRightPt", "firstLineIndentPt", "firstLineIndentChars",
    "tabStops", "lineHeight", "spaceBeforePt", "spaceAfterPt", "alignEquals", "separateFromQuestion", "role", "knowledge"])],
  ["image", pictureLayout], ["imageInline", pictureLayout],
  ["graphic", new Set(["id", "widthPercent", "textAlign", "layout"])],
  ["blockMath", new Set(["id", "textAlign", "alignEquals"])],
  ["blank", new Set(["id", "widthPt"])],
  ["table", new Set(["id", "widthPt", "columnWidthsPt", "align", "borderless", "style"])],
  ["tableRow", new Set(["id", "heightPt", "repeatAsHeader"])], ["tableCell", new Set(["id"])],
  ["answerLines", new Set(["id", "spacingPt", "style", "fill", "count"])], ["answerLine", new Set(["id"])]
]);
const font = new Set(["fontFamily", "fontSizePt", "color", "backgroundColor", "fontWeight"]);

// Attribute order is incidental, child and array order is not.
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(name => [name, ordered((value as Record<string, unknown>)[name])]));
}

function markKey(marks: Node["marks"]) {
  if (!marks?.length) return "";
  const kept: string[] = [];
  for (const { type, attrs, ...other } of marks) {
    const entries = Object.entries(attrs ?? {}).filter(([key]) => type !== "textStyle" || !font.has(key));
    if (type === "textStyle" && !entries.length && !Object.keys(other).length) continue;
    kept.push(JSON.stringify([type, ordered(Object.fromEntries(entries)), ordered(other)]));
  }
  return kept.length ? JSON.stringify(kept.sort()) : "";
}

function plain(text: string, marked: boolean) {
  const normalized = text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/−/g, "-").replace(/图象/g, "图像");
  // Underlined spaces are actual blanks. Never trim or move them across an operator.
  return marked ? normalized : normalized.replace(/[ \t　]+/g, " ").replace(/ *(?:[\p{Sm}*/^%‰°·-]) */gu, match => match.trim());
}

/** Keep TeX command boundaries: removing whitespace before tokenizing turns \sin h into \sinh.
 * Only normalize unambiguous, common presentation variants. Text arguments retain spaces. */
function formula(latex: string) {
  const tokens = latex.match(/\\[a-zA-Z]+|\\[\s\S]|[\s\S]/gu) ?? [];
  const result: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (/^\\(?:text|mathrm)$/.test(token) && tokens[i + 1] === "{" && /^[A-Za-z]$/.test(tokens[i + 2]) && tokens[i + 3] === "}") {
      result.push("\\mathrm", "{", tokens[i + 2], "}");
      i += 3;
    } else if (/^\\(?:text\w*|mathrm|mbox|operatorname|verb)$/.test(token)) {
      // Keep the rest verbatim, including nested groups and any whitespace.
      return result.concat(tokens.slice(i));
    } else if (/^\s$|^\\[,;:!]$/.test(token)) continue;
    else if ((token === "^" || token === "_") && tokens[i + 1] === "{" && /^(?:[a-zA-Z0-9]|\\[a-zA-Z]+)$/.test(tokens[i + 2]) && tokens[i + 3] === "}") {
      result.push(token, tokens[i + 2]);
      i += 3;
    } else result.push(token.replace(/^\\[dt]frac$/, "\\frac").replace(/^\\(ge|le)q(?:slant)?$/, "\\$1").replace(/^\\neq$/, "\\ne"));
  }
  return result;
}

export interface QuestionIdentity {
  /** Unavailable when an image cannot be identified outside its paper. */
  faceKey?: string;
  shortFace?: boolean;
  figures: string[];
}

/** Local pictures can be compared by ID only within one paper. Edit guards
 * also retain raw wording, solutions and the original behind a redrawing. */
export function questionIdentity(node: Node, hashes: QuestionAssetHashes, mode: "face" | "local" | "edit" | "archive" = "face"): QuestionIdentity {
  const editing = mode === "edit";
  const solutions = editing || mode === "archive";
  const figures: string[] = [];
  const blanks = new Map<string, number>();
  let size = 0, complete = true;
  const attributes = (type: string, attrs: NonNullable<Node["attrs"]>) => {
    const ignore = omitted.get(type);
    const kept: Record<string, unknown> = Object.create(null);
    for (const [name, value] of Object.entries(attrs)) {
      if (ignore?.has(name) || value === undefined) continue;
      if (!solutions && type === "blank" && name === "answer") continue;
      if (type === "tableCell" && (name === "rowspan" || name === "colspan") && value === 1) continue;
      if (type === "blank" && name === "shape" && value === "line") continue;
      if (name === "sourceBlankId" && (type === "question" || type === "questionGroup")) {
        // IDs change on copy. A part still has to point at the same gap in the passage.
        kept[name] = blanks.get(value) ?? ["unresolved", value];
      } else if (!editing && name === "latex" && typeof value === "string" && (type === "mathInline" || type === "blockMath")) {
        const tokens = formula(value);
        size += tokens.join("").length;
        kept[name] = tokens;
      } else if (!editing && name === "label" && type === "option" && typeof value === "string") kept[name] = plain(value, false);
      else if (type === "image" || type === "imageInline") {
        if (!solutions && attrs.redraw?.svg && (name === "assetId" || name === "svgText")) continue;
        if (name === "assetId") {
          const hash = hashes.get(value);
          if (!hash && mode === "face") complete = false;
          const figure = hash ? "sha256:" + hash : "asset:" + value;
          figures.push(figure);
          kept[name] = figure;
        } else if (!solutions && name === "redraw" && value?.svg) {
          const { tikz, fontSizePt, lineScale, spacingScale, ...drawing } = value;
          kept[name] = drawing;
        } else kept[name] = value;
      } else kept[name] = value;
    }
    return Object.keys(kept).length ? ordered(kept) : undefined;
  };

  const visit = (part: Node): unknown => {
    const { type = "", attrs, marks, content, text, ...extra } = part;
    if (type === "blank" && attrs?.id) blanks.set(attrs.id, blanks.size);
    const props = attrs && attributes(type, attrs);
    const children: unknown[] = [];
    let run = "", marking = "";
    const flush = () => {
      if (!run) return;
      const value = editing ? run : plain(run, !!marking);
      if (size < 8) size += value.replace(/[^\p{L}\p{N}\p{Sm}*/^%‰°·-]/gu, "").length;
      children.push(marking ? ["text", value, marking] : value);
      run = "";
    };
    for (const child of content ?? []) {
      if (!solutions && (child.type === "questionAnswer" || child.type === "questionAnalysis")) continue;
      if (child.type === "text" && Object.keys(child).every(name => name === "text" || name === "type" || name === "marks")) {
        const next = markKey(child.marks);
        if (next !== marking) flush();
        marking = next;
        run += child.text ?? "";
        continue;
      }
      flush();
      const shape = visit(child);
      if (shape !== null) children.push(shape);
    }
    flush();
    const annotation = markKey(marks);
    const other = Object.keys(extra).length ? ordered(extra) : undefined;
    if ((type === "answerLines" || type === "answerLine") && !children.length && !props && !annotation && !text && !other) return null;
    if (!annotation && text === undefined && !other) return props ? [type, children, props] : [type, children];
    return [type, children, props, annotation, text, other];
  };
  const faceKey = JSON.stringify(visit(node));
  return { ...(complete ? { faceKey } : {}), ...(size < 8 ? { shortFace: true } : {}), figures };
}
