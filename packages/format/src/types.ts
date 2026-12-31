import type { ChalkLeeDifficulty } from "./kinds";
import type { ChalkLeeTableHeaderWords, ChalkLeeCategoryNumberBadge, ChalkLeeParagraphLook, ChalkLeeSolutionLabelWords, ChalkLeeStyleTable } from "./styleTable";
/** `chalklee/0.3` files store only the appearance items a document changed; `chalklee/0.2` files, still read, stored all. */
export const CHALKLEE_SCHEMA_VERSION = "chalklee/0.3" as const;
export const CHALKLEE_FORMAT_VERSION = "0.1" as const;
export const CHALKLEE_MEDIA_TYPE = "application/vnd.chalklee+zip" as const;

export type ChalkLeeSchemaVersion = typeof CHALKLEE_SCHEMA_VERSION;

export type ChalkLeeId = string;
export type ChalkLeeTextAlign = "left" | "center" | "right" | "justify";
export type ChalkLeeOptionLayout = "auto" | "inline" | "one-column" | "two-column" | "four-column";

export type ChalkLeeDocument = {
  schemaVersion: ChalkLeeSchemaVersion;
  id: ChalkLeeId;
  metadata: ChalkLeeMetadata;
  content: ChalkLeeRootNode;
  appearance: ChalkLeeAppearance;
  provenance?: ChalkLeeProvenance;
};

/** Longest note a document or question keeps, in characters. */
export const CHALKLEE_NOTE_MAX_LENGTH = 2000;

/** Longest citation a document or question keeps, in characters, such as 2018 蛟川二模. */
export const CHALKLEE_CITATION_MAX_LENGTH = 40;
/** Plain text limit for the heading a question's frame prints after its number. */
export const CHALKLEE_QUESTION_TITLE_MAX_LENGTH = 40;

/** An inherited exam location. A null region rules out a local fallback. The optional
 * citation identifies a shortened label that lost information from the original. */
export type ChalkLeeRegionSource = {
  from: "setting" | "citation" | "heading" | "file" | "folder";
  region: string | null;
  citation?: string;
};

export type ChalkLeeMetadata = {
  title: string;
  /** Empty strings keep subject, year, grade and region blank. Omit each to detect it. */
  subject?: string;
  language?: string;
  tags?: string[];
  /** Exam year set by the teacher; without it the year is read from the title, file name or folders. */
  year?: number | "";
  /** School grade 1–12 set by the teacher, read the same way when absent. */
  grade?: number | "";
  /** The teacher's own note on the document, such as which school set the paper, when and how the class did. */
  note?: string;
  /**
   * Where the document's questions come from, in short, as 2018 蛟川二模. Not printed on its own questions; a question
   * copied into another document takes it as its `citation` when it has none of its own.
   * Omission allows detection from the file name and title. An empty string keeps it blank.
   */
  citation?: string;
  /** Explicit exam region, as 浙江 or 浙江/杭州. An empty string keeps it blank. */
  region?: string;
  regionSource?: ChalkLeeRegionSource;
  /**
   * The document's knowledge is marked on its blocks (`knowledge`), by ChalkLee AI or the teacher: only those are
   * reusable knowledge. Omitted, ChalkLee finds it by the headings and questions, as in an older document.
   */
  knowledgeMarked?: boolean;
  createdAt: string;
  updatedAt: string;
};

/**
 * A piece of knowledge starting at this top-level heading, paragraph or box: an explanation, a method or a definition
 * (考点讲解、方法总结、定义) a teacher may reuse in another document, as in a question bank. It runs to `lastBlockId`, or
 * without one to the next question, the next mark or the next heading at this one's level or above; never into a
 * question. Read only in a document whose `metadata.knowledgeMarked` is true.
 */
export type ChalkLeeKnowledgeMark = {
  /** What it teaches, when the block's own words do not say it well, as 带电粒子在磁场中的运动. */
  title?: string;
  /**
   * The knowledge points it teaches, in the names questions are tagged with; omitted, those of the questions after it.
   * A grade among them (八年级, 初二) is not a knowledge point: as on a question, it sets the grade it is for, which is
   * otherwise its document's.
   */
  tags?: string[];
  /** The id of the last top-level block it takes. */
  lastBlockId?: ChalkLeeId;
  /** On a framed block of a kind of knowledge (`kind`), which is in the question bank by itself: taken out of it. */
  removed?: true;
};

export type ChalkLeeRootNode = {
  type: "doc";
  content: ChalkLeeBlockNode[];
};

export type ChalkLeeBlockNode =
  | ChalkLeeParagraphNode
  | ChalkLeeHeadingNode
  | ChalkLeeImageNode
  | ChalkLeeGraphicNode
  | ChalkLeeBlockMathNode
  | ChalkLeeTableNode
  | ChalkLeePageBreakNode
  | ChalkLeeDividerNode
  | ChalkLeeAnswerLinesNode
  | ChalkLeeBoxNode
  | ChalkLeeQuestionNode
  | ChalkLeeQuestionGroupNode;

/**
 * A titled, framed block in a handout, such as 学习目标, 定义, 注意, 例题 or 随堂练习: the only kind of frame, a
 * single question framed being a box holding it. It holds ordinary content and questions, but no headings or other
 * boxes. Questions in it are numbered with the rest of the document, unless its style numbers it by its title
 * (`frame.numbered`, 例1). Its look comes from `appearance.boxStyles`.
 */
export type ChalkLeeBoxNode = {
  type: "box";
  attrs: {
    id: ChalkLeeId;
    styleRef?: string;
    /** This box's title; omit to use the style's label, "" hides it. */
    label?: string;
    /**
     * What kind of block it is (知识要点, 方法, 注意), whatever title it prints, so one whose title was cleared or changed
     * is still its kind. Absent in documents before 0.7, where its title says.
     */
    kind?: string;
    /** Its `styleRef` is this block's alone: the others of its kind have another, and it keeps its own when theirs changes. */
    ownStyle?: true;
    knowledge?: ChalkLeeKnowledgeMark;
    /**
     * What it holds flows in columns under its title, as practice set beside a page of explanation in one column. On a
     * paper in columns of its own it is ignored.
     */
    columns?: ChalkLeeColumns;
    /**
     * Set beside the text after it, on the left or the right, as a short note beside a list: the lines that follow wrap
     * round it until they pass it. It starts the page it is on whole. Absent: on a line of its own.
     */
    layout?: "wrap-left" | "wrap-right";
    /** Its width beside the text, in points; absent, as wide as its words need, up to half the column. */
    widthPt?: number;
  };
  content: ChalkLeeBoxContentBlock[];
};

export type ChalkLeeBoxContentBlock = ChalkLeeQuestionContentBlock | ChalkLeeQuestionNode | ChalkLeeQuestionGroupNode;

export type ChalkLeeQuestionContentBlock =
  | ChalkLeeParagraphNode
  | ChalkLeeImageNode
  | ChalkLeeGraphicNode
  | ChalkLeeBlockMathNode
  | ChalkLeeTableNode
  | ChalkLeeAnswerLinesNode;

export type ChalkLeeCellContentBlock = ChalkLeeParagraphNode | ChalkLeeImageNode | ChalkLeeBlockMathNode | ChalkLeeTableNode;

export type ChalkLeeParagraphNode = {
  type: "paragraph";
  attrs: ChalkLeeParagraphAttrs;
  content?: ChalkLeeInlineNode[];
};

/**
 * 制表位: where the text after a tab character goes, measured from the edge the paragraph's left indent is measured from.
 * The text starts there, or with `align` is centred on it or ends at it. A paragraph's stops are in order, no two alike.
 */
export type ChalkLeeTabStop = { positionPt: number; align?: "center" | "right" };

/** Start a calculation, join the preceding one, or end a manual selection before further steps. */
export type ChalkLeeAlignEquals = "start" | "with" | "last";

export type ChalkLeeParagraphAttrs = {
  alignEquals?: ChalkLeeAlignEquals;
  id: ChalkLeeId;
  /** Ordinary body text, excluded from automatic grouping with a following question. */
  separateFromQuestion?: boolean;
  textAlign?: ChalkLeeTextAlign;
  indentLeftPt?: number;
  indentRightPt?: number;
  firstLineIndentPt?: number;
  /** 首行缩进 in characters of its own words, which it follows when their size changes; drawn rather than the points beside it. */
  firstLineIndentChars?: number;
  tabStops?: ChalkLeeTabStop[];
  listType?: "bullet" | "ordered";
  /** Restart an ordered list at this number; subsequent items omit it. */
  listStart?: number;
  /** What the paragraph is for (e.g. "subtitle", "byline", "key"), so document CSS can style it by use. */
  role?: string;
  lineHeight?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  knowledge?: ChalkLeeKnowledgeMark;
};

export type ChalkLeeHeadingNode = {
  type: "heading";
  attrs: {
    id: ChalkLeeId;
    level: 1 | 2 | 3 | 4 | 5 | 6;
    /** What the heading is for, as for paragraphs. */
    role?: string;
    textAlign?: ChalkLeeTextAlign;
    indentLeftPt?: number;
    indentRightPt?: number;
    firstLineIndentPt?: number;
    firstLineIndentChars?: number;
    tabStops?: ChalkLeeTabStop[];
    lineHeight?: number;
    spaceBeforePt?: number;
    spaceAfterPt?: number;
    knowledge?: ChalkLeeKnowledgeMark;
    /**
     * How many characters at the start of its words are drawn as its number, a part of their own (专题复习 | 平面向量);
     * 0 draws none apart. Absent, a number typed at its start is that part: 第1讲 第三章 专题二 题型一： 一、 （一） 1. 1.2.
     */
    numberLength?: number;
    /** Left out of the table of contents, with the headings under it; absent, it is listed. */
    omitFromContents?: true;
  };
  content?: ChalkLeeInlineNode[];
};

export type ChalkLeeImageNode = {
  type: "image";
  attrs: ChalkLeeImageAttrs;
};

export type ChalkLeeInlineImageNode = {
  type: "imageInline";
  attrs: ChalkLeeImageAttrs;
  marks?: ChalkLeeMark[];
};

/** A position on the paper. A missing blockId measures from the owning question or body image.
 * textOffset counts positions in the paragraph, so a rewrapped line follows its text. */
export type ChalkLeePictureAnchor = {
  blockId?: ChalkLeeId;
  textOffset?: number;
  offsetPt: number;
  side: "left" | "right" | "center";
  insetPt: number;
};

export type ChalkLeeSvgLabel = string | { latex: string };
export type ChalkLeeImageAttrs = {
  id: ChalkLeeId;
  assetId: ChalkLeeId;
  /** Text runs and complete formulas in the SVG asset's reading order. Each placement owns its edits. */
  svgText?: ChalkLeeSvgLabel[];
  alt?: string;
  caption?: string;
  widthPt?: number;
  heightPt?: number;
  textAlign?: Exclude<ChalkLeeTextAlign, "justify">;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  layout?: "block" | "wrap-left" | "wrap-right";
  /** Distance inward from the aligned edge of the text column, in points. */
  insetPt?: number;
  /** Space above the picture at its flow position, in points. */
  offsetYPt?: number;
  /** A wrapped picture placed by dragging or with the arrow keys: it may reach past its region, beside the options, the
   * solutions and the following questions, which flow around it. It stays in its own region; `offsetYPt` is measured
   * from its place there. */
  freeFloat?: boolean;
  /** A picture placed free beside the question just before its own: that question's id. It is drawn from that
   * question's top, `offsetYPt` below it, and still belongs to its own region. Once another block comes between, the
   * picture is placed in its own region again. */
  besideQuestionId?: ChalkLeeId;
  /** A reference on any page. It never changes which question contains this picture. */
  pictureAnchor?: ChalkLeePictureAnchor;
  /** A separate placement chosen while the usual anchor is hidden. */
  studentAnchor?: ChalkLeePictureAnchor;
  /** Presentation only: images remain children of their own questions. */
  imagePairId?: ChalkLeeId;
  /** Shown, printed and exported instead of the original, which `assetId` keeps. */
  redraw?: ChalkLeeImageRedraw;
};

/** A clear drawing of a blurry picture, with the source it was drawn from so it can still be changed. */
export type ChalkLeeImageRedraw = {
  /** The TikZ picture `svg` was drawn from. */
  tikz: string;
  /** One complete SVG the size of the original picture, kept as drawn even when the engine changes. */
  svg: string;
  /** Text size `svg` was drawn with, so a change to one part leaves the other labels as they are; default 10.5. */
  fontSizePt?: number;
  /** How many times as wide as in `tikz` its lines are, kept for the same reason; default 1. */
  lineScale?: number;
  /** The same for how long its dashes are and how far apart the lines and dots of its patterns; default 1. */
  spacingScale?: number;
};

/**
 * A drawing written as SVG, such as a cover, a banner, a concept map or a step-by-step animated explanation.
 * It shows as a picture: its own SMIL and CSS animations play on screen, nothing in it runs or loads.
 */
export type ChalkLeeGraphicNode = {
  type: "graphic";
  attrs: {
    id: ChalkLeeId;
    /** One complete SVG with a viewBox; it scales to its width and keeps its proportions. */
    svg: string;
    /** What print, PDF and Word show, such as an animation's last frame; without it, the drawing as it starts. */
    printSvg?: string;
    /** Share of the text width, 10–100; default 100. */
    widthPercent?: number;
    textAlign?: Exclude<ChalkLeeTextAlign, "justify">;
    alt?: string;
    caption?: string;
    /**
     * Set beside the text after it, on the left or the right, as a graph beside the lines explaining it: they wrap round
     * it until they pass it. Absent: on a line of its own, placed by `textAlign`.
     */
    layout?: "wrap-left" | "wrap-right";
  };
};

export type ChalkLeeBlockMathNode = {
  type: "blockMath";
  attrs: {
    alignEquals?: ChalkLeeAlignEquals;
    id: ChalkLeeId;
    latex: string;
    textAlign?: Exclude<ChalkLeeTextAlign, "justify">;
  };
};

export type ChalkLeeTableNode = {
  type: "table";
  attrs: {
    id: ChalkLeeId;
    widthPt?: number;
    columnWidthsPt?: number[];
    /** Omit cell borders on print and export; useful for aligned arithmetic grids and figure rows. */
    borderless?: boolean;
    /** This table drawn its own way, in place of the document's `appearance.tableStyle`. */
    style?: ChalkLeeTableStyle;
    /** Where a table narrower than the line stands across it; absent: at the left. */
    align?: "center" | "right";
  };
  content: ChalkLeeTableRowNode[];
};

export type ChalkLeeTableRowNode = {
  type: "tableRow";
  attrs: {
    id: ChalkLeeId;
    heightPt?: number;
    /** Repeat this leading row at the top of every continuation page. */
    repeatAsHeader?: boolean;
  };
  content: ChalkLeeTableCellNode[];
};

export type ChalkLeeTableCellNode = {
  type: "tableCell";
  attrs: {
    id: ChalkLeeId;
    colspan?: number;
    rowspan?: number;
  };
  content: ChalkLeeCellContentBlock[];
};

export type ChalkLeePageBreakNode = {
  type: "pageBreak";
  attrs: {
    id: ChalkLeeId;
    /**
     * On a page in columns, what follows starts in this column of its sheet (2 for the second) instead of a new page. It
     * goes straight on where the text before already reaches that column, and on a page in fewer columns the last one
     * counts; in one column it does nothing. Only in the body itself. A file with it requires `column-start`.
     */
    column?: number;
  };
};

/** A thin rule across the text width that separates parts of the body. */
export type ChalkLeeDividerNode = {
  type: "divider";
  attrs: { id: ChalkLeeId };
};

/**
 * Room a student writes in: ruled lines, as for a composition, or blank rows, as for a worked answer. Each line may
 * carry printed words, such as a letter's greeting and closing, written on the line.
 */
export type ChalkLeeAnswerLinesNode = {
  type: "answerLines";
  /**
   * `spacingPt`: distance between lines; the paper's 24pt when absent. `style`: `blank` leaves the rows unruled, the
   * space under a question for working it out; ruled when absent, which is also how ChalkLee before 0.4 shows it.
   */
  attrs: {
    id: ChalkLeeId; spacingPt?: number; style?: "blank";
    /** The lines fill the room under their question: as the teacher makes it taller or shorter, it gains or loses rows. */
    fill?: true;
    /** @deprecated How files before 2026-10-24 gave the lines; read as that many empty lines and never written. */
    count?: number;
  };
  content?: ChalkLeeAnswerLineNode[];
};

export type ChalkLeeAnswerLineNode = {
  type: "answerLine";
  attrs?: { id?: ChalkLeeId };
  content?: ChalkLeeInlineNode[];
};

export type ChalkLeeInlineNode =
  | ChalkLeeTextNode
  | ChalkLeeInlineImageNode
  | ChalkLeeHardBreakNode
  | ChalkLeeInlineMathNode
  | ChalkLeeBlankNode;

export type ChalkLeeTextNode = {
  type: "text";
  text: string;
  marks?: ChalkLeeMark[];
};

export type ChalkLeeHardBreakNode = { type: "hardBreak" };

export type ChalkLeeInlineMathNode = {
  type: "mathInline";
  attrs: { latex: string };
};

export type ChalkLeeBlankNode = {
  type: "blank";
  attrs: {
    id: ChalkLeeId;
    label?: string;
    widthPt?: number;
    /**
     * In a question, kept as written and not shown: the question's answer goes in its `questionAnswer`. Outside the
     * questions, the words the line stands for, formulas in `$…$`: papers with answers print them on the line.
     */
    answer?: string;
    /** A box or a circle to write in, as primary-school papers print “□+□=□” or “10 ○ 9”; a line when absent. */
    shape?: "box" | "circle";
  };
};

export type ChalkLeeMark =
  | { type: "bold" | "italic" | "strike" | "superscript" | "subscript" }
  | {
      type: "underline";
      attrs?: {
        /** 波浪线; a straight line when absent. */
        style?: "wavy";
      };
    }
  | {
      type: "textStyle";
      attrs: {
        fontFamily?: string;
        fontSizePt?: number;
        color?: string;
        backgroundColor?: string;
        /** Not bold where the text would be by default, as in a heading. */
        fontWeight?: "normal";
        /** 着重号: a dot under each character. */
        emphasis?: "dot";
      };
    }
  | {
      type: "link";
      attrs: {
        href: string;
        title?: string;
      };
    };

export type ChalkLeeQuestionNode = {
  type: "question";
  attrs: ChalkLeeQuestionAttrs;
  /**
   * Stem, options, room to write in, answer and analysis, in that order. The room (`answerLines`) is a part of its own
   * after the options, where a question with options has its students work it out; a question without options has it at
   * the end of its stem. A file with it requires `answer-space-after-options`.
   */
  content: [ChalkLeeQuestionStemNode, ...Array<ChalkLeeOptionGroupNode | ChalkLeeAnswerLinesNode | ChalkLeeQuestionAnswerNode | ChalkLeeQuestionAnalysisNode>];
};

export type ChalkLeeQuestionGroupNode = {
  type: "questionGroup";
  attrs: ChalkLeeQuestionAttrs;
  content: [ChalkLeeQuestionMaterialNode, ...Array<ChalkLeeOptionGroupNode | ChalkLeeSubQuestionListNode | ChalkLeeQuestionAnswerNode | ChalkLeeQuestionAnalysisNode>];
};

export type ChalkLeeQuestionAttrs = {
  id: ChalkLeeId;
  /**
   * The 题类 the question belongs to, by which kind it is: 1 for the first, 2 for the second… What the kind is called
   * (例题, 练习) and how it numbers its questions (例1, 例2, apart from the paper's numbers) are said by
   * `appearance.styles.categories` and its looks by the `q.<n>` styles, so a question keeps its kind in any template.
   * Omitted, the question is a plain 题目 numbered with the paper.
   */
  category?: number;
  /** How a question is answered, as converters and documents before ChalkLee 0.4 say it. ChalkLee turns it into `typeName` as it reads a file and never writes it. */
  kind?: string;
  number: ChalkLeeQuestionNumber;
  sourceBlankId?: ChalkLeeId;
  score?: number;
  difficulty?: ChalkLeeDifficulty;
  /** The type teachers call it, as 实验探究题; omitted, it follows the section heading, then the question's shape. */
  typeName?: string;
  tags?: string[];
  /** Suppress the automatic year or grade when the corresponding tag is absent. */
  yearUnset?: true;
  gradeUnset?: true;
  /** A question style for its spacing and page breaks; frames are boxes. */
  styleRef?: string;
  /**
   * The teacher's note on this copy of the question, such as how a class did on it: plain text shown under the question,
   * printed and exported only when asked for. Not part of what the question says, so it stays with the copy.
   */
  note?: string;
  /**
   * Where the question comes from, in short, as 2018 蛟川二模: printed in brackets after its number. Only on a question
   * of the paper, not a subquestion; it stays with the copy and is not part of what the question says.
   * Omission inherits the document citation. An empty string suppresses inheritance for this question.
   */
  citation?: string;
  /** Explicit exam region, as 浙江 or 浙江/杭州. An empty string keeps it blank. */
  region?: string;
  /** "document" follows the current paper even if an old file name suggests a national exam. */
  regionSource?: ChalkLeeRegionSource | "document";
  /** Older copies of national and cross-province papers. */
  nonRegional?: true;
  /**
   * A heading of the question's own, as 整体代入求值: printed after its number on the frame its class draws (例1
   * 整体代入求值), and not shown where the class draws none. Plain text; it stays with the question wherever it goes.
   */
  title?: string;
  /**
   * `none`: the teacher took away the room a student's paper gives this question to work it out, and it gets none.
   * Omitted, a worked question with no room of its own gets blank rows when a paper is shown or put out without answers.
   */
  answerSpace?: "none";
  /**
   * Blank room left under the question, below its lines to write on, on a paper that prints no answers under its
   * questions. Room at the foot of a page is not carried on to the next. When absent, the question has at least the
   * height of `solvedRoomPt`, its lines counted in; 0 keeps none.
   */
  roomPt?: number;
  /** The same on a paper that prints the answers under the questions, below them. */
  solvedRoomPt?: number;
  /** What this question alone looks like, over its class's; what it leaves out follows the class. */
  ownLook?: ChalkLeeQuestionOwnLook;
};

/**
 * One question's own look: its frame ("" for none), how its number is drawn ("none" as words), the space before it and
 * how its words are written.
 */
export type ChalkLeeQuestionOwnLook = {
  boxStyleRef?: string;
  numberLook?: "none" | "filled" | "duo" | "slash" | "pill" | "outline";
  color?: string;
  labelColor?: string;
  brackets?: boolean;
  spaceBeforePt?: number;
  /** Over what its class sets for the question and for its parts; answers with a colour of their own keep it. */
  text?: ChalkLeeBlockText;
};

/**
 * `continue`, for a question group only: the group shows no number and takes none; its subquestions take the
 * paper's numbers, written as the paper's questions are, as a reading passage's questions run on from the
 * questions before it. A question reads it as `auto`.
 *
 * With `start`, the numbers begin again here: the question takes that place, 1 for a section numbered from 1, and the
 * ones after it count on until the next with a `start`. The paper's numbers and each class's (例1) begin again apart. A
 * file with it requires `question-number-start`.
 */
export type ChalkLeeQuestionNumber = (
  | { mode: "auto" }
  | { mode: "fixed"; label: string }
  | { mode: "none" }
  | { mode: "continue" }
) & { start?: number };

export type ChalkLeeQuestionStemNode = {
  type: "questionStem";
  attrs: { id: ChalkLeeId };
  content: ChalkLeeQuestionContentBlock[];
};

export type ChalkLeeQuestionMaterialNode = {
  type: "questionMaterial";
  attrs: { id: ChalkLeeId };
  content: ChalkLeeQuestionContentBlock[];
};

export type ChalkLeeOptionGroupNode = {
  type: "optionGroup";
  attrs: {
    id: ChalkLeeId;
    layout?: ChalkLeeOptionLayout;
    styleRef?: string;
  };
  content: ChalkLeeOptionNode[];
};

export type ChalkLeeOptionNode = {
  type: "option";
  attrs: {
    id: ChalkLeeId;
    label: string;
    styleRef?: string;
  };
  content: ChalkLeeQuestionContentBlock[];
};

export type ChalkLeeQuestionAnswerNode = {
  type: "questionAnswer";
  attrs: {
    id: ChalkLeeId;
    styleRef?: string;
    /** Written by ChalkLee AI and not yet checked by the teacher; shown as “答案（AI）”. */
    origin?: "ai";
  };
  content: ChalkLeeQuestionContentBlock[];
};

export type ChalkLeeQuestionAnalysisNode = {
  type: "questionAnalysis";
  attrs: {
    id: ChalkLeeId;
    styleRef?: string;
    /** Written by ChalkLee AI and not yet checked by the teacher; shown as “解析（AI）”. */
    origin?: "ai";
  };
  content: ChalkLeeQuestionContentBlock[];
};

export type ChalkLeeSubQuestionListNode = {
  type: "subQuestionList";
  attrs: {
    id: ChalkLeeId;
    /** Subquestions side by side in columns of one width, this many to a row; one under another without it. */
    columns?: 2 | 3 | 4;
    /** In columns, the first row stands on the line of a short stem, as “计算：（1）…（2）…”, and the rows under it line up with it. */
    besideStem?: true;
  };
  /** Unnumbered material may introduce the next part(s) without ending this group. */
  content: (ChalkLeeQuestionNode | ChalkLeeQuestionMaterialNode)[];
};

/**
 * How tables are drawn — the document's (`appearance.tableStyle`) or one table's own (`table.attrs.style`) — except
 * those drawn without lines (`borderless`): `grid` thin lines everywhere,
 * `threeLine` a heavy rule above and below and a thin one under the header with no lines down, `header` lines with the
 * header on a pale ground of the colour, `stripes` rules across only with every other row on a pale ground, `frame` a
 * heavy outer frame round thin inner lines. `filled` sets the header of `header` and `stripes` in white on the colour
 * itself; `ruled` adds a fine line between the rows of `threeLine`. `header` says which cells head the table: the first `row` (absent), the
 * first `column`, `both`, or `none`. Absent `look` is `grid`; absent `color`, grid, three-line and frame lines are
 * near-black and the others take the template's main colour.
 */
export interface ChalkLeeTableStyle {
  look?: "grid" | "threeLine" | "header" | "stripes" | "frame";
  color?: string;
  header?: "row" | "column" | "both" | "none";
  filled?: boolean;
  ruled?: boolean;
  /** The ground of the header alone, in any look; absent, as the look draws it. Its words turn white on a dark one. */
  headerFill?: string;
  /** How wide its ordinary lines are, 0.75 where absent; a look's heavier and finer lines keep their proportion to it. */
  lineWidthPt?: number;
  /** The room above and below the words of a cell, 0 to 24 pt, with 1.5 more at their sides; absent, 3.75. */
  cellPaddingPt?: number;
  /** `false`: the lines of `grid` and `header` between the cells alone, none round the table. */
  outline?: boolean;
  /** The face, size, weight and colour of the header's words, over what the look gives them. */
  headerWords?: ChalkLeeTableHeaderWords;
  /** The words of the `header`, or of `all` cells, centred where a paragraph has no alignment of its own; absent, at the left. */
  cellAlign?: "header" | "all";
}

/** At the right end of the stem's last line, or before the question's number, as "（　　）1.". */
export type ChalkLeeAnswerBracketPlace = "right" | "beforeNumber";

/**
 * How a question's citation is printed after its number: `paren` （2018 蛟川二模）, `bracket` 【2018 蛟川二模】,
 * `small` in brackets, smaller and grey, `tag` the words on a pale label of its colour, or `outline` in a thin
 * rounded outline. Absent `look` is `paren`; absent `color`, brackets take the colour of the words, small ones grey,
 * and a label or outline the template's main colour.
 */
export interface ChalkLeeCitationStyle {
  look?: "paren" | "bracket" | "small" | "tag" | "outline";
  color?: string;
}

/**
 * How a printed difficulty looks: `stars` ★★★, `rated` ★★★☆☆ out of five, `dots` ●●●○○, `meter` a bar of five cells
 * filled up to it, `words` 〔中档〕, or `tag`, the word on a small coloured label. Absent `look` is `stars`; absent
 * `color`, stars, dots, the bar and words take the colour of the words and a tag the template's main colour.
 */
export interface ChalkLeeDifficultyStyle {
  look?: "stars" | "rated" | "dots" | "meter" | "words" | "tag";
  color?: string;
  /** `level`: each difficulty in its own colour, 易 blue to 难 red, in place of `color`. */
  colorBy?: "level";
}

/** A look the document's CSS designed for one thing, kept whole: what drew it, and the number settings that went with it. */
export interface ChalkLeeDesignedLook {
  /** `h1`…`h6`; `solutions`, how answers and analyses are marked; `tables`; `subNumbers`, the numbers of parts; `number.3`, how questions of class 3 are numbered (1: the paper's). */
  for: string;
  css: string;
  /** With a class's numbers: its settings the CSS was drawn for. */
  numbering?: { numberLook?: ChalkLeeCategoryNumberBadge; color?: string; labelColor?: string };
  /** With the paper's numbers. */
  questionNumbering?: ChalkLeeQuestionNumbering;
  /** With a heading level: its own settings, its words and room, which the CSS leaves to them. */
  look?: ChalkLeeParagraphLook;
  /** With `tables`: the table style the CSS was drawn over. */
  tableStyle?: ChalkLeeTableStyle;
}

export type ChalkLeeAppearance = {
  /** Document-owned CSS. Structured content remains the source for editing. */
  design?: ChalkLeeDesign;
  /**
   * The named paragraph styles every paragraph resolves to, and the list looks beside them. Absent: every paragraph
   * follows the application's own look, as documents written before styles did.
   */
  styles?: ChalkLeeStyleTable;
  page: ChalkLeePageAppearance;
  body: ChalkLeeTextAppearance;
  defaults: {
    questionStyleRef: string;
    optionStyleRef: string;
    answerStyleRef: string;
    analysisStyleRef: string;
    /** Used by boxes without their own style; the application's plain frame when absent. */
    boxStyleRef?: string;
  };
  questionStyles: Record<string, ChalkLeeQuestionStyle>;
  optionStyles: Record<string, ChalkLeeOptionStyle>;
  answerStyles: Record<string, ChalkLeeRegionStyle>;
  analysisStyles: Record<string, ChalkLeeRegionStyle>;
  /** How boxes look: frame, title and surface, and whether they are numbered by their title (例1). */
  boxStyles?: Record<string, ChalkLeeBoxStyle>;
  /** True: the questions' citations are kept but not printed, shown or exported. */
  hideCitations?: boolean;
  /** True: each question's difficulty is printed after its number as one to five ★. */
  showDifficulty?: boolean;
  /** How the difficulty is printed; absent, as ★ in the colour of the words. */
  difficultyStyle?: ChalkLeeDifficultyStyle;
  citationStyle?: ChalkLeeCitationStyle;
  /** Where the bracket choice and 判断 questions are answered in is printed; absent, where the stem has it. */
  answerBracket?: ChalkLeeAnswerBracketPlace;
  /**
   * The room inside those brackets in characters, the same on every question; absent, as wide as the spaces written in
   * each, and 2 before the number.
   */
  answerBracketWidth?: number;
  /**
   * What answers and analyses are marked with, as 解：; absent, 答案 and 解析. Their marks and what they are stay the
   * same. `place` `number`: the labels stand in the numbers' column and the words start where the stem's do; absent,
   * labels and words both start there.
   */
  solutionLabels?: {
    answer?: string; analysis?: string;
    /** `number`: under the question's number, the words after it in line with the stem's; `close`: there too, with the words right after it. */
    place?: "number" | "close";
    /** The face, size, weight and colour the labels are written in, over what the document's look gives them. */
    words?: ChalkLeeSolutionLabelWords;
  };
  /** `text`: letters and figures in formulas are in the face of the words around them; absent, in the formulas' own. */
  mathFont?: "text";
  /** `text`: a line with a formula no taller than its words is as high as one without; absent, formulas keep a little room above and below them. */
  mathLine?: "text";
  /**
   * On a paper with answers, each choice or 判断 question's answer printed in its bracket and a fill-in question's on
   * its lines, in `color` (red when absent) and bold unless `fontWeight` says not, the answer under the question then left out; present means shown.
   * Only answers that fit there are: letters for a bracket, as many parts as the stem has lines.
   */
  answersInStem?: { color?: string; fontWeight?: "normal" };
  /** Where a group's subquestions have their answers and analyses printed: `each`, under the subquestion itself; absent, together after the group. */
  subquestionSolutions?: "each";
  tableStyle?: ChalkLeeTableStyle;
  /**
   * Chosen on the answer space a student's paper leaves under worked questions, which is drawn one way throughout.
   * Absent: the style most of the document's own answer spaces take, else ruled lines for subjects answered in sentences.
   */
  answerSpaceStyle?: "blank" | "lines";
  /** How much of that space: less or more than ChalkLee reckons each question takes. Absent: as reckoned. */
  answerSpaceAmount?: "less" | "more";
  /**
   * Where the document's pictures stand, chosen for all of them: each picture on a line of its own is written with it,
   * and pictures put in later are too. Absent: each where its template or its own alignment puts it.
   */
  pictureAlign?: "left" | "center" | "right";
  /** Where the document's tables stand, chosen for all of them as pictures are, each written with it. Absent: at the left. */
  tableAlign?: "left" | "center" | "right";
  /** Looks designed for this document that another look has taken the place of, to be chosen again. */
  designedLooks?: ChalkLeeDesignedLook[];
  /** Running header and footer; absent means a centred "第 {page} 页／共 {pages} 页" footer. */
  headerFooter?: ChalkLeeHeaderFooter;
  /** Automatic heading numbers, generated at display and not stored in the heading text. */
  headingNumbering?: ChalkLeeHeadingNumbering;
  /** How question numbers are written and look, for the whole document; absent means the standard bold "1.". */
  questionNumbering?: ChalkLeeQuestionNumbering;
  /** A cover as the first page, before the body; present means shown. */
  cover?: ChalkLeeCover;
  /** A table of contents after the cover and before the body; present means shown. */
  tableOfContents?: ChalkLeeTableOfContents;
  /** Drawings on the page itself, such as a header block in a margin or a watermark over the body. */
  pageDecorations?: ChalkLeePageDecoration[];
  /** Keep the drawings but show only the seal and watermark. */
  hidePageDecorations?: boolean;
};

/**
 * A cover: a page of its own before the body, with no header or footer, and the page numbers
 * counting from the body. It may fill the whole sheet, margins included. Fields left out are not shown.
 */
export type ChalkLeeCover = {
  /** Default the document title; `""` shows none. */
  title?: string;
  subtitle?: string;
  /** Subject and grade, such as 高二数学. */
  subject?: string;
  /** School or teacher. */
  author?: string;
  date?: string;
  /** How it is drawn; absent is the standard look: the title centred a third of the way down. */
  style?: ChalkLeeCoverStyle;
};

export type ChalkLeeCoverStyle = {
  /** Default `center`. */
  align?: "center" | "left";
  /** Where the title sits, as a share of the page height from the top; default 0.34. */
  titleTop?: number;
  /** Default 30. */
  titleSizePt?: number;
  /** Default `bold`. */
  titleWeight?: "normal" | "bold";
  /** Default #1c2024. */
  titleColor?: string;
  /** The other fields; default #60646c. */
  color?: string;
  /** The title's fonts; default the body's. */
  fontFamilies?: string[];
  /** A drawing over the whole sheet, under the text; same rules as a page decoration's svg. */
  svg?: string;
};

/**
 * A table of contents: pages of their own after the cover and before the body, like the cover without a header
 * or footer. The application lists the body's headings with the pages they are on and keeps them up
 * to date; only the title is written by hand.
 */
export type ChalkLeeTableOfContents = {
  /** Heading levels listed, counted down from the highest heading listed; default 2. */
  levels?: 1 | 2 | 3;
  /** Default 目录; `""` shows none. */
  title?: string;
  /** How it is drawn; absent is the standard look: a centred title and dotted leaders. */
  style?: ChalkLeeTableOfContentsStyle;
};

export type ChalkLeeTableOfContentsStyle = {
  /** What leads from an entry to its page number; default `dots`. */
  leader?: "dots" | "line" | "none";
  /** Default `center`. */
  titleAlign?: "center" | "left";
  /** Top-level entries in bold; default true. */
  firstLevelBold?: boolean;
  /**
   * `blocks`: each character of the title in a square of the accent colour, the second smaller and paler, then CONTENTS.
   * `stack`: the same drawn large, the second square over the corner of the first.
   */
  titleLook?: "plain" | "blocks" | "stack";
  /** The title on every page the contents takes, not the first alone; default false. */
  titleOnEveryPage?: boolean;
  /** `box`: each top-level entry in a dashed, lightly filled frame. */
  firstLevelLook?: "plain" | "box";
  /** Entries and page numbers; default #1c2024. */
  color?: string;
  /** The title and top-level entries; default the color. */
  accentColor?: string;
  /** Top-level entries, where they are not in the title's colour; default the accentColor. */
  firstLevelColor?: string;
  /** Default the body's. */
  fontFamilies?: string[];
  /** Top-level entries' fonts; default those of the others. */
  firstLevelFontFamilies?: string[];
  /** Every entry's size, 8–18; default 12, 11 and 10.5 by level. */
  fontSizePt?: number;
  /** The height of an entry of one line, 13–40; default 24. */
  rowHeightPt?: number;
  /** Space over each top-level entry but the first on a page, 0–40; default 0. */
  groupSpacePt?: number;
  /** Lower levels stand in from those above them; default true. */
  indent?: boolean;
  /** Both side margins of the contents pages, 20–160; default the page's. */
  sideMarginPt?: number;
  /** A drawing over the whole sheet, under the entries; same rules as a cover's. */
  svg?: string;
};

/**
 * An SVG drawn into one area of every chosen page. `left` and `right` are the side margins; `content` is the
 * body area, drawn faintly under the text (watermarks, a frame round the text); `page` is the whole sheet, under
 * the text, header and footer alike. The drawing is sized to its area in points: give the root a viewBox of that
 * size, or lay it out in percentages. `{title}`, `{page}`, `{pages}`, `{chapter}` and `{section}` are replaced on each
 * page, as in a header (see `ChalkLeeRunningLine`).
 */
export type ChalkLeePageDecoration = {
  place: "left" | "right" | "content" | "page";
  /** Default `all`. `rest` is every page but the first; `odd` the right-hand pages of a book, page 1 among them. */
  pages?: "all" | "first" | "rest" | "odd" | "even";
  svg: string;
};

/**
 * Text at the left, centre and right of a header or footer. `{page}`, `{pages}` and `{title}` are replaced; so are
 * `{chapter}`, the 大标题 (h1) the page is in, and `{section}`, its 标题 1 (h2): the first to start on the page, else
 * the last before it.
 */
export type ChalkLeeRunningText = {
  left?: string;
  center?: string;
  right?: string;
  /**
   * Written in the outer margin, beside the body: the right one, or on a book's even pages (`differentOddEven`) the
   * left. Centred there, but kept 10 mm from the paper's edge, so a longer text reaches in towards the body.
   */
  outer?: string;
};

export type ChalkLeeRunningLine = ChalkLeeRunningText & {
  /** A thin line between this header or footer and the body. */
  rule?: boolean;
  /** This line's own look; what it leaves out comes from the header and footer settings. */
  style?: ChalkLeeRunningLineStyle;
};

/** The look of one header or footer: its text and the line between it and the body. */
export type ChalkLeeRunningLineStyle = {
  fontSizePt?: number;
  color?: string;
  fontWeight?: "normal" | "bold";
  /** Space between characters, in em. */
  letterSpacingEm?: number;
  /** Its own faces, over the header and footer's: page numbers in 宋体 under a header in 黑体. */
  fontFamilies?: string[];
  /** Between it and the body, 0–60; default a little over a quarter of the margin it is in, 4 to 12. */
  gapPt?: number;
  /** Replaces the line's `rule`; absent, `rule: true` draws a thin solid line. */
  rule?: ChalkLeeRunningRule;
  /** `{page}` drawn as a badge: a filled circle, a circle's outline or a filled square. */
  pageNumber?: ChalkLeePageNumberStyle;
};

export type ChalkLeePageNumberStyle = {
  /** `pill`: a filled capsule; `halo`: a filled circle inside a ring, broken at two corners; `oval`: a filled ellipse. */
  look: "circle" | "ring" | "square" | "pill" | "halo" | "oval";
  /** The badge's colour; default the line's. */
  color?: string;
  /** The number's; default white in a filled badge, the badge's colour in a ring. */
  textColor?: string;
  /** Default `bold`. */
  textWeight?: "normal" | "bold";
};

export type ChalkLeeRunningRule = {
  /** Default `solid`. */
  style?: "solid" | "dashed" | "dotted" | "double";
  /** Default 0.5; for `double`, each of the two lines. */
  widthPt?: number;
  /** Default the header and footer `ruleColor`. */
  color?: string;
  /** A second line on the far side, so the text sits between two lines. */
  bothSides?: boolean;
};

export type ChalkLeeHeaderFooter = {
  header?: ChalkLeeRunningLine;
  footer?: ChalkLeeRunningLine;
  /** The first page (e.g. a cover) shows neither. */
  differentFirstPage?: boolean;
  /**
   * With the page's `differentOddEven`, the text of the even pages, a book's left-hand ones, in the odd pages' look.
   * Without it they show the odd pages' text with its left and right exchanged, so the page number stays outside.
   */
  evenHeader?: ChalkLeeRunningText;
  evenFooter?: ChalkLeeRunningText;
  fontFamilies?: string[];
  fontSizePt?: number;
  color?: string;
  ruleColor?: string;
};

/** `decimal`: 1, 1.1, 1.1.1; `chinese`: 一、（一）1. Numbering starts at `fromLevel` (default 2). */
export type ChalkLeeHeadingNumbering = {
  style: "decimal" | "chinese";
  fromLevel?: 1 | 2 | 3;
};

/**
 * Question numbers, generated at display and never stored in the question text. `style` writes a question's
 * number as `dot` 1.  `comma` 1、  `paren` (1)  `circle` ①  `plain` 1; `subStyle` does the same for subquestions
 * in a group. Defaults: `dot`, `paren`, bold, the body colour, no frame.
 */
export type ChalkLeeQuestionNumbering = {
  style?: "dot" | "comma" | "paren" | "circle" | "plain";
  subStyle?: "dot" | "paren" | "circle";
  /** Decoration on the number alone. A badge shows the digit and keeps subStyle for the return to text. */
  subLook?: "text" | "disc" | "rounded" | "outline";
  fontWeight?: "normal" | "bold";
  color?: string;
  /** A thin box around the number. */
  frame?: boolean;
  /**
   * How wide the numbers' column is, 12 to 90 pt: every stem, choice, answer and analysis starts right of it, and a
   * number drawn as one piece fills it. Absent, as wide as the way numbers are written needs. Subquestions keep theirs.
   */
  slotPt?: number;
  /** A group's subquestions start where its stem's words do, not in the numbers' column. */
  subIndent?: boolean;
  /** The weight of subquestions' own numbers, (1); absent, that of the paper's. */
  subFontWeight?: "normal" | "bold";
  /** Their colour; absent, that of the number of the question they are in. */
  subColor?: string;
  /** The surface around each part. Omit to use the document's design, none removes its frame and fill. */
  subFrame?: "none" | "line" | "tint";
  /** Vertical space between rows of parts, excluding any room left for answers. */
  subGapPt?: number;
};

export type ChalkLeeDesign = { name?: string; css: string };

/** A line down the middle of the space between columns; 0.5 pt in the text colour unless it says otherwise. */
export type ChalkLeeColumnRule = { style: "solid" | "dashed" | "dotted"; widthPt?: number; color?: string };

/**
 * Columns a block's content flows in, down the first and on into the next, as a newspaper's; the columns of a block
 * that goes on to the next page are full there, and those on its last page even.
 */
export type ChalkLeeColumns = {
  /** 2 to 4. */
  count: number;
  /** Space between columns, in points; defaults to 18 pt. */
  gapPt?: number;
  rule?: ChalkLeeColumnRule;
};

export type ChalkLeePageAppearance = {
  /** `slide`: 16:9 for teaching on a screen, 960 × 540 pt in landscape. */
  size: "A4" | "A3" | "Letter" | "slide" | "custom";
  orientation: "portrait" | "landscape";
  widthPt?: number;
  heightPt?: number;
  /** Equal-width newspaper flow; omitted in older documents means one column. */
  columnCount?: number;
  /** Space between columns, in points; defaults to 24 pt. */
  columnGapPt?: number;
  /** A line down the middle of the space between columns; absent, none. */
  columnRule?: ChalkLeeColumnRule;
  /** On a page in columns, 大标题 and the lines that go with it reach across all of them; absent, they stay in their column. */
  titleAcrossColumns?: boolean;
  marginsPt: ChalkLeeSpacing;
  /**
   * 奇偶页不同: printed on both sides and bound, as a book, whose even pages, the left-hand ones, are the odd pages the
   * other way round. `marginsPt.left` is the margin on the spine's side and `right` the outer one; the header and the
   * footer have their left and right exchanged, so the page number stays outside, unless the header and footer's
   * `evenHeader` or `evenFooter` give the even pages text of their own. Body pages are counted from 1.
   */
  differentOddEven?: boolean;
  background: ChalkLeePaint;
  printBackground: boolean;
};

export type ChalkLeeTextAppearance = {
  fontFamilies: string[];
  fontSizePt: number;
  lineHeight: number;
  color: string;
  /** Space after every paragraph unless a paragraph sets its own. */
  paragraphSpaceAfterPt?: number;
};

/** How questions of a style are spaced and kept on pages. Questions are not framed: a framed question is in a box. */
export type ChalkLeeQuestionStyle = {
  gapPt?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  breakInside?: "auto" | "avoid";
  /** `page`: each question of this style starts a new page, as on slides. Subquestions follow their group. */
  breakBefore?: "auto" | "page";
};

/**
 * A box style: its frame, surface and spacing, plus optional decoration CSS for boxes of this style. Every selector
 * starts with `[data-chalklee-box]`; see `compileChalkLeeBoxStyleCss`.
 */
export type ChalkLeeBoxStyle = ChalkLeeQuestionStyle & {
  backgroundColor?: string;
  border?: ChalkLeeBorder;
  borderRadiusPt?: number;
  paddingPt?: ChalkLeeSpacing;
  /** The words in it line up with the body text, the frame reaching out into the margins by its padding and line. */
  textFlush?: true;
  frame?: ChalkLeeBoxFrame;
  /** How the words in it are written and its paragraphs set; what it leaves out follows the body text. */
  text?: ChalkLeeBoxText;
  /**
   * Which kinds take it when a template is applied or a kind is added, as ["方法", "技巧"]: a kind whose name holds one
   * of the words, one named as the style itself before any. Absent, the common words for its own title; empty, only a
   * kind of its own name.
   */
  appliesTo?: string[];
  /** The template's style it was changed from, when it is one kind's own look in this document. */
  basedOn?: string;
  /** What teachers call it, such as 方格纸; the map key stays the style's reference. */
  name?: string;
  css?: string;
};

/** How the words in a block are written, over the body text. */
export type ChalkLeeBlockText = {
  fontFamilies?: string[];
  fontSizePt?: number;
  fontWeight?: "normal" | "bold";
  italic?: boolean;
  underline?: boolean;
  color?: string;
  lineHeight?: number;
};

/** How the words in a box are written, and how the paragraphs of running text in it are set. */
export type ChalkLeeBoxText = ChalkLeeBlockText & Pick<ChalkLeeParagraphLook, "textAlign" | "spaceBeforePt" | "spaceAfterPt"
  | "firstLineIndentPt" | "indentLeftPt" | "indentRightPt" | "firstLineIndentChars" | "indentLeftChars" | "indentRightChars">;

/** A box's printed title on its border and how the border is drawn; the content stays editable. */
export type ChalkLeeBoxFrame = {
  label: string;
  design?: "line" | "ribbon" | "fold" | "dashed" | "rail" | "double" | "band";
  labelPosition?: "top-left" | "top-center" | "left";
  labelStyle?: "plain" | "filled";
  accentColor?: string;
  /**
   * Boxes of this style are numbered by their title: each shows its count among numbered boxes with the same title
   * (例1, 例2). A box holding a single question names it so, the question taking no place among the paper's numbers.
   * `false` says the teacher turned that off, so titles written with their number (例1, 例2) stay as written.
   */
  numbered?: boolean;
  /**
   * How a numbered box writes its number after its title: `arabic` 例1 (the default); `chinese` 题型一; `sub` 变式1-1,
   * the count of the last box before it numbered by another title (one not `sub` itself), then this box's count
   * since that box.
   */
  numberStyle?: "arabic" | "chinese" | "sub";
  /** A numbered box prints its title and number in 【】, as 【例1】. */
  numberBrackets?: boolean;
};

export type ChalkLeeOptionStyle = {
  marker: "label" | "circle" | "square" | "square-after" | "none";
  layout: ChalkLeeOptionLayout;
  columnGapPt?: number;
  rowGapPt?: number;
  labelGapPt?: number;
  backgroundColor?: string;
  border?: ChalkLeeBorder;
  borderRadiusPt?: number;
  paddingPt?: ChalkLeeSpacing;
};

export type ChalkLeeRegionStyle = {
  label: string;
  backgroundColor?: string;
  border?: ChalkLeeBorder;
  borderRadiusPt?: number;
  paddingPt?: ChalkLeeSpacing;
  text?: Partial<ChalkLeeTextAppearance>;
};

export type ChalkLeeSpacing = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type ChalkLeeBorder = {
  style: "none" | "solid" | "dashed" | "dotted";
  widthPt: number;
  color: string;
};

export type ChalkLeePaint =
  | { type: "solid"; color: string }
  | {
      type: "image";
      assetId: ChalkLeeId;
      fit: "cover" | "contain" | "stretch" | "tile";
      opacity: number;
      fallbackColor: string;
    };

export type ChalkLeeProvenance = {
  method: "manual" | "import" | "ai";
  sources: ChalkLeeSource[];
  anchors?: ChalkLeeSourceAnchor[];
};

export type ChalkLeeSource = {
  id: ChalkLeeId;
  /** `chalklee`: a workspace ChalkLee whose questions were copied into this document. */
  type: "doc" | "docx" | "pdf" | "markdown" | "latex" | "wsd" | "chalklee" | "other";
  fileName: string;
  relativePath?: string;
  sha256?: string;
  /**
   * For a PDF/DOC/DOCX/Markdown: `whole` when this document replaces the file (a conversion, also of several files into one),
   * `partial` when it only quotes part of it or its conversion has not finished. Missing means `whole`. Only a whole
   * conversion hides the original in the workspace.
   */
  coverage?: "whole" | "partial";
  /** What the file is to this document, e.g. "试卷" or "答案". */
  label?: string;
  /** A long PDF converted some pages at a time: how many pages it has, and those converted so far, each run as one part. */
  pageCount?: number;
  convertedParts?: ChalkLeeConvertedPart[];
  /** For a `chalklee` source: merging or splitting files brought its questions here, rather than someone putting them into this document. */
  combined?: true;
};

/** Pages `from` to `to` of a PDF, converted together. */
export type ChalkLeeConvertedPart = {
  from: number;
  to: number;
  /** The pages had nothing to convert. Otherwise a part none of whose content is left, as after undoing it, is converted again. */
  empty?: true;
};

export type ChalkLeeSourceAnchor = {
  nodeId: ChalkLeeId;
  sourceId: ChalkLeeId;
  confidence?: number;
  locator: {
    kind: "doc" | "docx" | "pdf" | "markdown" | "latex" | "wsd" | "chalklee" | "manual";
    paragraphStart?: number;
    paragraphEnd?: number;
    page?: number;
    /** For `pdf` sources: where on the page, as [left, top, width, height] in thousandths of the page's width and height. */
    box?: [number, number, number, number];
    /** For `chalklee` sources: the copied question's ID in the source document. */
    nodeId?: ChalkLeeId;
    /** For `chalklee` sources: the ID there of the group a subquestion copied by itself belongs to. */
    groupId?: ChalkLeeId;
    note?: string;
  };
};

export type ChalkLeeManifest = {
  format: "chalklee";
  formatVersion: typeof CHALKLEE_FORMAT_VERSION;
  mediaType: typeof CHALKLEE_MEDIA_TYPE;
  documentPath: "document.json";
  documentId: ChalkLeeId;
  createdAt: string;
  updatedAt: string;
  assets: ChalkLeeManifestAsset[];
  /** Capabilities a reader must understand to open the file; a reader that does not know one refuses it. Absent when there are none. */
  requires?: string[];
};

export type ChalkLeeManifestAsset = {
  id: ChalkLeeId;
  path: string;
  mediaType: string;
  byteLength: number;
  sha256: string;
};

export type ChalkLeeArchiveAssetInput = {
  id: ChalkLeeId;
  path: string;
  mediaType: string;
  data: Uint8Array;
};

export type ChalkLeeArchive = {
  manifest: ChalkLeeManifest;
  document: ChalkLeeDocument;
  assets: Record<ChalkLeeId, Uint8Array>;
};
