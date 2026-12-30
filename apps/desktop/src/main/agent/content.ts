import { regenerateImportIds } from "../../shared/conversion/importDocument";
import { Type } from "typebox";
import { CHALKLEE_DIFFICULTIES, isChalkLeeDifficulty, type ChalkLeeBlockNode, type ChalkLeeQuestionMaterialNode } from "@chalklee/format";
import { QUESTION_DIFFICULTY_GUIDE } from "../../shared/questionBank/search";
import { QUESTION_TYPE_MAX_LENGTH } from "../../shared/questionBank/questionTypes";
import { expandPdfImportBlocks } from "../conversion/pdfReply";
import { chalkLeeStartColumn } from "../../shared/document/columnStart";
import { isSubquestionColumns } from "../../shared/document/subquestionColumns";
import { AGENT_OPTION_LAYOUTS, agentGraphicNode } from "../../shared/agent/editing";

/** Concise block format shared with conversion fragments, documented for the model. */
export const AGENT_CONTENT_FORMAT = '每个块是对象：段落 {"type":"paragraph","text":"文字 $x^2$"}；标题 {"type":"heading","level":1,"text":"一、选择题"}；段落和标题可加 "role" 标明用途（小写英文，如 subtitle 副标题、byline 作者与日期、lead 导语、key 重点句、note 说明、quote 引文），CSS 用 [data-role="subtitle"] 按用途设计样式；表格 {"type":"table","rows":[["甲","乙"],["1","2"]],"widths":[1,3],"header":true}，widths 可省略，省略时按内容自动分配列宽，给出时依次是各列的相对宽度，留空书写的列要给足；第一行是列标题时写 "header":true，表格跨页时续页重复这一行；几项要对齐排成几列而不要表格线时（如 ①②③④ 两两一行）写 "borderless":true；独立公式在段落中写单行 $$...$$。题目 {"type":"question","stem":["题干"],"options":[{"label":"A","content":["选项"]}],"optionLayout":"auto|inline|one-column|two-column|four-column","answer":["B"],"analysis":["解析"],"given":false,"score":5,"difficulty":"easy|fairly-easy|medium|hard|very-hard","typeName":"实验探究题","tags":["知识点"]}，' + QUESTION_DIFFICULTY_GUIDE + '；typeName 是老师看到的题型名称，省略时按所在大题标题和题目结构自动确定，选择题写明“单选题”或“多选题”，判断题、作文等从结构看不出时也要写，单独出的题（如相似题）沿用原题的题型，改变题型时写新的题型；你写的 answer、analysis 在文档中标为“答案（AI）”，老师核对后去掉；它们是老师给出、原稿印的或原样搬来的时写 "given":true。number 省略时自动编号，"" 表示不编号，"3" 表示固定题号。题组 {"type":"questionGroup","material":["材料"],"questions":[小题…]}。小问之间的补充题干在 questions 中按原顺序写 {"type":"questionMaterial","body":["新的条件"]}，不占小题号，body 写法同 stem。小题短、要等宽对齐排成几栏时（如计算题 (1)(2) 一行、(3)(4) 一行）写 "columns":2（2–4），材料是“计算：”这样的短话、要和第一行小题同行时加 "besideStem":true；阅读、完形等题组的小题要接着全卷编号时（文章本身不编号，小题如 33–36），题组写 "number":"continue"，不要给题组设 ""，也不要手写小题题号。框（讲义中带标题和边框的知识卡片，如学习目标、定义、注意、方法总结）{"type":"box","label":"定义","style":"box.definition","body":["段落",{"type":"table","rows":[…]}]}，body 写法同 stem，只放段落、公式、表格、图片和图形，不放标题；要框住几道题（随堂练习、变式训练），先插入题目，再用 content_update 的 wrap 把它们放进框，或用 position:{after:框里某一行的 id} 把题目插进框；style 是 document_style_read 返回的框样式名，省略时用文档默认框样式，label 省略时用样式自带的标题。stem/options.content/answer/analysis/material 为数组，字符串按换行分段，$...$ 为可编辑公式，<b>粗体</b>、<i>斜体</i>、<u>下划线</u>、<wave>波浪线</wave>、<dot>加点的字</dot>（不能写其他 HTML 标签），连续下划线 ____ 为填空；讲解和知识梳理里挖的空写 <blank>定义域</blank>，教师版在横线上印出答案，学生版空着（题目的空仍写 ____，答案写在 answer）。图片 {"type":"image","attachment":1,"crop":[x,y,宽,高],"alt":"题图"} 取对话中附带的第 1 张图片，{"type":"image","path":"期中.pdf","page":2,"crop":[…]} 取工作区 PDF 原稿第 2 页，或 {"type":"image","path":"素材/图1.png"} 取 PNG／JPG 图片文件（工作区中的；外部 AI 应用也可用本机绝对路径）；crop 按原图 0–1000 计算，只圈插图本身并留少量白边，省略则用整张；可单独成块，也可放进 stem、options.content、answer、analysis、material 数组。分页符 {"type":"pageBreak"}：其后的内容从新的一页开始，打印时不显示；整份文档分栏时可写 {"type":"pageBreak","column":2}，其后的内容从本页第 2 栏（两栏即右栏）开始，前面增减内容时不受影响，不要用留白或空段落把内容挤到右栏。分割线 {"type":"divider"}：横贯正文的一条细线，用来分隔正文中的不同部分，只放在正文中。留白横线 {"type":"answerLines","count":8}：留给学生书写的横线，如书面表达；加 "style":"blank" 为不画线的空白，如解答题演算的地方；count 为行数（1–40），放在题目 stem 数组的末尾。只想在题目下方多留些空，用 question_update 的 attrs.roomCm。图形 {"type":"graphic","svg":"<svg viewBox=…>…</svg>","printSvg":"…","widthPercent":60,"caption":"图注"}：封面、标题横幅、知识结构图、示意图、题目配图（几何图、函数图象、统计图）和分步动画讲解，用一张完整的 SVG 画出，根元素要有 viewBox，按 widthPercent（正文宽度的 10–100%，默认 100）缩放；正文和不分栏的框里的图形写 "beside":"right"（或 left）放在后面文字的旁边，如讲解旁或方法框里步骤旁的函数图象，放在要并排的那几段之前，宽度一般 30–45；可以用 SVG 自带的动画（animate、animateTransform、animateMotion、set 或 SVG 内的 CSS 动画），屏幕上播放，打印、PDF 和 Word 用 printSvg（如动画的最后一帧），没有时用动画开始前的样子；不能有脚本、事件、foreignObject、网址或文件引用，图片写成 data:image/…；可单独成块，也可放进 stem、options.content、answer、analysis、material、body 数组。';
/** A question's difficulty in tool parameters, from easiest to hardest. */
export const AGENT_DIFFICULTY = Type.Union(CHALKLEE_DIFFICULTIES.map(value => Type.Literal(value)));
/** A difficulty to search by; unset finds questions without one. */
export const AGENT_DIFFICULTY_FILTER = Type.Union([...CHALKLEE_DIFFICULTIES, "unset" as const].map(value => Type.Literal(value)));

/** A graphic written concisely, anywhere in the blocks, becomes its node. */
function agentGraphics(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(agentGraphics);
  if (!value || typeof value !== "object") return value;
  const item = value as Record<string, any>;
  return item.type === "graphic" ? agentGraphicNode(item) : Object.fromEntries(Object.entries(item).map(([key, child]) => [key, agentGraphics(child)]));
}

/** Expand the concise format into validated-shape ChalkLee nodes with fresh ids. */
type Insertable = ChalkLeeBlockNode | ChalkLeeQuestionMaterialNode;

export function agentContentBlocks(blocks: unknown[]): ChalkLeeBlockNode[];
export function agentContentBlocks(blocks: unknown[], mode: "insert"): Insertable[];
export function agentContentBlocks(blocks: unknown[], mode?: "insert"): Insertable[] {
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > 200) throw new Error("每次插入 1–200 个内容块。");
  const prepared = blocks.map(block => {
    if (!block || typeof block !== "object" || Array.isArray(block)) throw new Error("内容块必须是对象。");
    const value = agentGraphics(block) as Record<string, any>;
    // A picture arrives here already resolved from its source into the paper's own image node.
    const picture = value.type === "image" && typeof value.attrs?.assetId === "string";
    if (value.type === "image" && !picture) throw new Error("图片需要来源：attachment 为对话中的图片编号，path 与 page 为工作区 PDF 原稿的页码，或 path 为 PNG／JPG 图片文件；可加 crop 裁取。");
    if (!picture && value.type !== "graphic" && (value.attrs || value.ref)) throw new Error("请使用简洁格式（type、text、stem、options 等字段），不要传入 attrs 或 ref。");
    if (value.type === "questionMaterial") {
      if (mode !== "insert") throw new Error("补充题干只能放在题组的小题列表里。");
      if (!Array.isArray(value.body) || !value.body.length) throw new Error("请用 body 提供补充题干的内容。");
      return value;
    }
    if (!["paragraph", "heading", "table", "question", "questionGroup", "image", "graphic", "box", "pageBreak", "divider"].includes(value.type)) throw new Error(`不支持的内容类型：${String(value.type)}。可用 paragraph、heading、table、image、graphic、box、question、questionGroup、pageBreak、divider。`);
    const layouts = [value, ...(Array.isArray(value.questions) ? value.questions : [])].map((item: any) => item?.optionLayout).filter(layout => layout !== undefined);
    if (layouts.some(layout => !(AGENT_OPTION_LAYOUTS as readonly unknown[]).includes(layout))) throw new Error("optionLayout 只能是 auto、inline、one-column、two-column 或 four-column。");
    if (value.column !== undefined && (value.type !== "pageBreak" || chalkLeeStartColumn(value.column) === null)) throw new Error("column 只用于 pageBreak，写其后的内容从第几栏开始，如 2。");
    // A missing type denotes a question. Supplementary passages carry an explicit type.
    return value.type === "questionGroup" && Array.isArray(value.questions) ? { ...value, questions: value.questions.map((child: any) => ({ type: "question", ...child })) } : value;
  });
  // Page breaks and dividers carry nothing to expand; the rest keep one node per block.
  const bare = (block: Record<string, any>) => block.type === "pageBreak" || block.type === "divider";
  // Underscores are blanks, as the format promises and as typing makes them.
  const flowing = expandPdfImportBlocks(prepared.filter(block => !bare(block)), [], { unlabeledBlanks: true }) as any[];
  const expanded = prepared.map(block => bare(block) ? { type: block.type, attrs: block.column === undefined ? {} : { column: block.column } } : flowing.shift());
  const finish = (node: any, source: Record<string, any>) => {
    if (node.type !== "question" && node.type !== "questionGroup") return;
    // The expander, shared with conversion, says how each question is answered in `kind`; a ChalkLee question's type is its typeName.
    delete node.attrs.kind;
    if (source.number === undefined || source.number === null) node.attrs.number = { mode: "auto" };
    // A reading passage whose questions run on from the paper's numbers.
    if (node.type === "questionGroup" && source.number === "continue") node.attrs.number = { mode: "continue" };
    if (isChalkLeeDifficulty(source.difficulty)) node.attrs.difficulty = source.difficulty;
    const typeName = typeof source.typeName === "string" ? source.typeName.trim().slice(0, QUESTION_TYPE_MAX_LENGTH) : "";
    if (typeName) node.attrs.typeName = typeName;
    if (Array.isArray(source.tags)) node.attrs.tags = source.tags.filter((tag: unknown) => typeof tag === "string" && tag.trim()).map((tag: string) => tag.trim().slice(0, 200)).slice(0, 100);
    // Answers and analyses in new content are the agent's own unless it says they are the teacher's or the original's.
    if (source.given !== true) for (const region of node.content) if (region.type === "questionAnswer" || region.type === "questionAnalysis") region.attrs = { ...region.attrs, origin: "ai" };
    const body = node.type === "question" ? "questionStem" : "questionMaterial";
    if (!node.content.some((region: any) => region.type === body)) node.content.unshift({ type: body, content: [{ type: "paragraph", content: [] }] });
    if (node.type === "questionGroup") {
      const list = node.content.find((region: any) => region.type === "subQuestionList");
      if (!list?.content.some((child: any) => child.type === "question")) throw new Error("题组需要至少一道小题（questions）。");
      if (isSubquestionColumns(source.columns) && source.columns > 1) list.attrs = { ...list.attrs, columns: source.columns, ...(source.besideStem === true ? { besideStem: true } : {}) };
      list.content.forEach((child: any, index: number) => finish(child, { ...(source.given === true ? { given: true } : {}), ...source.questions?.[index] }));
    }
  };
  expanded.forEach((node, index) => finish(node, prepared[index]));
  return regenerateImportIds(expanded) as Insertable[];
}
