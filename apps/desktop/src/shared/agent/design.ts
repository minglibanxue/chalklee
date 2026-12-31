import { chalkLeeDesignNumberRules, chalkLeeParagraphLook, CHALKLEE_PAGE_DECORATION_LIMIT, CHALKLEE_RUNNING_SLOTS, chalkLeePageSize, isChineseFontFamily, chalkLeeRunningTextFromEditing, validateChalkLeeBoxStyleCss, validateChalkLeeDesign } from "@chalklee/format";
import type { ChalkLeeBoxStyle, ChalkLeeCitationStyle, ChalkLeeTableStyle, ChalkLeeCover, ChalkLeeCoverStyle, ChalkLeeDifficultyStyle, ChalkLeeDocument, ChalkLeeHeaderFooter, ChalkLeeHeadingNumbering, ChalkLeePageAppearance, ChalkLeeQuestionNumbering, ChalkLeePageDecoration, ChalkLeeQuestionStyle, ChalkLeeRunningLine, ChalkLeeRunningLineStyle, ChalkLeeTableOfContents, ChalkLeeTableOfContentsStyle } from "@chalklee/format";
import { CHALKLEE_BOX_PRESETS } from "../document/boxPresets";
import { documentNote } from "../document/note";
import { chalkLeeCitationStyleSettled, questionCitation } from "../document/citation";
import type { ChalkLeeAnswerBracketChoice } from "../document/answerBracket";
import { chalkLeeSolutionLabelsSettled, chalkLeeUnsetSolutionLabels, type ChalkLeeSolutionLabelWordsPatch } from "../document/solutionLabels";
import { isQuestionRegion } from "../questionBank/regions";
import { QUESTION_SUBJECTS, questionSubjectOf } from "../questionBank/search";
import { CHALKLEE_COVER_PRESETS, CHALKLEE_QUESTION_NUMBERING_PRESETS, CHALKLEE_RUNNING_PRESETS, CHALKLEE_TOC_PRESETS, chalkLeeCoverPresetByName, chalkLeeQuestionNumberingPresetByName, chalkLeeRunningPresetByName, chalkLeeTocPresetByName } from "../document/paperPresets";
import { applyChalkLeeLayout, type ChalkLeeLayout } from "../document/layouts";
import { CHALKLEE_BUILTIN_LAYOUTS, chalkLeeLayoutNameNow } from "../document/builtinLayouts";
import { chalkLeeDecorationPresetOf } from "../document/decorationPresets";
import { isChalkLeePagePicture } from "../document/pagePictures";
import { chalkLeeWithSvgRootAttribute } from "../document/pageDrawings";
import { chalkLeeWithTitleAcross } from "../document/titleAcross";
import { chalkLeePaperNamed, chalkLeePaperSize } from "../document/papers";
import { chalkLeeBlockTextWith } from "../document/blockText";
import { chalkLeeIsRenamedRole, chalkLeeStyleKeyLabel, chalkLeeStyleTableWith, chalkLeeStyleTableWithOrdinary, chalkLeeWithIndentPoints, type ChalkLeeStylePatch } from "../document/styleEdits";
import { chalkLeeKindName, chalkLeeKindsOfQuestion, normalizeChalkLeeBoxKeywords } from "../document/blockKinds";
import { chalkLeeUsedClasses } from "../document/classLooks";
import type { AgentOptionLayout } from "./editing";
import {
  freeAgentHeadings, setAgentBlockKindStyles, setAgentClassLook, setAgentDecorations, setAgentHeadingLook, setAgentHeadingNumbering, setAgentOptionLayout, setAgentSolutionLook, withoutAgentQuestionKind,
  type AgentDecorationPatch, type AgentHeadingLook, freeAgentNumberColour, setAgentNumberLook, setAgentSubNumberLook, type AgentSubNumberLook, setAgentTableStyle, type AgentTableStyle
} from "./looks";
import { CHALKLEE_PALETTES, chalkLeeDocumentInPalette, chalkLeeDocumentPalette, chalkLeeLookHasColours, chalkLeePaletteNamed, chalkLeeShippedInPalette, type ChalkLeePalette } from "../document/palettes";
import {
  chalkLeeHasPageDecoration, chalkLeePageWithSealRoom, isChalkLeeSeal, isChalkLeeWatermark, chalkLeePaperMarksRedrawn, chalkLeeWatermarkOf, chalkLeeWithPaperMarks, chalkLeeWithSeal, chalkLeeWithWatermark,
  type ChalkLeeSeal, type ChalkLeeWatermark
} from "../document/paperMarks";
/** What ChalkLee AI may change of a watermark: a picture is chosen by the teacher. */
export type ChalkLeeWatermarkPatch = Partial<Pick<ChalkLeeWatermark, "text" | "x" | "y" | "size" | "angle" | "opacity" | "color" | "pages" | "tile" | "gap">>;
import { chalkLeeDocumentFontFamilies, parseChalkLeeChineseFontChoice, parseChalkLeeLatinFontChoice } from "../document/bodyFonts";
import { chalkLeeDifficultyStyleSettled } from "../document/printedDifficulty";
import { alignAgentBlocks } from "./documentEditing";
import { chalkLeeWithoutRootProperty } from "@chalklee/format";
import {
  chalkLeeCategoryFromText, chalkLeeCategoryName, chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, chalkLeeCategoryRelabeled, chalkLeeCategoryStyleKey, chalkLeeStyleTableIsEmpty, chalkLeeStyleTableIssues, chalkLeeStyleTableWithStrong,
  isChalkLeeNumberedCategory, isChalkLeeStyleKey,
  type ChalkLeeCategoryNumbering, type ChalkLeeParagraphLook, type ChalkLeeQuestionNumberWords, type ChalkLeeStrongLook, type ChalkLeeStyleTable
} from "@chalklee/format";

export type AgentBodyPatch = {
  /** Chinese body face (e.g. "宋体", "楷体", "仿宋", "黑体", "微软雅黑", a local font name), or null for default. */
  chineseFont?: string | null;
  /** Latin body face (e.g. "Times New Roman", "Computer Modern", a local font name), or null for default. */
  latinFont?: string | null;
  fontSizePt?: number;
  lineHeight?: number;
  paragraphSpaceAfterPt?: number;
  color?: string;
};

/** A drawing as ChalkLee AI writes it: named, and with the side a book's even pages have in the same one. */
export type AgentPageDrawing = ChalkLeePageDecoration & { name?: string; evenSvg?: string };
function agentPageDrawing({ name, evenSvg, ...drawing }: AgentPageDrawing): ChalkLeePageDecoration[] {
  const called = (svg: string) => name?.trim() ? chalkLeeWithSvgRootAttribute(svg, "aria-label", name.trim()) : svg;
  if (!evenSvg) return [{ ...drawing, svg: called(drawing.svg) }];
  return [{ ...drawing, pages: "odd", svg: called(drawing.svg) }, { ...drawing, pages: "even", svg: called(evenSvg) }];
}

export type AgentDesignPatch = {
  design?: { css: string; name?: string } | null;
  /** Small changes to the current CSS: each `find` must occur exactly once. */
  cssEdits?: Array<{ find: string; replace: string }>;
  /** Rules added after the current CSS, so they win over earlier ones. */
  appendCss?: string;
  /** `size` also takes a paper by name that the format keeps by its size: B4, 8开, 大16开. */
  page?: { size?: ChalkLeePageAppearance["size"] | string; columnRule?: ChalkLeePageAppearance["columnRule"] | null } & Partial<Pick<ChalkLeePageAppearance, "orientation" | "widthPt" | "heightPt" | "columnCount" | "columnGapPt" | "titleAcrossColumns" | "printBackground" | "differentOddEven">> & { marginsPt?: Partial<ChalkLeePageAppearance["marginsPt"]> };
  /** Document-wide body text appearance (matches “样式 › 正文”), kept in templates and Word export. */
  body?: AgentBodyPatch;
  /** Year, grade, note and citation as in document properties; a null year or grade returns to what the paper names itself, a null note or citation removes it. */
  metadata?: { year?: number | "" | null; grade?: number | "" | null; region?: string | null; subject?: string | null; note?: string | null; citation?: string | null };
  /** True keeps the questions' citations but leaves them off the paper; false shows them again. */
  hideCitations?: boolean;
  /** How the citations are printed: their look and colour; null for the standard （…）. */
  citationStyle?: ChalkLeeCitationStyle | null;
  /** Where the bracket choice and 判断 questions are answered in is printed: `stem`, where each stem has it. */
  answerBracket?: ChalkLeeAnswerBracketChoice;
  /** The room inside those brackets in characters; null for as wide as each is written. */
  answerBracketWidth?: number | null;
  /** The teacher's answers printed in the brackets and on the lines, in their colour; null for under the questions. */
  answersInStem?: { color?: string | null; fontWeight?: "normal" | "bold" } | null;
  /** Where a group's answers and analyses are printed: under each subquestion, or `together` after the group. */
  subquestionSolutions?: "each" | "together";
  /** Ruled lines or blank room under worked questions on a student's paper; null to follow the paper. */
  answerSpaceStyle?: "lines" | "blank" | null;
  /** Less or more of that room than the paper reckons; `normal` for as reckoned. */
  answerSpaceAmount?: "less" | "normal" | "more";
  /** How the tables are drawn: their look, colour and header; null for the standard thin grid. */
  tableStyle?: AgentTableStyle | null;
  /** What answers and analyses are marked with; null for one of them is 答案 or 解析 again. */
  solutionLabels?: { answer?: string | null; analysis?: string | null; place?: "number" | "close" | "words"; words?: ChalkLeeSolutionLabelWordsPatch | null } | null;
  /** 加粗的字: their face, colour, ground and weight; a field given null is taken off, null for all of them. */
  strongStyle?: { [K in keyof ChalkLeeStrongLook]?: ChalkLeeStrongLook[K] | null } | null;
  /** Letters and figures of formulas in the face of the words around them, or in the formulas' `own`. */
  mathFont?: "text" | "own";
  mathLine?: "text" | "own";
  /** Where the paper's pictures, and its tables narrower than the line, stand: all of them now and those put in later. */
  pictureAlign?: "left" | "center" | "right";
  tableAlign?: "left" | "center" | "right";
  /** True prints each question's difficulty after its number as ★; false stops. */
  showDifficulty?: boolean;
  /** How the difficulty is printed: its look and colour; null for the standard ★. */
  difficultyStyle?: ChalkLeeDifficultyStyle | null;
  /** Box styles by name; text names a preset; null removes one no box uses. */
  boxStyles?: Record<string, ChalkLeeBoxStyle | string | null>;
  /** Question styles by name, for spacing and page breaks; null removes one no question uses. */
  questionStyles?: Record<string, ChalkLeeQuestionStyle | null>;
  /**
   * The looks of kinds of paragraph, as 排版 sets them: body, h1…h6, role.note, q.stem…, q.2, q.2.answer. A field given
   * null is taken off; a kind given null goes back to its default look (a special paragraph keeps a name of its own).
   */
  paragraphStyles?: Record<string, ({ [K in keyof ChalkLeeParagraphLook]?: ChalkLeeParagraphLook[K] | null } & { name?: string | null }) | null>;
  /**
   * The kinds of question by their place in the styles ("2" 例题): what each prints before its numbers, how, in what colours, and the frame drawn
   * around each of its questions — a box style's name, a preset's name or a style of its own. null takes the kind's
   * own settings off.
   */
  classes?: Record<string, AgentClassPatch | null>;
  /** The style of boxes without their own; null returns to the app's plain frame. */
  boxStyleRef?: string | null;
  /** The whole header and footer; null returns to the plain page-count footer, {} shows none. A line's style may name a preset. */
  headerFooter?: AgentHeaderFooter | null;
  headingNumbering?: ChalkLeeHeadingNumbering | null;
  /** Every question number of the document; text names a preset, null returns to the standard bold "1.". */
  questionNumbering?: (Omit<ChalkLeeQuestionNumbering, "slotPt" | "subLook" | "subColor" | "subFrame" | "subGapPt"> & {
    subLook?: AgentSubNumberLook; subColor?: string | null;
    slotPt?: number | null; subFrame?: ChalkLeeQuestionNumbering["subFrame"] | null; subGapPt?: number | null;
  }) | string | null;
  /** The whole cover; {} is the standard one, null removes it. Its style may name a preset. */
  cover?: (Omit<ChalkLeeCover, "style"> & { style?: ChalkLeeCoverStyle | string }) | null;
  /** The whole contents; {} is the standard one, null removes it. Its style may name a preset. */
  tableOfContents?: (Omit<ChalkLeeTableOfContents, "style"> & { style?: ChalkLeeTableOfContentsStyle | string }) | null;
  /** Every drawing on the page itself, replacing the current ones; null or [] removes them. */
  pageDecorations?: AgentPageDrawing[] | null;
  /** Temporarily hide decorative drawings, preserving the seal and watermark. */
  hidePageDecorations?: boolean;
  /** 密封线 in the left margin: on or off, or on as described; what is not described stays. */
  sealLine?: boolean | Partial<ChalkLeeSeal>;
  /** Words drawn faintly over the body; "" for none. An object changes the watermark's words, place, size, angle, depth, colour or pages. */
  watermark?: string | ChalkLeeWatermarkPatch;
  /** The look in other colours: a palette's name or #RRGGBB; null is the template's own. Applied after `layout`, before the rest. */
  palette?: string | null;
  /** 标题's styles by name: one for every level, or each level's own (h2 标题 1) with its colour. */
  headingLook?: AgentHeadingLook;
  /** 答案解析's style by name, for the whole document; a kind of question's own is in `classes`. */
  solutionLook?: string;
  /** 装饰 by name: a built-in one put on, changed or taken off, or the teacher's 图片1 moved, resized or taken off. */
  decorations?: Record<string, AgentDecorationPatch>;
  /** 选项排列 of every question; one kind's is in `classes`, one question's in `question_update`. */
  optionLayout?: AgentOptionLayout;
  /** The style each kind of 知识 or 正文 (方法, 学习目标) is in, all its blocks but those with a look of their own. */
  kinds?: Record<string, string>;
  /** Another layout as a whole, applied before the other changes. */
  layout?: ChalkLeeLayout;
  /** The template the document is in, in its colours, whose 一类, 二类, 三类 a kind of question may take, and whose contents look a contents page added takes. */
  template?: ChalkLeeLayout;
  /** The template the document is in, when `layout` replaces it: what it set and is still so goes (see `chalkLeeLayoutAppliedBody`). */
  previousLayout?: ChalkLeeLayout;
};

export type AgentClassPatch = {
  /** What the kind is called. */
  name?: string;
  /** Drawn as one of the template's classes: 一类, 二类, 三类; the other fields are written over it. */
  look?: string;
  /** Its own 答案解析 style by name; null follows the document. */
  solutionLook?: string | null;
  optionLayout?: AgentOptionLayout;
  /** In a template, the names of the kinds that take this look. */
  appliesTo?: string[];
  /** Takes the kind off the document: its questions are 普通题 again. */
  remove?: boolean;
  label?: string | null;
  numberStyle?: ChalkLeeCategoryNumbering["numberStyle"] | null;
  brackets?: boolean | null;
  /** `document`: drawn again as the document's own CSS drew it. */
  numberLook?: ChalkLeeCategoryNumbering["numberLook"] | "document" | null;
  color?: string | null;
  labelColor?: string | null;
  frame?: string | ChalkLeeBoxStyle | null;
  spaceBeforePt?: number | null;
  /** How its numbers are written; a field given null is taken off. */
  numberWords?: { [K in keyof ChalkLeeQuestionNumberWords]?: ChalkLeeQuestionNumberWords[K] | null } | null;
  /** The ground behind its answers and analyses, over their look's. */
  solutionFill?: string | null;
  solutionSpacePt?: number | null;
  /** `asked`: the question's ground lies behind its stem and options alone. */
  groundScope?: "asked" | null;
};

export const AGENT_DESIGN_GUIDE = {
  settingsFirst: "先用设置，再写 CSS。老师要能在排版面板上看到、改动、去掉你做的每一处，所以面板上有的一律写成设置：字体、字号、加粗、颜色、行距、段前段后、对齐、缩进、底色、边框、圆角写 paragraphStyles；“第一讲”“一、”这块编号的字写 paragraphStyles 里标题的 number；某种题整道的底色写 paragraphStyles 的 q.N（如 q.2 的 background，配 paddingPt），只铺题干和选项时 classes 的 groundScope 写 asked；题号样子和外框写 classes；表格的线、颜色、表头底色和线粗写 tableStyle；题号的字体字号写 classes 的 numberWords，题号栏多宽、小题是否与题干对齐写 questionNumbering 的 slotPt、subIndent；加粗的重点词用什么字体、颜色和底色写 strongStyle；“解析”改成“解：”、标签放到题号下方、文字紧跟标签写 solutionLabels，某种题答案解析的底色、与题目隔多远写 classes 的 solutionFill、solutionSpacePt；小题号的粗细和颜色写 questionNumbering 的 subFontWeight、subColor，小题外框和间距写 subFrame、subGapPt；框的内边距、与上下文的距离、框里的字是否与正文对齐写 boxStyles 的 paddingPt、spaceBeforePt、spaceAfterPt、textFlush；公式的字母数字跟正文同字体写 mathFont；表格的格内留白、不画外框、表头文字的字体和颜色、格内文字居中写 tableStyle；页码章（圆、双圈、椭圆）写页眉页脚的 pageNumber，不要自己画圆；小题分几栏写 subquestionColumns。CSS 只画设置里没有的图形和装饰：圆环、箭头、角标、色带、特别的标签形状。CSS 里不要再写同一处已有设置的属性，也不要靠 !important 压过设置。你画的标题、答案解析、题号和表格样子会以“本文档”列在面板的样式里，老师换走后还能换回来；要换回时按 document_style_read 的 designedLooks 写名称（headingLook、solutionLook 写“本文档”，numberLook、tableStyle.look 写 document）。",
  workflow: "读取样式和 revision → 修改 CSS：小改动用 cssEdits 替换原 CSS 中的片段或用 appendCss 在末尾追加规则（后写的覆盖前面的），整体重新设计才用 design.css 完整替换（未提供 page 保留纸张参数）→ document_preview 查看真实页面截图（需要选择 CSS 目标时传 html:true 读取实际卷面 HTML）→ 按新 revision 迭代。直接使用这些工具即可，无需本地命令、另建网页、启动浏览器调试或转换会话，不需要刷新已打开的编辑器。",
  selectors: {
    ":root": "映射到当前文档的 article.chalklee-paper（不是页面 html）。设置颜色和 --design-* 自定义变量；字体、字号、行距用 body。",
    "h1, h2, h3, h4, h5, h6": "可编辑标题",
    "p[data-node-id]": "可编辑段落；文字和段落格式用 paragraphStyles 或 content_update 的 look",
    '[data-node-id="ID"]': "指定段落、标题、题目、表格等；id 来自文档内容或预览 HTML",
    "[data-chalklee-question]": "题目（含题组中的小题）的外框、底色、内边距、间距",
    "[data-chalklee-question-group]": "题组",
    '[data-question-style="question.slide"]': "使用某个题目样式的题",
    '[data-question-type="实验探究题"]': "某种题型的题，题型用老师看到的名称（document_outline 的 questionType）",
    '[data-chalklee-region="stem"]': "题干",
    '[data-chalklee-region="material"]': "题组共享材料",
    '[data-chalklee-region="answer"], [data-chalklee-region="analysis"]': "答案与解析",
    "[data-chalklee-subquestions]": "题组中的小题列表",
    "[data-chalklee-solution]": "答案与解析放在卷末时的整块",
    "[data-chalklee-options]": "选项区；排成几栏用 question_update 的 optionLayout，不用 CSS",
    "[data-chalklee-option]": "单个选项",
    "[data-chalklee-option-label]": "选项标号（A、B、C…）",
    "[data-chalklee-box]": "框（带标题的框，如学习目标、定义、注意、方法；各种题目的外框也是它，由那一种定）；边框、底色、圆角和标题用 boxStyles 设置，只属于某个框样式的装饰写在该样式的 css 里（见 guide.boxStyle），文档 CSS 只调整框里的文字",
    '[data-box-style="box.note"]': "使用某个框样式的所有框（box），如给“注意”里的加粗文字换色",
    "[data-chalklee-frame-label]": "框的标题，即知识等印出的名称（不填色的标题可用 CSS 调整文字）",
    "[data-chalklee-table]": "表格左右顶格用 content_update 的 {id:表格id, widthPt:null}，题干开头自动避开题号。表宽和对齐用 widthPt 和 align，不用 CSS 改宽度或移动表格。线、颜色、表头底色和线粗用 tableStyle，CSS 只写它没有的，如个别列的底色（单元格都是 td，没有 th）",
    "[data-chalklee-table] tr[data-repeat-header]": "表格的列标题行（插入时写了 \"header\":true），跨页时续页重复的那一行也会选中",
    "[data-chalklee-image], [data-chalklee-image-caption]": "配图和图注。图片居左、居中、居右用 content_update 的 pictures，不写 CSS；只有编辑模板时才用 CSS 定默认位置（要加 !important），单独对齐过的图不跟随它",
    "[data-chalklee-inline-math], [data-chalklee-block-math]": "公式外围样式；保留数学字体",
    "[data-chalklee-answer-lines], [data-chalklee-answer-line]": "作答横线及其中的一行",
    '[data-role="subtitle"]': "标了用途的段落或标题（subtitle 副标题、byline 作者与日期、lead 导语、key 重点句、note 说明、quote 引文）；按用途写的样式随模板带到其他文档",
    "h2::before, h3::before": "标题自动编号（headingNumbering 开启时）；字体、字号、颜色用 paragraphStyles 里标题的 number，CSS 只画它的底色块、形状和与标题文字的间距"
  },
  /** Class names that are not part of the promise above; CSS written with them may stop matching after an update. */
  internalSelector: "只用上面这些选择器：它们是稳定的约定，应用升级后照常有效。以 .chalklee- 开头的类名是内部结构，升级后可能失效。",
  pageDecorations: "页面装饰画在纸张本身上，不是正文。老师说“加点装饰”“页角加个花边”“星星去掉”时先用 decorations 挑内置图案，与排版面板的“装饰”相同，跟随配色，老师点一下就能去掉；里面的图片1、图片2 是老师贴的，可以移动、缩放、调深浅和去掉，新图片请老师在“装饰”里选。内置的不合适、要自己画时才用 pageDecorations（普通的密封线和文字水印直接用 sealLine、watermark）：place 为 left（左页边）、right（右页边）、content（正文区域，画在文字下方，如水印、正文外框）或 page（整张纸，连页眉页脚处一起，画在它们下方），pages 为 all、first、rest（首页以外）、odd（单数页）、even（双数页），书的左右页要各画一面时写在同一个里：svg 画单数页，evenSvg 画双数页，不要分成两个，老师在“装饰”里看到的是一个。name 写它是什么（“页码圆圈”），老师按名字找它、换颜色、调深浅、改出现的页。pageDecorations 不含密封线、水印和“装饰”里的图案、图片，写入时它们原样保留。svg 是一张完整的 SVG，铺满所在区域：document_style_read 的 decorationAreas 给出各区域大小（pt，单数页；page.differentOddEven 奇偶页不同时双数页 left、right 的宽度互换，内置图案在双数页左右翻过来画，自己画的没写 evenSvg 时照写的画，图形里没有文字的可以用 decorations 设 even:\"mirror\" 让它左右翻转），可以给根元素写同样大小的 viewBox，也可以用百分比布局以适应任何页边距；竖排文字用 <svg x=\"50%\" y=\"50%\" overflow=\"visible\"><text transform=\"rotate(-90)\" text-anchor=\"middle\" dominant-baseline=\"central\">…</text></svg>。{title} 会替换为文档标题。字体用本机字体（Songti SC、SimSun、PingFang SC 等）。不能有脚本、网址或外部文件。画在页边的内容（卷头、密封线、装订线、侧栏）放在 left 或 right，同时用 page.marginsPt 把这一侧页边加宽到能放下（约 80–90pt）。",
  boxStyle: `设计框样式（老师在框属性点“用 ChalkLee AI 设计”，或说“给这个框换个样式”）：消息附带的框就是要换样式的那个。先 document_style_read 看现有 boxStyles，再用 document_style_update 的 boxStyles 新增一个样式（键名用 box. 开头的英文，如 box.leaf；name 写老师看到的中文名，如“树叶便签”），然后用 content_update 的 {id:框id, style:键名} 只给这个框换上，同种的其他框不变；老师说的是一种（“方法都……”“所有注意……”）时用 document_style_update 的 kinds 整种换上，如 {"方法":"box.leaf"}；老师说“全部框”时再设 boxStyleRef 并给其他框换上。样式分两部分。字段：border、backgroundColor、borderRadiusPt、paddingPt、spaceBeforePt、spaceAfterPt、框里文字 text（字体、字号、字色、行距，以及段落的对齐、段前、段后和缩进）和标题 frame（label 写 "" 让框保留自己的标题；design、labelPosition、labelStyle、accentColor）。装饰写在 css，每个选择器以 [data-chalklee-box] 开头：[data-chalklee-box] 是框本身（背景图案、阴影、文字颜色）；[data-chalklee-box] > [data-chalklee-frame-label] 是标题（位置、字体、边框，::before 放小图标）；[data-chalklee-box] > [data-chalklee-frame-decoration] 是覆盖整个框的装饰层，用它的 background 和 ::before、::after 画胶带、角饰、斜纹、对话尾巴等；[data-chalklee-box] p 是框里的段落。字段生成的边框、底色、内边距和圆角写在框元素上，CSS 要改它们时加 !important。标题默认跨在上边线上，放进框内时设 top、left、transform:none、padding:0、background:transparent。图案和图标用 url("data:image/svg+xml,…")（encodeURIComponent 编码，SVG 属性用单引号）。规则同文档 CSS：不能有网址、动画、转义和 :root。黑白打印要清楚：浅底配深色边线，图案要淡；大面积深色只适合投屏，完成后提醒老师。预设样式可以直接用名称作为样式值，如 boxStyles:{"box.preset-grid":"方格纸"}；可用的预设：${CHALKLEE_BOX_PRESETS.map(preset => `${preset.name}（${preset.group}）`).join("、")}。完成后用 document_preview 看效果，告诉老师样式名，并提示可以在框样式中“保存当前”，以后在其他文档里也能用。`,
  paragraphStyles: "每种段落的样子用 paragraphStyles 写，与排版面板相同，老师在面板上看得到、改得了，优先于 CSS：键是 body 正文、h1 大标题（文档名）、role.subtitle 副标题、h2–h6 标题 1～标题 5（老师说“标题 1”“一级标题”就是 h2，“标题 2”“二级标题”是 h3）、role.byline 作者与日期、role.lead 导语、role.key 重点句、role.note 说明、role.quote 引文、q.stem 题干、q.option 选项、q.answer 答案、q.analysis 解析（普通题，也是各种题的默认）、q.2 例题整道题的文字、q.2.stem、q.2.option、q.2.answer、q.2.analysis 例题的各部分（练习 q.3…，数字是这种题在 classes 里的键）。值写要改的字段：fontFamilies、fontSizePt、fontWeight（normal/bold）、italic、underline、color、textAlign、lineHeight、spaceBeforePt、spaceAfterPt、firstLineIndentChars、indentLeftChars、indentRightChars（缩进几个字符，随字号变；老师指定磅值时才写 firstLineIndentPt、indentLeftPt、indentRightPt）、background、border{style,widthPt,color}、borderRadiusPt、paddingPt{top,right,bottom,left}、fitWords（底色和边框只有文字那么宽）、pageBreakBefore、keepWithNext，标题还有 number{fontFamilies,fontSizePt,fontWeight,italic,underline,color}（编号与标题文字不同时）；q.1、q.2 这样的整道题写 background 就是整道题的底色；字段说不了的装饰写在 css（CSS 声明，不带选择器）。role.* 还可以写 name 改名。没写的字段保留，字段给 null 去掉，整项 null 恢复默认。只改一个标题或一段时用 content_update 的 {id, look}，不写在这里。消息说“给例题的答案设计样式：……”时就写 q.2.answer。",
  classes: "每种题目（普通题、例题、练习、变式……）的样子用 classes 写，键是数字，对应哪种题看 document_style_read 的 classes 中各键的 name（1 总是普通题，2、3 通常是例题、练习）：label 题号前缀（例题默认“例”，\"\" 不印；只在老师要求时改，换模板、换样子都不动它），numberStyle 数字写法，brackets 用【】括起，numberLook 题号画成一块的样子（filled 色块、duo 双色、slash 斜标、pill 胶囊、outline 描边，null 是文字；画成一块时不加【】），color、labelColor 数字和前缀的颜色，frame 是这种题每道题的外框（boxStyles 里的样式名、预设框样式名或一个完整的框样式）。look 整套换成模板的某类样式（一类、二类、三类，见 template.classes），老师说“例题用三类的样子”“练习换个样式”时先用它；各键里的 look 是它现在像哪一类，changed 表示改过。solutionLook、optionLayout 是这种题自己的答案解析样式和选项排列，name 改这一种的名字。只改一道题时用 question_update 的 look，不写在这里。题号总在题干前，框的标题处只印题目自己的小标题（question_update 的 title）。spaceBeforePt 题间距，每道题前留出的空（磅，应用默认 6）：classes.1 的是全卷的，别的种类不写时跟它。老师要给每道普通题加外框时写 classes.1.frame。消息说“给例题设计样式：……”时按 name 找到例题的键，写它的题号、外框和 paragraphStyles。",
  headings: "标题的样子先用 headingLook 按名称挑内置样式：各级一起换写名称，只换一级写 {h2:名称}（老师说“标题 1 换成胶囊”就是 h2），一级单独的颜色写 {h2:{color}}，老师在面板上看得到选中的是哪一种。内置的都不合适，或老师具体描述了想要的样子，才自己写 CSS 画图形，字体、字号、加粗、行距、间距和对齐仍写 paragraphStyles 的 h1–h6（老师说“标题换个样子”“标题做成色块”，或在样式的“标题”页写一句想要的样子，消息是“给标题设计一个新样式：……”）是整份文档的一项设置，各级标题一起变。只改标题，不动正文、题号、答案解析和框：把 /* chalklee-headings: id */ 到 /* end chalklee-headings */ 的一段（没有时连同块外的标题规则）整段换成以 /* chalklee-headings: custom */ 开头、/* end chalklee-headings */ 结尾的一段，所有标题规则都写在里面，用 h1、h2、h3 等选择器（自动编号在 h2::before、h3::before，开关用 headingNumbering），不要在块外另写标题规则。颜色沿用文档已有的 --design-primary 等变量，没有时自己定；色块、底色要 page.printBackground 为 true 才能印出，黑白打印也要看得出层级。界面显示为“自定义”，老师之后在“标题”页点任一预设，会整段换掉。完成后用 document_preview 看效果，告诉老师改了什么。",
  questionNumbering: `题号（老师说“题号加粗”“题号改成圆圈”“题号换个颜色”，或在样式的“题号”页写一句想要的样子，消息是“给题号设计一个新样式：……”）是整份文档的一项设置，全卷题号一起变，不按单题设置，也不要把题号写进题干。用 document_style_update 的 questionNumbering：style 为大题号写法（dot 1.、comma 1、、paren (1)、circle ①、plain 只写数字），subStyle 为小题号写法（paren (1)、dot 1.、circle ①），subLook 只管小题号外观（text 文字，disc 圆形、rounded 圆角方框、outline 描边只显示数字，document 或 designedLooks.subNumbers 中的名称恢复之前的设计）。老师说“给小题号设计一个新样式”时只改小题号，默认呼应大题号的配色，图形更小、颜色更轻，保留大题号、题干、小题外框和间距。优先用 subLook、subColor、subFontWeight，另画图案时只在 [data-chalklee-subquestions] 上写 --design-number-* 变量，不改 :root，不同时指定 subLook。subFrame 为小题外观（none 无框、line 线框、tint 浅底），subGapPt 为小题间距（0～72 磅），fontWeight（normal、bold，默认 bold）、color（#RRGGBB）、frame（true 时数字放在细框里，配 style:plain）；也可以直接写预设名：${CHALKLEE_QUESTION_NUMBERING_PRESETS.map(preset => preset.name).join("、")}；null 恢复标准（深蓝加粗的“1.”，小题“(1)”）。手动编号只是一个数字（如 3、(3)、③）时按写法显示，带字母或文字的（如“例1”）按原样显示。底色块、圆角等更多装饰在设计 CSS 中用变量：:root、[data-question-style] 或 [data-chalklee-subquestions] 上设 --design-number-color、--design-number-weight、--design-number-background、--design-number-border、--design-number-radius、--design-number-box（题号框宽度，如 1.7em）、--design-number-align；题号没有可以直接选中的元素。点题号或小题号预设时只替换对应的设计，互不影响。Word 保留写法、字重、颜色和细框。`,
  solutions: `答案和解析的样子先用 solutionLook 按名称挑内置样式（某一种题单独换写 classes 的 solutionLook），老师在面板上看得到选中的是哪一种。内置的都不合适时才自己写 CSS（老师说“答案换成标签样式”“解析加个底色”“答案解析印成黑白”，或在样式的“答案解析”页写一句想要的样子，消息是“给答案和解析设计一个新样式：……”）是整份文档的一项设置，全卷一起变。在设计 CSS 的 :root 上设变量：--design-solution-color（答案标签的颜色，默认用 --design-primary，没有时为蓝色）、--design-solution-analysis-color（解析标签颜色，默认同答案）、--design-solution-text（答案和解析文字的颜色，默认同正文，红字解析时设成红色）、--design-solution-label-background、--design-solution-label-text、--design-solution-label-radius、--design-solution-label-padding（标签填色时用，如 0 .45em）、--design-solution-divider（标签细线框的颜色，默认取标签颜色调淡，transparent 去掉）、--design-solution-background、--design-solution-border（题后答案块的底色和圆角细线框）。题目属性“答案解析样式”里的预设写成 /* chalklee-solutions: 名称 */ 到 /* end chalklee-solutions */ 之间的一段，老师再选预设时整段替换。要预设之外的样子或改预设里的值时，把这一段整段换成以 /* chalklee-solutions: custom */ 开头、/* end chalklee-solutions */ 结尾的一段，变量和针对 [data-chalklee-region="answer"]、[data-chalklee-region="analysis"] 的规则都写在里面，不要另写一段（界面显示为“自定义”，老师之后点预设会整段换掉）。填色的样子需要 page.printBackground 为 true 才能印出。`,
  paperElements: `页眉、页脚的外观（老师在它们的样式面板写一句想要的样子，消息是“给页眉／页脚设计一个新样式：……”，或在对话里说“页眉换成双线”）：只改这一个元素的外观，不改文字和左中右位置，除非老师同时要求。先 document_style_read 看现有 headerFooter，再用 document_style_update 写回完整的 headerFooter，保留原有文字。页眉页脚的样式写在 header.style 或 footer.style：fontSizePt、color、fontWeight（normal、bold）、letterSpacingEm 和 rule（style 为 solid、dashed、dotted、double，widthPt、color，bothSides:true 时文字上下各一条线）；style.pageNumber 把 {page} 印成页码章（look：circle 实心圆、ring 圆圈、square 方块、pill 胶囊、halo 双圈、oval 椭圆，color，textColor 数字颜色，textWeight）；fontFamilies 是这一行自己的字体，gapPt 是与正文的距离（0–60）。除了 left、center、right，还可以把文字写在 outer：外侧页边里居中（右页边，奇偶页不同时双数页在左），书的页码、页眉文字压在侧栏上时用它。文字里 {chapter}、{section} 是这一页所在的大标题和标题 1，讲义页眉常写章名。书的左右页不同（页码在外侧）用 document_style_update 的 page.differentOddEven:true（奇偶页不同，页边距、页眉页脚一起在双数页左右对调），双数页另有文字时写 headerFooter 的 evenHeader、evenFooter，不写就是单数页左右对调。页眉页脚本身只有文字、线条和页码章；色带、底色、图标画成 pageDecorations（place:"page"，左右页不对称时 odd、even 各画一张），页眉文字压在上面时调好颜色对比：页眉、页脚这一行在纸上的位置是 document_style_read 的 runningLines（从纸张左上角算起的 pt，单数页；page.differentOddEven 奇偶页不同时双数页的在 evenHeader、evenFooter，色带 odd、even 各画一张），色带画在 place:"page" 的装饰里，上下包住 topPt 到 bottomPt。可以直接用预设名作为 style 的值。页眉页脚预设：${CHALKLEE_RUNNING_PRESETS.map(preset => preset.name).join("、")}。黑白打印要清楚。完成后用 document_preview 看效果，告诉老师改了什么。`,
  cover: `封面用 cover（老师说“加个封面”“做个封面”，或在封面样式面板写一句想要的样子，消息是“给封面设计一个新样式：……”）：{} 是标准样子，null 去掉。封面单独占第一页，不显示页眉页脚，正文页码从 1 起算；不要在正文开头另画封面图形，也不要为它插分页符。文字字段 title（省略时用文档标题，"" 不显示）、subtitle、subject（学科年级）、author（学校或教师）、date，没写的不显示；每次给出完整的 cover，保留原有文字。style：align（center、left）、titleTop（标题在页面高度的位置，0.08–0.8，默认 0.34）、titleSizePt（12–72，默认 30）、titleWeight、titleColor、color（其他文字）、fontFamilies（标题字体）、svg（铺满整张纸、在文字下方的底图，规则同 pageDecorations，用百分比布局以适应各种纸张；document_style_read 的 coverArea 给出整页大小 pt）；也可以写预设名：${CHALKLEE_COVER_PRESETS.map(item => item.name).join("、")}。底图避开标题和底部信息所在的位置，深色底图配浅色文字；完成后用 document_preview 看第一页。`,
  tableOfContents: `目录用 tableOfContents（老师说“加个目录”“生成目录”，或在目录样式面板写一句想要的样子，消息是“给目录设计一个新样式：……”）：{} 是标准样子，null 去掉。目录排在封面之后、正文之前，单独占页，按正文的标题自动生成并带页码，正文变了自动更新，不要手写目录内容，也不要为它插分页符。只单独作为文档标题的那个一级标题不列；个别标题不想列（如“课后作业”）用 content_update 的 {id:标题id, inContents:false}，它下面的小标题一起不列。答案放在卷末时，“参考答案与解析”自动列在最后。levels 为列出的标题级数（1–3，默认 2，从列出的最高一级算起）；title 默认“目录”，"" 不显示。每次给出完整的 tableOfContents。style：leader（dots 点线、line 细线、none 无）、titleAlign（center、left）、firstLevelBold（默认 true）、titleLook（blocks 每个字一个方块，后接 CONTENTS；stack 方块更大、叠放）、titleOnEveryPage（每页都印标题）、firstLevelLook（box 虚线浅底框）、color（条目和页码）、accentColor（标题和一级条目，标题方块或条目套框时默认模板主色）、firstLevelColor（一级条目与标题不同色时）、fontFamilies、firstLevelFontFamilies、fontSizePt、rowHeightPt（行高，默认 24）、groupSpacePt（每个一级条目上方多留的空）、indent（下级是否缩进）、sideMarginPt（目录页左右页边距）、svg（整页底图）；也可以写预设名：${CHALKLEE_TOC_PRESETS.map(item => item.name).join("、")}。`,
  slides: "课件、一页一题、上课投屏用：原文档不动，先 file_copy 复制一份，再用 file_move 改名为“原名（课件）.chalklee”，之后只改这份副本（两份之间的题目不会同步，完成后告诉老师）。在副本上用 page:{size:\"slide\",orientation:\"landscape\",marginsPt 约 30–40pt} 换成 16:9 课件纸张；给默认题目样式（document_style_read 的 questionStyleRef）设 breakBefore:\"page\"，每道题自动另起一页，调整题序后仍然一题一页；正文字号放大到 20–28pt，标题 32pt 以上，行距宽松，配色对比强，投影上看得清。题目太长时会自然延续到下一页。需要的话用 cover 加封面、tableOfContents 加目录。老师点“放映”即可全屏一屏一页。",
  animation: "动画讲解（如“做个动画讲解”“把解题过程做成动画”）：在该题的解析里用 question_update 写入图形 {type:\"graphic\",svg,printSvg,widthPercent,caption}，保留原有解析文字。SVG 根元素写 viewBox（如 0 0 640 360），按解题步骤分段出现：每一步的元素先 opacity=\"0\"，用 <set attributeName=\"opacity\" to=\"1\" begin=\"Ns\" fill=\"freeze\"/> 或 <animate> 依次显示，每步 1.5–3 秒，几何图形可以用 animateTransform、animateMotion 演示移动和旋转；整段动画结束后停在最后一步（fill=\"freeze\"），需要循环时整组 repeatCount=\"indefinite\"。printSvg 是全部步骤都显示的最后一帧，打印、PDF 和 Word 用它。文字用本机字体（PingFang SC、Songti SC），字号不小于 16（按 viewBox 计）；不能写脚本、事件、网址或外部文件。写完用 document_preview 看一眼，屏幕截图只是动画的某一时刻。",
  background: "底纹（如“加个淡淡的底纹”“方格纸背景”）：用 pageDecorations 的 place:\"content\" 画在正文区域、文字下方，铺满正文区域即可，不铺满整张纸；颜色要很淡（如 #000 的 4%–8% 或浅色主题色），线条细，保证文字清楚；完成后提醒老师彩色或深色底纹复印、黑白打印时可能发灰。",
  body: "整篇正文的字体、字号、行距和段后用 body 设置（对应属性栏“样式 › 正文”，会随模板保存并导出到 Word），不要在 CSS :root 里写正文 font-size/line-height/font-family。chineseFont 写中文字体名（宋体、楷体、仿宋、黑体、微软雅黑、霞鹜文楷、思源粗黑或本机字体，null 恢复默认），latinFont 写英文字体名（Times New Roman、Computer Modern 或本机字体，null 恢复默认），老师要数字和字母也用中文字体时写“与中文字体相同”；只要某种段落这样时，paragraphStyles 的 fontFamilies 写 [\"ChalkLee Same As Chinese\", 中文字体名]；fontSizePt 写磅值（小五 9、五号 10.5、小四 12、四号 14、三号 16），lineHeight 写行距倍数（默认约 1.49），paragraphSpaceAfterPt 写段后磅值。老师要求按近视防控国标（GB 40070-2021）排版时按学段设置：小学 1–2 年级楷体、三号 16pt、行距 1.9 倍（行空 ≥ 5mm）；小学 3–4 年级楷体或宋体、四号 14pt、行距 1.85 倍（行空 ≥ 4mm）；五至九年级及高中宋体、小四 12pt、行距 1.75 倍（行空 ≥ 3mm）；页眉页脚等辅文小学不小于五号 10.5pt、初高中不小于小五 9pt。",
  supported: "标准 CSS 规则、渐变、字体、边框、圆角、间距、网格、--design-* 变量；ChalkLee 自带两款中文字体，在任何电脑上和 PDF 里都一样：'LXGW WenKai Lite'（霞鹜文楷，手写感的楷体，适合解析、批注、讲解，有常规和粗体）和 'Noto Sans SC Black'（思源粗黑，适合醒目的大标题、徽章和页眉上的字），用在 CSS、paragraphStyles、框样式和 headerFooter.fontFamilies 里；页面装饰和图形的 SVG 画成图片，里面的字只能用电脑自带的字体，页眉色带上的字要用这两款时写在 headerFooter 里压在色带上；其他字体换电脑可能没有，写时带上后备字体；@media all/screen/print。样式自动限制在当前卷面。每份文档独立保存，不随应用主题改变。有彩色底纹时设置 page.printBackground:true，使预览和打印保留底纹。标题内已有字号标记时用 h1 span { font-size:inherit !important; } 统一标题字号。/* chalklee-headings: id */ 与 /* end chalklee-headings */ 之间是老师在“标题样式”中选的标题外观，重新设计标题时见 guide.headings。题号自动跟随卡片内边距；答案解析的左侧留白不足时标签自动进入文字流，避免叠字。框（给单道题加框也用框）、页眉页脚、标题编号和整体模板分别用 boxStyles／boxStyleRef、headerFooter、headingNumbering、layout 参数设置。装饰：::before、::after 可以用 content 写装饰文字和符号，可以 position:relative/absolute 定位、transform 旋转缩放、overflow 裁切，背景和装饰图案用写在 CSS 里的图片 url(\"data:image/svg+xml,…\")（SVG 用 encodeURIComponent 编码，属性用单引号），如分隔花边、角标、条幅、底纹。",
  constraints: ":root 只设置颜色、行高及变量，正文字体用 body。纸张尺寸、页边距、整份分栏使用 page（单位 pt），不使用 CSS @page；只让一段正文分栏（单栏讲解后接双栏练习）用 content_update 的 columns；一道题里的小题排成几栏用 question_update 的 subquestionColumns，每行左右对齐。这两种都不写 CSS columns：分页会错，带分式的一栏也会比另一栏低；文档样式里已有给小题分栏的 CSS 时，改用 subquestionColumns 并去掉它。正文、题目和公式留在正常流中，装饰不遮挡文字：content 和 float 只用于 ::before、::after、::marker，position 只能 static、relative、absolute，z-index 为 -5 到 3，overflow 只能 visible、hidden、clip；不支持动画、过渡、网址或文件引用、下载字体、CSS 嵌套或反斜杠转义（装饰字符直接写）。字体使用本机字体和应用自带的 'LXGW WenKai Lite'、'Noto Sans SC Black'。分页空隙与编辑控件由应用管理。框的填色标题、页眉页脚不受 CSS 影响，颜色用 boxStyles 的 accentColor 和 headerFooter 的 color。彩色样式在黑白打印下也要层次清楚。",
  example: ':root { --design-accent: #1565c0; }\nh1 { position: relative; padding-bottom: 8pt; }\nh1::after { content: ""; position: absolute; left: 0; bottom: 0; width: 48pt; height: 3pt; border-radius: 2pt; background: var(--design-accent); }'
};

/** Selectors in the CSS that rely on the application's internal class names, at most five. */
export function agentDesignInternalSelectors(css: string | undefined): string[] {
  const found = new Set<string>();
  for (const match of (css ?? "").matchAll(/\.chalklee-[a-z0-9-]+/g)) {
    found.add(match[0]);
    if (found.size >= 5) break;
  }
  return [...found];
}

/** Checked by themselves, or not a change. */
const NOT_LAYOUT = new Set(["design", "cssEdits", "appendCss", "page", "body", "metadata", "template", "previousLayout"]);

export function patchAgentDesign(document: ChalkLeeDocument, patch: AgentDesignPatch): ChalkLeeDocument {
  const partial = Boolean(patch.cssEdits?.length || patch.appendCss?.trim());
  const layoutChange = Object.entries(patch).some(([field, value]) => value !== undefined && !NOT_LAYOUT.has(field));
  if (patch.design === undefined && !partial && !patch.page && !patch.body && !patch.metadata && !layoutChange) throw new Error("请提供 design、cssEdits、appendCss、page、body、metadata、paragraphStyles、classes、kinds、headingLook、solutionLook、optionLayout、boxStyles、headerFooter、headingNumbering、questionNumbering、cover、tableOfContents、decorations、hidePageDecorations、pageDecorations、sealLine、watermark、palette 或 layout 修改。");
  if (patch.design !== undefined && partial) throw new Error("design 会完整替换 CSS，不能与 cssEdits 或 appendCss 同时使用。");
  const next = patch.layout ? applyChalkLeeLayout(document, patch.layout, patch.previousLayout) : structuredClone(document);
  if (patch.palette !== undefined) {
    const palette = patch.palette === null ? null : chalkLeePaletteNamed(patch.palette);
    if (patch.palette !== null && !palette) throw new Error(`配色“${patch.palette.slice(0, 20)}”无效：请用${CHALKLEE_PALETTES.map(item => item.name).join("、")}，或 #RRGGBB。`);
    if (!chalkLeeLookHasColours(next.appearance)) throw new Error("这份文档的外观没有颜色可换，请先用 layout 套用一个模板。");
    next.appearance = chalkLeeDocumentInPalette(next, palette, patch.layout ?? patch.previousLayout).appearance;
  }
  const previousCss = next.appearance.design?.css;
  patchAgentLayout(next, patch);
  if (patch.body) {
    const body = { ...next.appearance.body };
    const clearCss: string[] = [];
    if (patch.body.chineseFont !== undefined || patch.body.latinFont !== undefined) {
      const chinese = patch.body.chineseFont === undefined ? undefined : parseChalkLeeChineseFontChoice(patch.body.chineseFont);
      const latin = patch.body.latinFont === undefined ? undefined : parseChalkLeeLatinFontChoice(patch.body.latinFont);
      if (latin && isChineseFontFamily(latin)) throw new Error(`“${latin}”是中文字体，请写在 chineseFont；latinFont 写英文字体（Times New Roman、Computer Modern 或本机英文字体），数字和字母也要用中文字体时写“与中文字体相同”。`);
      body.fontFamilies = chalkLeeDocumentFontFamilies(body.fontFamilies, { ...(chinese !== undefined ? { chinese } : {}), ...(latin !== undefined ? { latin } : {}) });
      clearCss.push("font-family");
    }
    if (patch.body.fontSizePt !== undefined) {
      if (!Number.isFinite(patch.body.fontSizePt) || patch.body.fontSizePt < 5 || patch.body.fontSizePt > 72) throw new Error("正文字号无效：范围 5–72 磅。");
      body.fontSizePt = patch.body.fontSizePt;
      clearCss.push("font-size");
    }
    if (patch.body.lineHeight !== undefined) {
      if (!Number.isFinite(patch.body.lineHeight) || patch.body.lineHeight < .8 || patch.body.lineHeight > 4) throw new Error("正文行距无效：范围 0.8–4 倍。");
      body.lineHeight = patch.body.lineHeight;
      clearCss.push("line-height");
    }
    if (patch.body.paragraphSpaceAfterPt !== undefined) {
      if (!Number.isFinite(patch.body.paragraphSpaceAfterPt) || patch.body.paragraphSpaceAfterPt < 0 || patch.body.paragraphSpaceAfterPt > 72) throw new Error("正文段后间距无效：范围 0–72 磅。");
      if (patch.body.paragraphSpaceAfterPt) body.paragraphSpaceAfterPt = patch.body.paragraphSpaceAfterPt;
      else delete body.paragraphSpaceAfterPt;
    }
    if (patch.body.color !== undefined) {
      if (!/^#[0-9a-fA-F]{6}$/.test(patch.body.color)) throw new Error("正文颜色无效：请使用 #RRGGBB。");
      body.color = patch.body.color;
      clearCss.push("color");
    }
    next.appearance.body = body;
    // Clear matching :root overrides left by an earlier template or CSS edit so the paper shows the new body look.
    if (next.appearance.design?.css && clearCss.length) {
      let css = next.appearance.design.css;
      for (const prop of clearCss) css = chalkLeeWithoutRootProperty(css, prop);
      next.appearance.design = { ...next.appearance.design, css };
    }
  }
  if (patch.design !== undefined) {
    if (patch.design === null) delete next.appearance.design;
    else { validateChalkLeeDesign(patch.design.css); next.appearance.design = structuredClone(patch.design); }
  }
  if (partial) {
    let css = next.appearance.design?.css ?? "";
    for (const edit of patch.cssEdits ?? []) {
      const count = edit.find ? css.split(edit.find).length - 1 : 0;
      if (count !== 1) throw new Error(count ? `“${edit.find.slice(0, 60)}”在 CSS 中出现了 ${count} 次，请包含更多上下文使其唯一。` : `当前 CSS 中找不到“${edit.find.slice(0, 60)}”，请重新读取样式。`);
      css = css.replace(edit.find, () => edit.replace);
    }
    if (patch.appendCss?.trim()) {
      // Appending rules the sheet already has changes nothing on the page; say so instead of growing the sheet.
      const flat = (value: string) => value.replace(/\s+/g, " ").trim();
      if (flat(css).includes(flat(patch.appendCss))) throw new Error("这段 CSS 已经在文档中，再追加一次不会改变页面。页面没有变化时多半是选择器没有选中目标：看 document_preview 返回的 unmatchedCss，或用 html:true 核对实际卷面结构后换一种写法。");
      css = `${css.trimEnd()}${css.trim() ? "\n" : ""}${patch.appendCss.trim()}\n`;
    }
    validateChalkLeeDesign(css);
    next.appearance.design = { ...next.appearance.design, css };
  }
  // A new drawing replaces the preset on parts alone. Editing other CSS leaves their look in place.
  const numbering = next.appearance.questionNumbering;
  if (numbering?.subLook && (partial || patch.design)) {
    const drawn = chalkLeeDesignNumberRules(next.appearance.design?.css, "subNumbers").own;
    if (drawn && drawn !== chalkLeeDesignNumberRules(previousCss, "subNumbers").own) {
      delete numbering.subLook;
      if (!Object.keys(numbering).length) delete next.appearance.questionNumbering;
    }
  }
  // Over the CSS as it now is, which some of them are written in.
  if (patch.headingLook !== undefined) setAgentHeadingLook(next, patch.headingLook);
  if (patch.solutionLook !== undefined) setAgentSolutionLook(next, patch.solutionLook);
  if (patch.paragraphStyles || patch.classes) patchAgentStyles(next, patch);
  if (patch.kinds) setAgentBlockKindStyles(next, patch.kinds, patch.layout ?? patch.template);
  if (patch.page) {
    const { size, columnRule, ...settings } = patch.page, { widthPt: _width, heightPt: _height, ...unsized } = next.appearance.page;
    const paper = size === undefined || size === "custom" ? null : chalkLeePaperNamed(size);
    if (size !== undefined && size !== "custom" && !paper) throw new Error(`没有“${size.slice(0, 20)}”这种纸张：用 A4、A3、B4、B5、8开、16开、大16开、Letter、slide，或 custom 加 widthPt、heightPt。`);
    const stands = paper ? chalkLeePaperSize(paper) : null;
    const page: ChalkLeePageAppearance = { ...paper ? unsized : next.appearance.page, ...(size === "custom" ? { size } : {}),
      // A paper the format has no name for is kept by its size; leaving slides, paper stands upright again.
      ...(paper ? { size: paper.size, ...(paper.mm ? { widthPt: stands!.width, heightPt: stands!.height } : {}), ...(next.appearance.page.size === "slide" && paper.size !== "slide" ? { orientation: "portrait" as const } : {}) } : {}),
      ...settings, marginsPt: { ...next.appearance.page.marginsPt, ...settings.marginsPt } };
    const { width, height } = chalkLeePageSize(page);
    const m = page.marginsPt, count = page.columnCount ?? 1, gap = page.columnGapPt ?? 24;
    if (![width, height].every(v => Number.isFinite(v) && v >= 144 && v <= 14400)
      || !Object.values(m).every(v => Number.isFinite(v) && v >= 0 && v <= 360)
      || m.top + m.bottom > height - 36 || m.left + m.right > width - 36
      || !Number.isInteger(count) || count < 1 || count > 12 || !Number.isFinite(gap) || gap < 0
      || (width - m.left - m.right - (count - 1) * gap) / count < 72) throw new Error("纸张设置无效：请保留足够正文空间，每栏至少 72pt，页边距不超过 360pt。");
    // The line between the columns; one column has none.
    if (columnRule) page.columnRule = columnRule;
    if (columnRule === null || count === 1) delete page.columnRule;
    if (!page.differentOddEven) delete page.differentOddEven;
    next.appearance.page = chalkLeeWithTitleAcross(next.appearance.page, page);
  }
  if (patch.sealLine !== undefined || patch.watermark !== undefined || patch.page && next.appearance.pageDecorations) {
    const sealOn = patch.sealLine === undefined ? undefined : patch.sealLine !== false;
    if (sealOn ?? next.appearance.pageDecorations?.some(isChalkLeeSeal)) {
      const page = chalkLeePageWithSealRoom(next.appearance.page);
      if (!page) throw new Error("左侧没有空间放密封线，请先调整页边距或栏数。");
      next.appearance.page = page;
    }
    let decorations = chalkLeeWithPaperMarks(chalkLeePaperMarksRedrawn(next.appearance.pageDecorations, next.appearance.page), next.appearance.page,
      { ...(sealOn !== undefined ? { seal: sealOn } : {}), ...(typeof patch.watermark === "string" ? { watermark: patch.watermark } : {}) });
    if (typeof patch.sealLine === "object") decorations = chalkLeeWithSeal(decorations, next.appearance.page, patch.sealLine);
    if (typeof patch.watermark === "object") {
      const current = chalkLeeWatermarkOf(decorations);
      // Words turn a picture into words; what is not given stays. Without words there must already be a watermark.
      if (!current && !patch.watermark.text?.trim()) throw new Error("文档还没有水印：请在 watermark 中写上 text。");
      decorations = chalkLeeWithWatermark(decorations, next.appearance.page, { ...patch.watermark, ...(patch.watermark.text?.trim() ? { kind: "text" as const } : {}) });
    }
    if (decorations.length) next.appearance.pageDecorations = decorations;
    else delete next.appearance.pageDecorations;
  }
  if (patch.decorations) setAgentDecorations(next, patch.decorations);
  if (patch.hidePageDecorations !== undefined || patch.decorations || patch.pageDecorations !== undefined) {
    if (!chalkLeeHasPageDecoration(next.appearance.pageDecorations) || patch.hidePageDecorations === false) delete next.appearance.hidePageDecorations;
    else if (patch.hidePageDecorations) next.appearance.hidePageDecorations = true;
  }
  if (patch.optionLayout !== undefined) setAgentOptionLayout(next, patch.optionLayout);
  if (patch.metadata) {
    const { year, grade } = patch.metadata;
    if (year != null && year !== "" && !(Number.isInteger(year) && year >= 1990 && year <= 2100)) throw new Error("年份无效：请填写 1990–2100 之间的年份。");
    if (grade != null && grade !== "" && !(Number.isInteger(grade) && grade >= 1 && grade <= 12)) throw new Error("年级无效：请用 1–12 表示一年级到高三。");
    if (patch.metadata.region === null) delete next.metadata.region;
    else if (patch.metadata.region !== undefined) {
      if (patch.metadata.region !== "" && !isQuestionRegion(patch.metadata.region)) throw new Error("地区无效，请填写省份或省份/城市，如浙江/杭州。");
      next.metadata.region = patch.metadata.region;
    }
    if (patch.metadata.subject === "") next.metadata.subject = "";
    else if (patch.metadata.subject != null) {
      const subject = questionSubjectOf(patch.metadata.subject);
      if (!subject) throw new Error(`学科无效：请填写${QUESTION_SUBJECTS.join("、")}之一。`);
      next.metadata.subject = subject;
    } else if (patch.metadata.subject === null) delete next.metadata.subject;
    for (const key of ["year", "grade"] as const) {
      if (patch.metadata[key] === null) delete next.metadata[key];
      else if (patch.metadata[key] !== undefined) next.metadata[key] = patch.metadata[key]!;
    }
    if (patch.metadata.note !== undefined) {
      const note = documentNote(patch.metadata.note);
      if (note) next.metadata.note = note;
      else delete next.metadata.note;
    }
    if (patch.metadata.citation !== undefined) next.metadata.citation = questionCitation(patch.metadata.citation) ?? "";
  }
  return next;
}

type AgentHeaderFooter = Omit<ChalkLeeHeaderFooter, "header" | "footer"> & {
  header?: Omit<ChalkLeeRunningLine, "style"> & { style?: ChalkLeeRunningLineStyle | string };
  footer?: Omit<ChalkLeeRunningLine, "style"> & { style?: ChalkLeeRunningLineStyle | string };
};

function agentRunningPreset(place: "header" | "footer", name: string): ChalkLeeRunningLineStyle {
  const preset = chalkLeeRunningPresetByName(name) ?? CHALKLEE_RUNNING_PRESETS.find(item => item.id === name.trim());
  if (!preset) throw new Error(`${place === "header" ? "页眉" : "页脚"}样式：“${name.slice(0, 20)}”不是预设名（${CHALKLEE_RUNNING_PRESETS.map(item => item.name).join("、")}）。`);
  return structuredClone(preset.style);
}

function agentCoverPreset(name: string): ChalkLeeCoverStyle {
  const preset = chalkLeeCoverPresetByName(name) ?? CHALKLEE_COVER_PRESETS.find(item => item.id === name.trim());
  if (!preset) throw new Error(`封面样式：“${name.slice(0, 20)}”不是预设名（${CHALKLEE_COVER_PRESETS.map(item => item.name).join("、")}）。`);
  return structuredClone(preset.style);
}

function agentTocPreset(name: string): ChalkLeeTableOfContentsStyle {
  const preset = chalkLeeTocPresetByName(name) ?? CHALKLEE_TOC_PRESETS.find(item => item.id === name.trim());
  if (!preset) throw new Error(`目录样式：“${name.slice(0, 20)}”不是预设名（${CHALKLEE_TOC_PRESETS.map(item => item.name).join("、")}）。`);
  return structuredClone(preset.style);
}

function agentQuestionNumberingPreset(name: string): ChalkLeeQuestionNumbering {
  const preset = chalkLeeQuestionNumberingPresetByName(name) ?? CHALKLEE_QUESTION_NUMBERING_PRESETS.find(item => item.id === name.trim());
  if (!preset) throw new Error(`题号样式：“${name.slice(0, 20)}”不是预设名（${CHALKLEE_QUESTION_NUMBERING_PRESETS.map(item => item.name).join("、")}）。`);
  return structuredClone(preset.numbering);
}

/** A box style as written by the model: the style itself, or a preset by name. */
function agentBoxStyle(name: string, value: ChalkLeeBoxStyle | string, bodySizePt: number, palette: ChalkLeePalette | null): ChalkLeeBoxStyle {
  let style: ChalkLeeBoxStyle;
  if (typeof value === "string") {
    const wanted = value.trim();
    const preset = CHALKLEE_BOX_PRESETS.find(item => item.name === wanted || item.id === wanted);
    if (!preset) throw new Error(`框样式 ${name}：“${wanted.slice(0, 20)}”不是预设样式名（${CHALKLEE_BOX_PRESETS.map(item => item.name).join("、")}）。`);
    // In the document's colours, as the frames picked from 外框 are.
    style = structuredClone(chalkLeeShippedInPalette(preset.style, palette));
  } else style = structuredClone(value);
  if (style.css) {
    try { validateChalkLeeBoxStyleCss(style.css); }
    catch (error) { throw new Error(`框样式 ${name} 的 css：${error instanceof Error ? error.message : String(error)}`); }
  }
  return style.text ? { ...style, text: chalkLeeBlockTextWith(undefined, chalkLeeWithIndentPoints(style.text, style.text.fontSizePt ?? bodySizePt)) } : style;
}

/** A kind of question called something else, its prefix with it where that is its name: 练习 printing 练习1 is then 作业1. */
function withKindNamed(next: ChalkLeeDocument, table: ChalkLeeStyleTable | undefined, category: number, raw: string) {
  const name = chalkLeeKindName(raw), was = chalkLeeCategoryName(table, category);
  if (!isChalkLeeNumberedCategory(category)) throw new Error("普通题的名字不能改。");
  if (!name) throw new Error("种类的名字用 1–20 个字，如 例题、跟踪训练。");
  if (chalkLeeKindsOfQuestion(table, chalkLeeUsedClasses(next)).some(other => other !== category && chalkLeeCategoryName(table, other) === name)) throw new Error(`文档里已经有“${name}”：把题目改成那一种用 question_update 的 category。`);
  return chalkLeeCategoryNumberingWith(table, category, { kind: name, ...(chalkLeeCategoryNumbering(table, category)?.label === was ? { label: name } : {}) });
}

/** The fields given a value; null where none is. */
const writtenFields = <T extends object>(fields: T) => {
  const kept = Object.entries(fields).filter(([, value]) => value !== null && value !== undefined);
  return kept.length ? Object.fromEntries(kept) as { [K in keyof T]?: NonNullable<T[K]> } : null;
};

/** The kinds' looks and the classes, written as 排版 writes them, so the panel shows and undoes what was asked for. */
function patchAgentStyles(next: ChalkLeeDocument, patch: AgentDesignPatch) {
  const appearance = next.appearance;
  let table: ChalkLeeStyleTable | undefined = appearance.styles ? structuredClone(appearance.styles) : undefined;
  for (const [key, look] of Object.entries(patch.paragraphStyles ?? {})) {
    if (!isChalkLeeStyleKey(key)) throw new Error(`“${key}”不是能设样式的段落，可用 body、h1…h6、role.用途、q.stem、q.option、q.answer、q.analysis、q.2、q.2.answer 等。`);
    const { name, ...given } = look ?? {};
    if (given.number && !/^h[1-6]$/.test(key)) throw new Error(`编号的文字只能给标题 h1–h6 写，“${key}”不能；题号用 classes 或 questionNumbering。`);
    // What is not written of a heading's number stays, as with its words.
    const words = given.number && Object.fromEntries(Object.entries({ ...table?.paragraphs[key]?.look?.number, ...given.number }).filter(([, value]) => value !== null));
    const fields = words ? { ...given, number: Object.keys(words).length ? words : null } : given;
    // null takes off all the kind's own style says.
    const stated = (look === null ? Object.fromEntries(Object.keys(table?.paragraphs[key]?.look ?? {}).map(field => [field, null])) : fields) as ChalkLeeStylePatch;
    const change = chalkLeeWithIndentPoints(stated, stated.fontSizePt ?? chalkLeeParagraphLook(table, key).fontSizePt ?? appearance.body.fontSizePt);
    const level = /^h([1-6])$/.exec(key)?.[1];
    if (level) freeAgentHeadings(next.content, Number(level), change);
    const ordinary = chalkLeeCategoryStyleKey(key)?.category === 1 ? chalkLeeCategoryStyleKey(key)!.region : null;
    // 普通题 set apart leaves the other kinds as they are, which start from the same stems and options.
    table = ordinary === null ? chalkLeeStyleTableWith(table, key, change) : chalkLeeStyleTableWithOrdinary(table, ordinary, change);
    if (name !== undefined) {
      if (!key.startsWith("role.")) throw new Error(`只有说明、引文等（role. 开头的键）能改名字，“${key}”不能。`);
      const current: ChalkLeeStyleTable = table ?? { version: 1, paragraphs: {} }, paragraphs = { ...current.paragraphs };
      const label = name?.trim().slice(0, 20) || chalkLeeStyleKeyLabel(key);
      if (paragraphs[key] || chalkLeeIsRenamedRole(key, label)) paragraphs[key] = { ...(paragraphs[key] ?? { look: {} }), id: key, name: label };
      if (paragraphs[key] && !Object.keys(paragraphs[key].look).length && !paragraphs[key].basedOn && !chalkLeeIsRenamedRole(key, label)) delete paragraphs[key];
      table = chalkLeeStyleTableIsEmpty({ ...current, paragraphs }) ? undefined : { ...current, paragraphs };
    }
  }
  for (const [place, change] of Object.entries(patch.classes ?? {})) {
    const category = chalkLeeCategoryFromText(place);
    if (category === null) throw new Error(`classes 的键“${place}”须是 document_style_read 的 classes 中的数字，1 至 20。`);
    if (change === null) {
      table = chalkLeeCategoryNumberingWith(chalkLeeCategoryRelabeled(table, category, null), category, { numberStyle: null, brackets: null, numberLook: null, color: null, labelColor: null, words: null, solutionFill: null, solutionSpacePt: null, groundScope: null, boxStyleRef: null, spaceBeforePt: null, apart: null });
      continue;
    }
    const { frame, label, name, look, solutionLook, optionLayout, appliesTo, remove, numberLook, numberWords, ...numbering } = change;
    if (remove) { table = withoutAgentQuestionKind(next, table, category); continue; }
    if (look !== undefined) table = setAgentClassLook(next, table, category, look, patch.layout ?? patch.template);
    if (name !== undefined) table = withKindNamed(next, table, category, name);
    // What it prints may change, the kind's name stays: 例题 printing 典例 is 例题 to the menu and to templates.
    if (label !== undefined) table = chalkLeeCategoryRelabeled(table, category, label);
    let boxStyleRef: string | null | undefined;
    if (frame === null) boxStyleRef = null;
    else if (typeof frame === "string" && appearance.boxStyles?.[frame]) boxStyleRef = frame;
    else if (frame !== undefined) {
      const ref = `box.class-${category}`;
      appearance.boxStyles = { ...appearance.boxStyles, [ref]: agentBoxStyle(ref, frame, appearance.body.fontSizePt, chalkLeeDocumentPalette(appearance.design?.css)) };
      boxStyleRef = ref;
    }
    table = chalkLeeCategoryNumberingWith(table, category, { ...numbering, ...(boxStyleRef !== undefined ? { boxStyleRef } : {}), ...(appliesTo ? { appliesTo: normalizeChalkLeeBoxKeywords(appliesTo) } : {}) });
    if (numberWords !== undefined) table = chalkLeeCategoryNumberingWith(table, category, { words: numberWords && writtenFields({ ...table?.categories?.[place]?.words, ...numberWords }) });
    // CSS written in the same change is drawn over the look chosen, not put away with what it takes the place of.
    const drawnHere = patch.design !== undefined || Boolean(patch.cssEdits?.length || patch.appendCss?.trim());
    if (numbering.color !== undefined && !drawnHere) freeAgentNumberColour(next, category);
    if (numberLook !== undefined) {
      table = drawnHere && numberLook !== "document" ? chalkLeeCategoryNumberingWith(table, category, { numberLook }) : setAgentNumberLook(next, table, category, numberLook);
      const { color, labelColor } = numbering;
      if (color !== undefined || labelColor !== undefined) table = chalkLeeCategoryNumberingWith(table, category, { ...(color !== undefined ? { color } : {}), ...(labelColor !== undefined ? { labelColor } : {}) });
    }
    if (solutionLook !== undefined) setAgentSolutionLook(next, solutionLook, category);
    if (optionLayout !== undefined) setAgentOptionLayout(next, optionLayout, category);
  }
  if (patch.strongStyle !== undefined) table = chalkLeeStyleTableWithStrong(table, patch.strongStyle && { ...table?.strong, ...patch.strongStyle });
  const issues = chalkLeeStyleTableIssues(table);
  if (issues.length) throw new Error(`样式无效：${issues.slice(0, 3).join("；")}。`);
  if (table) appearance.styles = table;
  else delete appearance.styles;
}

/** Box styles, header and footer, heading numbers, cover and contents; the whole document is checked afterwards. */
function patchAgentLayout(next: ChalkLeeDocument, patch: AgentDesignPatch) {
  const appearance = next.appearance;
  if (patch.boxStyles) {
    const styles = { ...appearance.boxStyles };
    const used = new Set<string>();
    for (const node of next.content.content) if (node.type === "box" && node.attrs.styleRef) used.add(node.attrs.styleRef);
    // The default stays in use unless this same change replaces it.
    const defaultRef = patch.boxStyleRef === undefined ? appearance.defaults.boxStyleRef : patch.boxStyleRef ?? undefined;
    if (defaultRef) used.add(defaultRef);
    for (const [name, style] of Object.entries(patch.boxStyles)) {
      if (!/^[A-Za-z0-9._-]{1,80}$/.test(name)) throw new Error(`框样式名“${name}”只能使用字母、数字、点、短横和下划线。`);
      if (style === null) {
        if (used.has(name)) throw new Error(`框样式 ${name} 仍在使用，请先给这些框换样式。`);
        delete styles[name];
      } else {
        // Written again whole, it stays the same kind's and for the same names unless they are written too.
        const { basedOn, appliesTo } = styles[name] ?? {};
        styles[name] = { ...(typeof style === "string" ? {} : { ...(appliesTo ? { appliesTo } : {}), ...(basedOn ? { basedOn } : {}) }), ...agentBoxStyle(name, style, appearance.body.fontSizePt, chalkLeeDocumentPalette(appearance.design?.css)) };
      }
    }
    if (Object.keys(styles).length) appearance.boxStyles = styles;
    else delete appearance.boxStyles;
  }
  if (patch.questionStyles) {
    const styles = { ...appearance.questionStyles };
    const used = new Set<string>([appearance.defaults.questionStyleRef]);
    const visit = (node: any) => { if ((node.type === "question" || node.type === "questionGroup") && node.attrs?.styleRef) used.add(node.attrs.styleRef); node.content?.forEach(visit); };
    next.content.content.forEach(visit);
    for (const [name, style] of Object.entries(patch.questionStyles)) {
      if (!/^[A-Za-z0-9._-]{1,80}$/.test(name)) throw new Error(`题目样式名“${name}”只能使用字母、数字、点、短横和下划线。`);
      if (style === null) {
        if (used.has(name)) throw new Error(`题目样式 ${name} 仍在使用，请先用 question_update 给这些题换样式。`);
        delete styles[name];
      } else styles[name] = structuredClone(style);
    }
    appearance.questionStyles = styles;
  }
  if (patch.boxStyleRef === null) delete appearance.defaults.boxStyleRef;
  else if (patch.boxStyleRef !== undefined) {
    if (!appearance.boxStyles?.[patch.boxStyleRef]) throw new Error(`没有名为 ${patch.boxStyleRef} 的框样式，请先在 boxStyles 中定义。`);
    appearance.defaults.boxStyleRef = patch.boxStyleRef;
  }
  if (patch.headerFooter === null) delete appearance.headerFooter;
  else if (patch.headerFooter !== undefined) {
    const { header, footer, ...shared } = structuredClone(patch.headerFooter);
    const headerFooter: ChalkLeeHeaderFooter = shared;
    for (const [place, written] of [["header", header], ["footer", footer]] as const) {
      if (!written) continue;
      const { style, ...line } = written;
      // Teachers and the model may write the fields by their Chinese names.
      for (const slot of CHALKLEE_RUNNING_SLOTS) if (typeof line[slot] === "string") line[slot] = chalkLeeRunningTextFromEditing(line[slot]!);
      headerFooter[place] = style === undefined ? line : { ...line, style: typeof style === "string" ? agentRunningPreset(place, style) : style };
    }
    for (const even of [headerFooter.evenHeader, headerFooter.evenFooter]) {
      for (const slot of CHALKLEE_RUNNING_SLOTS) if (even && typeof even[slot] === "string") even[slot] = chalkLeeRunningTextFromEditing(even[slot]!);
    }
    appearance.headerFooter = headerFooter;
  }
  if (patch.cover === null) delete appearance.cover;
  else if (patch.cover !== undefined) {
    const { style, ...cover } = structuredClone(patch.cover);
    const resolved = typeof style === "string" ? agentCoverPreset(style) : style;
    appearance.cover = resolved && Object.keys(resolved).length ? { ...cover, style: resolved } : cover;
  }
  if (patch.tableOfContents === null) delete appearance.tableOfContents;
  else if (patch.tableOfContents !== undefined) {
    const { style, ...toc } = structuredClone(patch.tableOfContents);
    // A contents page added without a look of its own takes its template's, as one added on the paper does.
    // The template taken with it, else the one the document is in: a built-in one or the teacher's own.
    const template = style === undefined && !appearance.tableOfContents
      ? (patch.layout ?? patch.template ?? (appearance.design?.name ? CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === chalkLeeLayoutNameNow(appearance.design!.name!)) : undefined))?.tableOfContentsStyle : undefined;
    const resolved = typeof style === "string" ? agentTocPreset(style) : style ?? template;
    appearance.tableOfContents = resolved && Object.keys(resolved).length ? { ...toc, style: resolved } : toc;
  }
  if (patch.pageDecorations !== undefined) {
    // The seal and watermark have settings of their own, and what is in 装饰 is in `decorations`: they stay.
    const own = (item: ChalkLeePageDecoration) => isChalkLeeSeal(item) || isChalkLeeWatermark(item) || isChalkLeePagePicture(item) || chalkLeeDecorationPresetOf(item) !== null;
    const decorations = [...(patch.pageDecorations ?? []).flatMap(agentPageDrawing).filter(item => !own(item)), ...(appearance.pageDecorations ?? []).filter(own)];
    if (decorations.length > CHALKLEE_PAGE_DECORATION_LIMIT) throw new Error(`页面装饰最多 ${CHALKLEE_PAGE_DECORATION_LIMIT} 个，密封线、水印和“装饰”里的也算在内：请少画几个。`);
    if (decorations.length) appearance.pageDecorations = decorations;
    else delete appearance.pageDecorations;
  }
  if (patch.headingNumbering !== undefined) setAgentHeadingNumbering(next, patch.headingNumbering);
  if (patch.hideCitations === true) appearance.hideCitations = true;
  else if (patch.hideCitations === false) delete appearance.hideCitations;
  if (patch.tableStyle !== undefined) {
    setAgentTableStyle(next, patch.tableStyle, patch.design !== undefined || Boolean(patch.cssEdits?.length || patch.appendCss?.trim()));
  }
  if (patch.solutionLabels !== undefined) {
    const labels = chalkLeeSolutionLabelsSettled(patch.solutionLabels && { ...appearance.solutionLabels, ...patch.solutionLabels, words: patch.solutionLabels.words === null ? null : { ...appearance.solutionLabels?.words, ...patch.solutionLabels.words }, place: (patch.solutionLabels.place ?? appearance.solutionLabels?.place) === "number" ? "number" : null }, chalkLeeUnsetSolutionLabels(appearance.design?.css));
    if (labels) appearance.solutionLabels = labels;
    else delete appearance.solutionLabels;
  }
  if (patch.citationStyle !== undefined) {
    const style = chalkLeeCitationStyleSettled(patch.citationStyle && { ...appearance.citationStyle, ...patch.citationStyle });
    if (style) appearance.citationStyle = style;
    else delete appearance.citationStyle;
  }
  if (patch.answerBracket === "stem") delete appearance.answerBracket;
  else if (patch.answerBracket !== undefined) appearance.answerBracket = patch.answerBracket;
  if (patch.answerBracketWidth === null) delete appearance.answerBracketWidth;
  else if (patch.answerBracketWidth !== undefined) appearance.answerBracketWidth = patch.answerBracketWidth;
  if (patch.answersInStem === null) delete appearance.answersInStem;
  else if (patch.answersInStem !== undefined) {
    const { color, fontWeight } = { ...appearance.answersInStem, ...patch.answersInStem };
    appearance.answersInStem = { ...color ? { color } : {}, ...fontWeight === "normal" ? { fontWeight } : {} };
  }
  if (patch.subquestionSolutions === "together") delete appearance.subquestionSolutions;
  else if (patch.subquestionSolutions) appearance.subquestionSolutions = patch.subquestionSolutions;
  if (patch.mathFont === "own") delete appearance.mathFont;
  else if (patch.mathFont) appearance.mathFont = patch.mathFont;
  if (patch.mathLine === "own") delete appearance.mathLine;
  else if (patch.mathLine) appearance.mathLine = patch.mathLine;
  if (patch.answerSpaceStyle === null) delete appearance.answerSpaceStyle;
  else if (patch.answerSpaceStyle !== undefined) appearance.answerSpaceStyle = patch.answerSpaceStyle;
  if (patch.answerSpaceAmount === "normal") delete appearance.answerSpaceAmount;
  else if (patch.answerSpaceAmount !== undefined) appearance.answerSpaceAmount = patch.answerSpaceAmount;
  // As the rows in 正文和其他 and on 表格 do: written on each picture or table, and kept for those put in later.
  if (patch.pictureAlign !== undefined) { appearance.pictureAlign = patch.pictureAlign; alignAgentBlocks(next, "pictures", patch.pictureAlign); }
  if (patch.tableAlign !== undefined) { appearance.tableAlign = patch.tableAlign; alignAgentBlocks(next, "tables", patch.tableAlign); }
  if (patch.showDifficulty === true) appearance.showDifficulty = true;
  else if (patch.showDifficulty === false) delete appearance.showDifficulty;
  if (patch.difficultyStyle !== undefined) {
    // One colour and colouring by difficulty take each other's place: the one asked for now stays.
    const asked = patch.difficultyStyle;
    const kept = asked && { ...appearance.difficultyStyle, ...(asked.color ? { colorBy: undefined } : {}), ...(asked.colorBy ? { color: undefined } : {}) };
    const style = chalkLeeDifficultyStyleSettled(asked && { ...kept, ...asked });
    if (style) appearance.difficultyStyle = style;
    else delete appearance.difficultyStyle;
  }
  if (patch.questionNumbering === null) delete appearance.questionNumbering;
  else if (patch.questionNumbering !== undefined) {
    // The numbers' column and where subquestions start are the paper's: they stay unless written.
    const given = typeof patch.questionNumbering === "string" ? agentQuestionNumberingPreset(patch.questionNumbering) : patch.questionNumbering;
    if (given.subLook !== undefined) setAgentSubNumberLook(next, given.subLook);
    const { slotPt, subIndent, subFontWeight, subColor, subFrame, subGapPt, subLook, subStyle, ...paper } = appearance.questionNumbering ?? {};
    const { slotPt: column = slotPt, subIndent: indent = subIndent, subFontWeight: subWeight = subFontWeight, subColor: subInk = subColor,
      subFrame: surface = subFrame, subGapPt: gap = subGapPt, subLook: _choice, subStyle: writing = subStyle, ...written } = given;
    const partsOnly = typeof patch.questionNumbering !== "string" && Object.keys(patch.questionNumbering).every(key => key.startsWith("sub"));
    const numbering: ChalkLeeQuestionNumbering = { ...partsOnly ? paper : {}, ...written, ...column ? { slotPt: column } : {}, ...indent ? { subIndent: true } : {},
      ...subLook ? { subLook } : {}, ...writing ? { subStyle: writing } : {},
      ...subWeight ? { subFontWeight: subWeight } : {}, ...subInk ? { subColor: subInk } : {}, ...surface ? { subFrame: surface } : {}, ...gap != null ? { subGapPt: gap } : {} };
    if (Object.keys(numbering).length) appearance.questionNumbering = numbering;
    else delete appearance.questionNumbering;
  }
}
