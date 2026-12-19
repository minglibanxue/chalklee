import type { ChalkLeeBlockNode, ChalkLeeBoxStyle, ChalkLeeDocument, ChalkLeeInlineNode, ChalkLeeQuestionContentBlock, ChalkLeeQuestionNode } from "@chalklee/format";
import { chalkLeeClassStyles } from "./blockKinds";
import { chalkLeeClassNames } from "./classLooks";
import { applyChalkLeeLayout, chalkLeeDefaultBoxKeywords, chalkLeeDocumentBoxStyle, chalkLeeLabelKind, chalkLeeLayoutFromDocument, chalkLeeLayoutNow, chalkLeeQuestionFrameStyles, normalizeChalkLeeBoxKeywords, type ChalkLeeLayout } from "./layouts";
import { createEmptyChalkLeeDocument } from "./newDocument";

/** Sample tabs are named by this, so no workspace file can be taken for one. */
export const LAYOUT_SAMPLE_PREFIX = "chalklee:layout-sample/";
export const isLayoutSamplePath = (path: string) => path.startsWith(LAYOUT_SAMPLE_PREFIX);
export const isValidLayoutSamplePath = (path: string) => /^chalklee:layout-sample\/[\da-f-]{36}$/i.test(path);

/** The fallback box on the sample paper: represents the template's default box style (`boxStyleRef`). */
export const DEFAULT_SAMPLE_BOX_LABEL = "默认";
/** The fallback box, by its name now or one an earlier sample paper gave it. */
export const isDefaultSampleBoxLabel = (label: unknown) => typeof label === "string" && [DEFAULT_SAMPLE_BOX_LABEL, "默认框", "默认盒子"].includes(label.trim());

/** Well-known framed types offered as one-click choices when adding one to a template; examples and practice are classes. */
export const CHALKLEE_STANDARD_SAMPLE_BOXES: ReadonlyArray<{ kind: string; label: string; forQuestions: boolean }> = [
  { kind: "goal", label: "学习目标", forQuestions: false },
  { kind: "knowledge", label: "知识要点", forQuestions: false },
  { kind: "note", label: "注意", forQuestions: false },
  { kind: "method", label: "方法总结", forQuestions: false }
];

/** The question on a sample paper showing a kind of question the template has besides 二类 and 三类. */
export const chalkLeeSampleKindQuestion = (category: number, createId: () => string): ChalkLeeQuestionNode => {
  const part = (type: "questionStem" | "questionAnswer", ...content: ChalkLeeInlineNode[]) => ({ type, attrs: { id: createId() }, content: [{ type: "paragraph", attrs: { id: createId() }, content }] });
  const math = (latex: string) => ({ type: "mathInline", attrs: { latex } }) as ChalkLeeInlineNode;
  return {
    type: "question", attrs: { id: createId(), number: { mode: "auto" }, category },
    content: [part("questionStem", { type: "text", text: "化简：" }, math("\\sqrt{24}-\\sqrt{6}"), { type: "text", text: "．" }), part("questionAnswer", math("\\sqrt{6}"))]
  } as ChalkLeeQuestionNode;
};

const PRESET_OR_MINE_REF = /^box\.(preset|mine)-/;

/**
 * A sample paper for designing a layout: every kind of content a layout gives a look to — headings of each level,
 * body text, the template's default box and every named box role it defines (including custom ones), choice, fill-in
 * and worked questions, answers and analyses, a question group, a table and formulas — in that layout.
 */
export function chalkLeeLayoutSampleDocument(given: ChalkLeeLayout, createId: () => string = () => `node_${crypto.randomUUID()}`): ChalkLeeDocument {
  const layout = chalkLeeLayoutNow(given);
  const base = createEmptyChalkLeeDocument("二次根式的加减", createId);
  const classes = chalkLeeClassNames(layout.styles);
  if (classes) base.appearance = { ...base.appearance, styles: classes };
  const text = (value: string): ChalkLeeInlineNode => ({ type: "text", text: value });
  const math = (latex: string): ChalkLeeInlineNode => ({ type: "mathInline", attrs: { latex } } as ChalkLeeInlineNode);
  const paragraph = (...content: Array<string | ChalkLeeInlineNode>) => ({
    type: "paragraph" as const, attrs: { id: createId() }, content: content.map(part => typeof part === "string" ? text(part) : part)
  });
  const heading = (level: number, value: string): ChalkLeeBlockNode => ({ type: "heading", attrs: { id: createId(), level }, content: [text(value)] } as ChalkLeeBlockNode);
  const box = (label: string, styleRef: string | undefined, ...content: Array<ChalkLeeQuestionContentBlock | ChalkLeeQuestionNode>): ChalkLeeBlockNode => ({
    type: "box", attrs: { id: createId(), label, ...(styleRef ? { styleRef } : {}) }, content
  });
  const region = (type: "questionAnswer" | "questionAnalysis", ...content: Array<string | ChalkLeeInlineNode>) => ({ type, attrs: { id: createId() }, content: [paragraph(...content)] });
  const question = (stem: ChalkLeeQuestionContentBlock[], ...rest: unknown[]): ChalkLeeQuestionNode => ({
    type: "question", attrs: { id: createId(), number: { mode: "auto" } },
    content: [{ type: "questionStem", attrs: { id: createId() }, content: stem }, ...rest]
  } as ChalkLeeQuestionNode);
  const ofClass = (category: number, node: ChalkLeeQuestionNode): ChalkLeeQuestionNode => ({ ...node, attrs: { ...node.attrs, category } } as ChalkLeeQuestionNode);
  const options = (...labels: Array<[string, string]>) => ({
    type: "optionGroup", attrs: { id: createId() },
    content: labels.map(([label, latex]) => ({ type: "option", attrs: { id: createId(), label }, content: [paragraph(math(latex))] }))
  });
  const cell = (...content: Array<string | ChalkLeeInlineNode>) => ({ type: "tableCell", attrs: { id: createId(), colspan: 1, rowspan: 1 }, content: [paragraph(...content)] });
  const row = (cells: ReturnType<typeof cell>[], header = false) => ({ type: "tableRow", attrs: { id: createId(), ...(header ? { repeatAsHeader: true } : {}) }, content: cells });

  const defaultRef = layout.boxStyleRef && layout.boxStyles?.[layout.boxStyleRef] ? layout.boxStyleRef : undefined;
  // Questions' looks are shown on the questions of their classes, not as framed types.
  const forQuestions = chalkLeeQuestionFrameStyles(layout);
  const namedEntries = Object.entries(layout.boxStyles ?? {}).filter(([ref, style]) => ref !== defaultRef && !forQuestions.has(ref) && Boolean(style.frame?.label?.trim()));
  const used = new Set<string>();
  const takeRole = (kind: string): [string, ChalkLeeBoxStyle] | undefined => {
    const found = namedEntries.find(([ref, style]) => !used.has(ref) && chalkLeeLabelKind(style.frame?.label) === kind);
    if (found) used.add(found[0]);
    return found;
  };
  const goalEntry = takeRole("goal");
  const knowledgeEntry = takeRole("knowledge");
  const noteEntry = takeRole("note");
  // 例题 and 练习 are questions drawn in the frames the template gives their classes, not boxes of their own.
  takeRole("example");
  takeRole("practice");
  const methodEntry = takeRole("method");
  const extraEntries = namedEntries.filter(([ref]) => !used.has(ref));

  const example = question([paragraph("计算：", math("\\sqrt{12}+\\sqrt{27}-\\sqrt{3}"), "．")],
    region("questionAnswer", math("4\\sqrt{3}")),
    region("questionAnalysis", "原式", math("=2\\sqrt{3}+3\\sqrt{3}-\\sqrt{3}=4\\sqrt{3}"), "．"));
  const variant = question([paragraph("计算：", math("\\sqrt{18}-\\sqrt{8}+\\sqrt{2}"), "．")],
    region("questionAnswer", math("2\\sqrt{2}")));
  const customQuestion = (label: string) => question(
    [paragraph("化简：", math("\\sqrt{24}-\\sqrt{6}"), "．")],
    region("questionAnswer", math("\\sqrt{6}")),
    region("questionAnalysis", `名称为“${label}”的内容用这个样式。`)
  );

  // Track exact styleRef per box node so two custom boxes never get collapsed during layout application.
  const pinnedRefs = new Map<string, string | undefined>();
  const sampleBox = (label: string, styleRef: string | undefined, ...body: Array<ChalkLeeQuestionContentBlock | ChalkLeeQuestionNode>): ChalkLeeBlockNode => {
    const node = box(label, styleRef, ...body);
    pinnedRefs.set(node.attrs.id, styleRef);
    return node;
  };

  const content: ChalkLeeBlockNode[] = [
    base.content.content[0],
    { ...paragraph("八年级数学 第十六章 二次根式"), attrs: { id: createId(), role: "subtitle" } } as ChalkLeeBlockNode,
    ...(goalEntry ? [sampleBox(goalEntry[1].frame!.label.trim(), goalEntry[0], paragraph("1．理解同类二次根式的概念．"), paragraph("2．会进行二次根式的加减运算．"))] : []),
    heading(2, "一、知识要点"),
    ...(knowledgeEntry ? [sampleBox(knowledgeEntry[1].frame!.label.trim(), knowledgeEntry[0], paragraph("化成最简二次根式后，被开方数相同的二次根式叫做同类二次根式．"),
      { type: "blockMath", attrs: { id: createId(), latex: "a\\sqrt{c}+b\\sqrt{c}=(a+b)\\sqrt{c}\\quad(c\\ge 0)" } })] : []),
    heading(3, "1．同类二次根式"),
    paragraph("二次根式加减时，先把各个二次根式化成最简二次根式，再把被开方数相同的二次根式合并．例如 ", math("\\sqrt{8}+\\sqrt{2}=2\\sqrt{2}+\\sqrt{2}=3\\sqrt{2}"), "．"),
    ...(noteEntry ? [sampleBox(noteEntry[1].frame!.label.trim(), noteEntry[0], paragraph("被开方数不同的二次根式不能合并，如 ", math("\\sqrt{2}+\\sqrt{3}"), " 不能写成 ", math("\\sqrt{5}"), "．"))] : []),
    heading(2, "二、典例精讲"),
    ofClass(2, example),
    ofClass(3, variant),
    ...chalkLeeClassStyles(layout.styles).filter(category => category > 3).map(category => chalkLeeSampleKindQuestion(category, createId)),
    ...(methodEntry ? [sampleBox(methodEntry[1].frame!.label.trim(), methodEntry[0], paragraph("一化：化成最简二次根式；二找：找出同类二次根式；三合并：合并同类二次根式．"))] : []),
    heading(2, "三、随堂练习"),
    question([paragraph("下列二次根式中，与 ", math("\\sqrt{2}"), " 是同类二次根式的是（　　）")],
      options(["A", "\\sqrt{4}"], ["B", "\\sqrt{8}"], ["C", "\\sqrt{12}"], ["D", "\\sqrt{20}"]),
      region("questionAnswer", "B"),
      region("questionAnalysis", math("\\sqrt{8}=2\\sqrt{2}"), "，被开方数是 2，与 ", math("\\sqrt{2}"), " 是同类二次根式．")),
    question([paragraph("计算：", math("\\sqrt{50}-\\sqrt{32}="), { type: "blank", attrs: { id: createId(), widthPt: 60 } } as ChalkLeeInlineNode, "．")],
      region("questionAnswer", math("\\sqrt{2}"))),
    question([paragraph("已知 ", math("a=\\sqrt{3}+1"), "，求 ", math("a^2-2a"), " 的值．"),
      { type: "answerLines", attrs: { id: createId() }, content: [{ type: "answerLine", attrs: { id: createId() } }, { type: "answerLine", attrs: { id: createId() } }] }],
      region("questionAnswer", math("2")),
      region("questionAnalysis", math("a^2-2a=(a-1)^2-1=(\\sqrt{3})^2-1=2"), "．")),
    {
      type: "questionGroup", attrs: { id: createId(), number: { mode: "auto" } },
      content: [
        { type: "questionMaterial", attrs: { id: createId() }, content: [paragraph("一个长方形的长为 ", math("\\sqrt{12}"), " cm，宽为 ", math("\\sqrt{3}"), " cm．")] },
        { type: "subQuestionList", attrs: { id: createId() }, content: [
          question([paragraph("它的周长是________cm；")], region("questionAnswer", math("6\\sqrt{3}"))),
          question([paragraph("它的面积是________", math("\\text{cm}^2"), "．")], region("questionAnswer", "6"))
        ] }
      ]
    } as ChalkLeeBlockNode,
    ...extraEntries.map(([ref, style]) => {
      const label = style.frame!.label.trim();
      const questionBox = Boolean(style.frame?.numbered || style.breakInside === "avoid");
      return sampleBox(label, ref, questionBox
        ? customQuestion(label)
        : paragraph(`这里是“${label}”的示例内容。`));
    }),
    sampleBox(DEFAULT_SAMPLE_BOX_LABEL, defaultRef, paragraph("没有对应样式的知识都用这里的样式，例如下表中哪些二次根式能与 ", math("\\sqrt{3}"), " 合并？")),
    {
      type: "table", attrs: { id: createId() },
      content: [
        row([cell("二次根式"), cell("化简结果"), cell("能否与 ", math("\\sqrt{3}"), " 合并")], true),
        row([cell(math("\\sqrt{12}")), cell(math("2\\sqrt{3}")), cell("能")]),
        row([cell(math("\\sqrt{18}")), cell(math("3\\sqrt{2}")), cell("不能")])
      ]
    } as ChalkLeeBlockNode,
    paragraph()
  ];
  const applied = applyChalkLeeLayout({ ...base, content: { type: "doc", content } }, layout);
  for (const node of applied.content.content) {
    if (node.type !== "box" || !pinnedRefs.has(node.attrs.id)) continue;
    const pinned = pinnedRefs.get(node.attrs.id);
    if (pinned) node.attrs.styleRef = pinned;
    else delete node.attrs.styleRef;
  }
  return applied;
}

/** The words each framed block on a sample paper is for, by its id, where the template says them. */
export function chalkLeeSampleBoxKeywords(sampleDocument: ChalkLeeDocument, layout: ChalkLeeLayout): Record<string, string[]> {
  const styles = chalkLeeLayoutNow(layout).boxStyles ?? {};
  const result: Record<string, string[]> = {};
  for (const node of sampleDocument.content.content) {
    if (node.type !== "box" || isDefaultSampleBoxLabel(node.attrs.label)) continue;
    const words = node.attrs.styleRef ? styles[node.attrs.styleRef]?.appliesTo : undefined;
    if (words) result[node.attrs.id] = normalizeChalkLeeBoxKeywords(words);
  }
  return result;
}

/**
 * Extracts a template from its sample paper: every sample box maps its current style back onto its role title (and
 * 默认盒子 becomes `boxStyleRef`), dropping stale unreferenced styles so restyling, adding or deleting a box type in
 * the sample always takes effect when the template is applied to real documents.
 */
export function chalkLeeLayoutFromSampleDocument(
  document: ChalkLeeDocument,
  name: string,
  { keepBody = false, boxKeywordsById }: { keepBody?: boolean; boxKeywordsById?: Readonly<Record<string, readonly string[]>> } = {}
): ChalkLeeLayout {
  const base = chalkLeeLayoutFromDocument(document, name, { keepBody });
  const sampleBoxes = document.content.content.filter((node): node is Extract<ChalkLeeBlockNode, { type: "box" }> => node.type === "box");
  if (!sampleBoxes.length) return base;

  const sourceStyles = document.appearance.boxStyles ?? {};
  const nextStyles: Record<string, ChalkLeeBoxStyle> = {};
  let nextDefaultRef: string | undefined;

  const uniqueKey = (preferred: string) => {
    let key = preferred;
    for (let index = 2; nextStyles[key]; index++) key = `${preferred}-${index}`;
    return key;
  };
  const roleKey = (label: string) => {
    const kind = chalkLeeLabelKind(label);
    return kind ? `box.${kind}` : "box.custom";
  };

  // First: the fallback default box sets boxStyleRef with an empty frame.label.
  const defaultBox = sampleBoxes.find(node => isDefaultSampleBoxLabel(node.attrs.label));
  if (defaultBox) {
    const ref = typeof defaultBox.attrs.styleRef === "string" ? defaultBox.attrs.styleRef : undefined;
    const raw = ref ? sourceStyles[ref] : document.appearance.defaults.boxStyleRef ? sourceStyles[document.appearance.defaults.boxStyleRef] : undefined;
    if (raw) {
      const style = structuredClone(raw);
      delete style.basedOn;
      style.frame = { ...(style.frame ?? { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain" }), label: "" };
      const key = uniqueKey(ref && !PRESET_OR_MINE_REF.test(ref) ? ref : "box.default");
      nextStyles[key] = style;
      nextDefaultRef = key;
    }
  }

  // Second: every named role box binds its current style to its own title, and the words it is for.
  const claimedKinds = new Set<string>();
  for (const node of sampleBoxes) {
    if (isDefaultSampleBoxLabel(node.attrs.label)) continue;
    const label = (typeof node.attrs.label === "string" ? node.attrs.label : "").trim();
    if (!label) continue;
    const ref = typeof node.attrs.styleRef === "string" ? node.attrs.styleRef : undefined;
    const style = structuredClone(chalkLeeDocumentBoxStyle(document.appearance, ref));
    style.frame = { ...(style.frame ?? { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain" }), label };
    delete style.basedOn;
    const preferred = ref && !PRESET_OR_MINE_REF.test(ref) && !nextStyles[ref] ? ref : roleKey(label);
    const key = uniqueKey(preferred);
    nextStyles[key] = style;
    const kind = chalkLeeLabelKind(label);
    const firstOfKind = Boolean(kind && !claimedKinds.has(kind));
    if (kind) claimedKinds.add(kind);
    if (boxKeywordsById && Object.prototype.hasOwnProperty.call(boxKeywordsById, node.attrs.id)) {
      const custom = normalizeChalkLeeBoxKeywords(boxKeywordsById[node.attrs.id]);
      const defaults = chalkLeeDefaultBoxKeywords(label, firstOfKind);
      if (JSON.stringify(custom) !== JSON.stringify(defaults)) style.appliesTo = custom;
      else delete style.appliesTo;
    }
  }

  // Third: the frames the classes of questions are drawn in (例题框), kept under the names the classes give them.
  let styles = base.styles;
  for (const [kind, set] of Object.entries(styles?.categories ?? {})) {
    const ref = set?.boxStyleRef;
    if (!ref) continue;
    const raw = sourceStyles[ref];
    const named = kind === "2" ? "box.example" : kind === "3" ? "box.practice" : `box.class-${kind}`;
    const key = raw ? nextStyles[ref] && JSON.stringify(nextStyles[ref]) === JSON.stringify(raw) ? ref : uniqueKey(PRESET_OR_MINE_REF.test(ref) ? named : ref) : null;
    if (key && raw) nextStyles[key] = structuredClone(raw);
    const { boxStyleRef: _ref, ...rest } = set;
    styles = { ...styles!, categories: { ...styles!.categories, [kind]: key ? { ...rest, boxStyleRef: key } : rest } };
  }

  const { boxStyles: _oldStyles, boxStyleRef: _oldDefault, styles: _oldTable, ...rest } = base;
  return {
    ...rest,
    ...(styles ? { styles } : {}),
    ...(Object.keys(nextStyles).length ? { boxStyles: nextStyles } : {}),
    ...(nextDefaultRef ? { boxStyleRef: nextDefaultRef } : {})
  };
}
