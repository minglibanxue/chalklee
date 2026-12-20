import { ownChoiceCount, sectionChoiceCount, sectionLine, type OwnChoiceCount, type QuestionNumber } from "./choiceCount";

/**
 * The question types teachers see, by stage and subject, in the order papers print them.
 * Each entry is the name shown, then other ways papers write the same section. A subject with 多选题 tells its
 * choice questions apart as 单选题 and 多选题, and 选择题 is no type of its own there (see `CHOICE`).
 */
const COURSE_TYPES: Record<string, readonly string[]> = {
  "小学语文": [
    "基础知识|字词|拼音",
    "积累运用|积累与运用|日积月累|语言积累与运用",
    "现代文阅读|阅读理解|阅读|课外阅读|课内阅读|阅读与理解|阅读感悟",
    "文言文阅读|小古文阅读|小古文",
    "诗词曲鉴赏|古诗词鉴赏|古诗词赏析|古诗词阅读|诗歌鉴赏",
    "名著阅读|整本书阅读",
    "习作|作文|写作|书面表达|习作表达"
  ],
  "小学数学": [
    "选择题|单选题|单项选择题|选一选|选择",
    "填空题|填一填|填空",
    "判断题|判一判|判断",
    "计算题|计算|算一算|口算|直接写得数|脱式计算|简便计算|解方程|列竖式计算|竖式计算",
    "连线题|连一连|连线",
    "排序题|排一排|排序",
    "操作题|作图题|动手操作|画一画|操作与实践|实践操作",
    "改错题|改错",
    "解答题|应用题|解决问题|解决实际问题"
  ],
  "小学英语": [
    "听力题|听力|听力部分|听力理解|听对话|听录音",
    "字母题|字母",
    "语音题|语音",
    "单项选择|单项选择题|单选题|单项填空|选择题",
    "填空题|填空",
    "句型转换|按要求改写句子|按要求写句子",
    "翻译题|翻译|英汉互译|翻译句子",
    "匹配题|配对|匹配",
    "连词成句|连词组句",
    "改错题|改错|找错",
    "阅读理解|阅读",
    "完形填空|完型填空",
    "补全对话|补全对话/短文|补全短文|对话填空",
    "书面表达|写作|作文"
  ],
  "小学科学": ["选择题|单选题", "填空题", "判断题", "连线题", "排序题", "简答题|问答题", "实验题|实验探究题|探究题|实验与探究", "综合题"],
  "小学道德与法治": ["选择题|单选题", "填空题", "判断题|辨一辨", "连线题", "排序题", "简答题|问答题", "辨析题", "综合题"],
  "初中语文": [
    "选择题|单选题",
    "填空题",
    "积累运用|积累与运用|基础知识|语言运用|基础积累|语言积累与运用|语文积累与运用|基础知识及运用|语言文字运用",
    "默写|古诗文默写|名句默写|名篇名句默写|古诗词默写",
    "综合性学习|综合实践|综合性学习与实践",
    "现代文阅读|阅读理解|记叙文阅读|说明文阅读|议论文阅读|散文阅读|非连续性文本阅读|课外阅读",
    "文言文阅读|文言文|课内文言文阅读|课外文言文阅读|文言文比较阅读",
    "诗歌阅读|古诗词赏析|古诗词鉴赏|古诗词阅读|诗歌鉴赏|古诗阅读|古代诗歌阅读",
    "名著阅读|整本书阅读|名著导读",
    "作文|写作|书面表达|作文题|微写作|习作"
  ],
  "初中数学": ["单选题|单项选择题|单项选择", "多选题|多项选择题|多项选择", "填空题|填空", "判断题", "解答题|解答"],
  "初中英语": [
    "听力|听力题|听力部分|听力理解|听力测试|听说题|听力选择|听力填空|听力匹配|听力判断|听力排序|听力问答|听对话|听短文|听录音",
    "语音题|语音|语音知识",
    "单项选择|单项选择题|单选题|单项填空|选择题",
    "完形填空|完型填空",
    "语法选择",
    "阅读理解|阅读",
    "任务型阅读|阅读表达|任务型阅读理解",
    "短文还原|七选五|句子还原|还原句子|阅读七选五",
    "语法填空",
    "选词填空",
    "短文填空|首字母填空|根据首字母填空|短文首字母填空",
    "补全对话|对话填空|补全对话/短文|情景对话",
    "单词拼写|拼写单词",
    "词汇运用|词汇应用|词语运用",
    "词形转换|用所给单词正确形式填空|用所给词的适当形式填空|用括号内所给词的适当形式填空|适当形式填空|词形变换|词性转换|词汇转换",
    "完成句子|根据汉语提示完成句子|根据中文完成句子|根据汉语意思完成句子",
    "句型转换|按要求改写句子",
    "连词成句|连词组句",
    "情景运用|情景交际",
    "翻译|翻译题|句子翻译|翻译句子|汉译英|英译汉",
    "改错|单句改错|短文改错|句子改错|改错题",
    "读写综合",
    "书面表达|写作|作文|书信写作"
  ],
  "初中物理": [
    "单选题|单项选择题|单项选择",
    "多选题|多项选择题|不定项选择题",
    "填空题|课内填空|填空",
    "判断题",
    "作图题|作图",
    "实验探究题|实验题|实验与探究|实验探究|探究题|实验与探究题",
    "计算题|计算|计算与推导|计算与推导题|综合计算题|计算应用题",
    "简答题|问答题|简答",
    "综合能力题|综合题|综合应用题|综合能力",
    "科普阅读题|科普阅读"
  ],
  "初中化学": [
    "单选题|单项选择题",
    "多选题|不定项选择题|多项选择题",
    "填空题|填空与简答|填空与简答题|课内填空",
    "判断题",
    "简答题|问答题",
    "实验探究题|实验题|科学探究题|实验与探究题|实验探究",
    "计算题|计算|计算与分析题|分析与计算|化学计算",
    "综合应用题|综合题|综合应用",
    "科普阅读题|科普阅读"
  ],
  "初中生物学": [
    "单选题|单项选择题",
    "多选题",
    "填空题",
    "判断题",
    "连线题|连线",
    "实验探究题|实验题|探究题|科学探究题",
    "资料分析题|资料分析|材料分析题",
    "综合题|识图作答题|识图分析题|识图题"
  ],
  "初中历史": [
    "单选题|单项选择题",
    "多选题",
    "填空题",
    "判断题",
    "改错题",
    "连线题",
    "列举题",
    "简答题|问答题",
    "材料题|材料分析题|材料解析题|材料阅读题",
    "论述题|论证题|开放性试题|小论文",
    "综合题|综合探究题"
  ],
  "初中地理": ["单选题|单项选择题", "多选题", "填空题", "判断题", "连线题", "综合题|读图分析题|读图题|综合探究题"],
  "初中道德与法治": [
    "单选题|单项选择题",
    "多选题",
    "填空题",
    "判断题",
    "连线题",
    "简答题|问答题",
    "辨析题|评析题|辨析评析题",
    "判断说理题",
    "材料分析题|材料题|分析说明题|材料解析题",
    "情境探究题|综合探究题|探究题|活动探究题|探究与实践",
    "阐述见解题"
  ],
  "初中科学": ["选择题|单选题", "填空题", "实验探究题|探究题|实验题|实验与探究", "解答题|分析计算题|计算题"],
  "高中语文": [
    // 新高考 papers number the readings: I and II are modern texts, III classical prose, IV poetry.
    "现代文阅读|论述类文本阅读|文学类文本阅读|实用类文本阅读|信息类文本阅读|阅读I|阅读II",
    "文言文阅读|文言文|阅读III",
    "古代诗歌阅读|诗歌阅读|古诗词鉴赏|诗歌鉴赏|古诗词阅读|古诗阅读|阅读IV",
    "名篇名句默写|默写|古诗文默写|名句默写|情景默写",
    "语言文字运用|语言运用|语言表达|语用综合|语言文字应用",
    "整本书阅读|名著阅读|名著导读",
    "作文|写作|作文题|微写作|书面表达"
  ],
  "高中数学": ["单选题|单项选择题|单项选择", "多选题|多项选择题|多项选择|不定项选择题", "填空题|填空", "解答题|解答", "判断题"],
  "高中英语": [
    "听力|听力题|听力部分|听力理解|听力选择题|听力填空|听对话|听短文",
    "单项选择|单项选择题|单选题|单项填空",
    "阅读理解|阅读",
    "七选五|短文还原|句子还原|还原句子|阅读七选五",
    "完形填空|完型填空",
    "语法填空",
    "选词填空",
    "短文填空|首字母填空",
    "单词拼写",
    "词形转换|用所给单词正确形式填空|用所给词的适当形式填空|适当形式填空",
    "完成句子|根据汉语提示完成句子",
    "翻译|翻译题|句子翻译|翻译句子|汉译英",
    "改错|短文改错|句子改错|单句改错",
    "信息匹配|信息匹配题",
    "书面表达|写作|作文|书信写作|应用文写作|读后续写|概要写作"
  ],
  "高中物理": [
    "单选题|单项选择题|单项选择",
    "多选题|多项选择题|不定项选择题",
    "填空题",
    "判断题",
    "作图题",
    "实验题|实验探究题|实验与探究|实验探究",
    "解答题|计算题|计算|论述计算题|计算与论述题|解答",
    "综合题"
  ],
  "高中化学": ["单选题|单项选择题", "多选题|不定项选择题|多项选择题", "填空题", "判断题", "实验题|实验探究题|实验与探究", "计算题", "解答题", "综合题|综合应用题"],
  "高中生物学": ["单选题|单项选择题", "多选题|不定项选择题", "填空题", "判断题", "实验题|实验探究题", "解答题|简答题", "综合题"],
  "高中历史": ["单选题|单项选择题|最佳选择题", "多选题", "填空题", "判断题", "简答题|问答题", "材料题|材料分析题|材料解析题", "论述题|小论文|开放性试题|论证题", "综合题"],
  "高中地理": ["单选题|单项选择题", "多选题", "填空题", "判断题", "综合题|读图分析题"],
  "高中思想政治": [
    "单选题|单项选择题|最优选择题", "多选题", "填空题", "判断题", "连线题", "辨析题|辨析评析题|评析题",
    "简答题|问答题", "材料题|材料分析题|分析说明题", "论述题", "探究题|探究类试题|综合探究题", "图表题", "综合题"
  ]
};

/** Offered when the paper's subject is unknown. */
const GENERAL_TYPES = ["单选题", "多选题", "判断题", "填空题", "解答题", "简答题", "计算题", "作图题", "实验题", "材料题", "综合题", "阅读理解", "完形填空", "作文", "书面表达"];

/** A choice question, not saying whether one choice is correct (单选题) or several (多选题). */
const CHOICE = "选择题", SINGLE_CHOICE = "单选题", MULTIPLE_CHOICE = "多选题";
/** Types of question answered by choosing among its own choices. */
const CHOICE_TYPES = new Set([CHOICE, SINGLE_CHOICE, MULTIPLE_CHOICE, "单项选择"]);
export const isChoiceTypeName = (name: string) => CHOICE_TYPES.has(name);

type Course = { names: string[]; canonical: Map<string, string> };
const courses = new Map<string, Course>();
for (const [id, entries] of Object.entries(COURSE_TYPES)) {
  const course: Course = { names: [], canonical: new Map() };
  for (const entry of entries) {
    const [name, ...aliases] = entry.split("|");
    course.names.push(name);
    for (const spelling of [name, ...aliases]) if (!course.canonical.has(spelling)) course.canonical.set(spelling, name);
  }
  nameChoices(course);
  courses.set(id, course);
}
/** Where 多选题 is listed, a section headed 选择题 alone names the question's kind without telling which. */
function nameChoices(course: Course) {
  if (!course.names.includes(MULTIPLE_CHOICE)) return;
  course.names = course.names.filter(name => name !== CHOICE);
  for (const spelling of [CHOICE, "选择"]) course.canonical.set(spelling, CHOICE);
  for (const spelling of [SINGLE_CHOICE, "单项选择题", "单项选择"]) course.canonical.set(spelling, SINGLE_CHOICE);
}
/**
 * Without a subject, a name shown in any subject stays as papers print it, and another spelling
 * takes its name only when every subject agrees: 阅读 is 现代文阅读 in 语文 but 阅读理解 in 英语.
 */
const shownAnywhere = new Set([...courses.values()].flatMap(course => course.names));
for (const name of GENERAL_TYPES) shownAnywhere.add(name);
const namesOf = new Map<string, Set<string>>();
for (const course of courses.values()) for (const [spelling, name] of course.canonical) namesOf.set(spelling, (namesOf.get(spelling) ?? new Set()).add(name));
const anyCanonical = new Map([...namesOf].filter(([, names]) => names.size === 1).map(([spelling, names]) => [spelling, [...names][0]]));
/**
 * A subject whose stage is unclear (物理) offers the types of all its stages, 初中 first, then 高中 and 小学; a
 * spelling takes the name of the first stage that knows it.
 */
for (const stage of ["初中", "高中", "小学"]) {
  for (const [id, course] of [...courses]) {
    if (!id.startsWith(stage)) continue;
    const subject = id.slice(stage.length);
    const merged = courses.get(subject) ?? courses.set(subject, { names: [], canonical: new Map() }).get(subject)!;
    for (const name of course.names) if (!merged.names.includes(name)) merged.names.push(name);
    for (const [spelling, name] of course.canonical) if (!merged.canonical.has(spelling)) merged.canonical.set(spelling, name);
    nameChoices(merged);
  }
}

const TYPE_ORDER = [...new Set(["选择题", "单选题", "单项选择", "多选题", "判断题", "填空题", ...[...courses.values()].flatMap(course => course.names), ...GENERAL_TYPES])];
const orderOf = new Map(TYPE_ORDER.map((name, index) => [name, index]));
/** Spellings looked for inside a longer heading, longest first; two-character ones (判断, 阅读) are too common in ordinary headings. */
const byLength = (names: Iterable<string>) => [...new Set(names)].filter(name => name.length >= 3).sort((left, right) => right.length - left.length);
const spellings = byLength([...anyCanonical.keys(), ...GENERAL_TYPES, CHOICE, "单项选择题"]);
const courseSpellings = new Map([...courses].map(([id, course]) => [id, byLength(course.canonical.keys())]));

export const QUESTION_TYPE_MAX_LENGTH = 20;

/** The types to offer for a paper of this course: a preset course id such as 初中物理, or a subject alone (物理) when the stage is unclear. */
export function questionTypeChoices(course: string | null): string[] {
  return [...(course && courses.get(course)?.names || GENERAL_TYPES)];
}

/** The name this course shows for a spelling, or null when no subject knows it. */
function canonicalName(spelling: string, course: string | null): string | null {
  const own = course ? courses.get(course)?.canonical.get(spelling) : undefined;
  if (own) return own;
  if (shownAnywhere.has(spelling)) return spelling;
  return anyCanonical.get(spelling) ?? (spelling === "单项选择题" ? SINGLE_CHOICE : null);
}

/**
 * What a section heading leaves once its numbering and notes are gone:
 * "三、实验探究题（共 3 小题，共 20 分）" → "实验探究题", "第二部分 阅读理解（共两节）" → "阅读理解".
 */
export function questionTypeHeadingCore(text: string): string {
  let core = text.normalize("NFKC").replace(/\s+/g, "");
  const leading = /^(?:第[一二三四五六七八九十百\dIVX]+(?:部分|节|大题|卷|篇|题)|\([一二三四五六七八九十\d]+\)|[一二三四五六七八九十]+[、.]|\d+[、.]|[IVX]+[、.]|Part[A-Z\d]+[.、:]?)/i;
  for (let previous = ""; previous !== core;) { previous = core; core = core.replace(leading, ""); }
  return core.split(/[(:,.;。【[]/)[0];
}

/** The type a section heading names, or null when it names none ("第Ⅱ卷 非选择题", "随堂练习"). */
const headingTypes = new Map<string, string | null>();
export function questionTypeFromHeading(text: string, course: string | null): string | null {
  const key = `${course ?? ""}\u0000${text}`;
  if (headingTypes.has(key)) return headingTypes.get(key)!;
  const found = headingType(questionTypeHeadingCore(text), course);
  if (headingTypes.size > 5000) headingTypes.clear();
  headingTypes.set(key, found);
  return found;
}

function headingType(core: string, course: string | null): string | null {
  if (!core || core.length > 16) return null;
  // 阅读III as a whole first, then 现代文阅读II without its numeral.
  const exact = canonicalName(core, course) ?? canonicalName(core.replace(/[IVX]+$/, ""), course);
  if (exact) return exact;
  // "按要求完成句子": the longest known spelling inside it, never the 选择题 in 非选择题.
  for (const spelling of [...(course ? courseSpellings.get(course) ?? [] : []), ...spellings]) {
    const at = core.indexOf(spelling);
    if (at >= 0 && core[at - 1] !== "非") return canonicalName(spelling, course);
  }
  return null;
}

/**
 * What a question shows of how it is answered. A group's `options` are the choices its subquestions
 * share (七选五, 信息匹配), its `blanks` those in its material, and `subOptions` whether its
 * subquestions have choices of their own. `choice` is what a question with choices says itself of how many are
 * correct, by its mark or its answer.
 */
export interface QuestionShape { group: boolean; options: boolean; blanks: boolean; subOptions?: boolean; choice?: OwnChoiceCount }

/** A question as these functions read it: its shape, the type set on it, if any, and the number it prints. */
export interface QuestionTypeInput extends QuestionShape { typeName?: unknown; number?: QuestionNumber }

/**
 * The titles and instructions a question stands under, as these functions take them, nearest first. Reading a paper
 * in order, `enterSection` takes its headings and `readSectionLine` the text between its questions: a title or
 * instructions left as ordinary text hold until the next.
 */
export function enterSection(sections: string[], level: unknown, text: string) {
  const own = Math.max(1, Math.min(6, Number(level) || 1));
  sections.length = own;
  sections[own - 1] = text.replace(/\s+/g, " ").trim();
}
export function readSectionLine(sections: string[], text: string, line = sectionLine(text)) {
  // After every level of heading, and opening with a colon, so it tells one or several correct choices and names no type.
  if (line !== null) sections[6] = line && `：${line}`;
}
export const nearestSections = (sections: readonly string[]) => sections.filter(Boolean).reverse();

interface QuestionJson { type?: string; attrs?: Record<string, unknown> | null; content?: unknown[] }
const partsOf = (node: QuestionJson) => (Array.isArray(node.content) ? node.content : []) as QuestionJson[];
const holds = (node: QuestionJson, type: string): boolean => node.type === type || partsOf(node).some(part => holds(part, type));
const hasOptions = (node: QuestionJson) => partsOf(node).some(part => part.type === "optionGroup" && partsOf(part).length > 0);
const wordsOf = (node: QuestionJson & { text?: unknown }): string => typeof node.text === "string" ? node.text
  : node.type === "mathInline" || node.type === "blockMath" ? String(node.attrs?.latex ?? "")
  : partsOf(node).map(wordsOf).join(node.type === "paragraph" || node.type === "heading" ? "" : "\n");
const blanksIn = (node: QuestionJson): number => node.type === "blank" ? 1 : partsOf(node).reduce((sum, part) => sum + blanksIn(part), 0);

/** The shape of a saved question or group. */
export function questionShapeOf(node: QuestionJson): QuestionShape {
  const group = node.type === "questionGroup";
  if (!group) {
    const options = hasOptions(node), shape = { group, options, blanks: holds(node, "blank") };
    if (!options) return shape;
    const part = (type: string) => partsOf(node).find(each => each.type === type);
    const stem = part("questionStem") ?? {}, answer = part("questionAnswer") ?? {};
    const choice = ownChoiceCount({ stem: wordsOf(stem), answer: wordsOf(answer), labels: partsOf(part("optionGroup")!).map(option => String(option.attrs?.label ?? "")), blanks: blanksIn(stem) });
    return choice ? { ...shape, choice } : shape;
  }
  const parts = partsOf(node);
  return {
    group, options: hasOptions(node),
    blanks: parts.some(part => part.type === "questionMaterial" && holds(part, "blank")),
    subOptions: parts.filter(part => part.type === "subQuestionList").flatMap(partsOf).some(hasOptions)
  };
}

/** A general type name as a course spells it: 句子还原 is 初中英语's 短文还原 and 高中英语's 七选五. */
export const courseQuestionTypeName = (name: string, course: string | null) => canonicalName(name, course) ?? name;

/** The type of question a shape makes, before telling one correct choice from several. */
function shapeType(shape: QuestionShape, course: string | null): string {
  const english = course?.endsWith("英语");
  const name = !shape.group ? (shape.options ? CHOICE : shape.blanks ? "填空题" : "解答题")
    : !english ? "综合题"
    : shape.blanks ? (shape.options ? "句子还原" : shape.subOptions ? "完形填空" : "语法填空")
    : shape.options ? "信息匹配" : "阅读理解";
  return courseQuestionTypeName(name, course);
}

/**
 * The type a question's shape tells, for one under no heading that names a type: options make a 单选题 or 多选题 as
 * its mark or answer tells, else a 选择题; blanks a 填空题, else a 解答题. An English passage with blanks and choices
 * for each is a 完形填空, with choices shared a 七选五, without choices a 语法填空; with shared choices and no blanks a
 * 信息匹配, else a 阅读理解. Other subjects' groups are 综合题.
 */
export const structuralQuestionType = (shape: QuestionShape, course: string | null) => toldApart(shapeType(shape, course), shape, [], course);

const tellsChoicesApart = (course: string | null) => questionTypeChoices(course).includes(MULTIPLE_CHOICE);

/** Whether a type still leaves open if one choice is correct or several, where the subject tells them apart: a 选择题. */
export const isOpenChoiceType = (type: string | null | undefined, course: string | null) => type === CHOICE && tellsChoicesApart(course);

/** How many choices are correct, as the question or else the sections over it say. */
function choiceCountOf(question: QuestionTypeInput, sections: readonly string[]) {
  if (question.choice?.sure) return question.choice.count;
  for (const section of sections) {
    const count = sectionChoiceCount(section, question.number);
    if (count) return count;
  }
  return question.choice?.count ?? null;
}

/**
 * A 选择题 as 单选题 or 多选题 where the paper says which. Subjects that list only 选择题 keep the name for one correct
 * choice.
 */
function toldApart(type: string, question: QuestionTypeInput, sections: readonly string[], course: string | null): string {
  if (type !== CHOICE || question.group) return type;
  const count = choiceCountOf(question, sections);
  return count === "many" ? MULTIPLE_CHOICE : count === "one" && tellsChoicesApart(course) ? SINGLE_CHOICE : type;
}

/**
 * A question's type as the paper gives it: the one set on it, else the one the nearest section heading names
 * (`sections` from the nearest outward, see `nearestSections`), else what its section says of its choices. Null when
 * only its shape suggests one.
 */
export function toldQuestionType(question: QuestionTypeInput, sections: readonly string[], course: string | null): string | null {
  const own = typeof question.typeName === "string" ? question.typeName.trim() : "";
  // Set as 选择题 it leaves open which, where the subject tells them apart; elsewhere that is the type.
  if (own) return own === CHOICE && !tellsChoicesApart(course) ? own : toldApart(own === SINGLE_CHOICE || own === "单项选择题" ? courseQuestionTypeName(SINGLE_CHOICE, course) : own, question, sections, course);
  for (const section of sections) {
    const found = questionTypeFromHeading(section, course);
    if (found) return toldApart(found, question, sections, course);
  }
  const shape = shapeType(question, course);
  return shape === CHOICE && sections.some(section => sectionChoiceCount(section, question.number)) ? toldApart(shape, question, sections, course) : null;
}

/** A question's type: the one the paper gives it, else how it is answered. */
export const questionTypeOf = (question: QuestionTypeInput, sections: readonly string[], course: string | null): string =>
  toldQuestionType(question, sections, course) ?? structuralQuestionType(question, course);

/** A name some subject shows as a type, which therefore is no knowledge-point tag. */
export const isQuestionTypeName = (name: string) => shownAnywhere.has(name);

/**
 * What a type means for answering and layout: an essay has no answer key to fill in, a 多选题 takes
 * several letters where other choice questions take one, and a matching group lays out its answers apart.
 */
export type QuestionTypeRole = "writing" | "multiple-answer" | "matching";
const ROLE_TYPES: ReadonlyArray<[QuestionTypeRole, ReadonlySet<string>]> = [
  ["writing", new Set(["作文", "书面表达", "习作", "写作"])],
  ["multiple-answer", new Set(["多选题", "多项选择题", "不定项选择题"])],
  ["matching", new Set(["信息匹配", "匹配题"])]
];
/** A type's role, also for another spelling every subject reads as the same type (读后续写 is 书面表达). */
export function questionTypeRole(name: string | null | undefined): QuestionTypeRole | null {
  const value = name?.trim();
  if (!value) return null;
  const names = [value, anyCanonical.get(value)];
  return ROLE_TYPES.find(([, types]) => names.some(item => item && types.has(item)))?.[0] ?? null;
}

/** A question's role: that of its own type, else of the type its heading or shape gives. */
export const questionRoleOf = (question: QuestionTypeInput, headings: readonly string[], course: string | null) =>
  questionTypeRole(questionTypeOf(question, headings, course));

/** A subquestion shows no type of its own: its role is that of a type set on it, if any. */
export const subQuestionRoleOf = (attrs: { typeName?: unknown } | null | undefined) =>
  questionTypeRole(typeof attrs?.typeName === "string" ? attrs.typeName : null);

/** The name a role takes in a course. */
export function questionRoleName(role: QuestionTypeRole, course: string | null): string {
  return courseQuestionTypeName({ "writing": "作文", "multiple-answer": "多选题", "matching": "信息匹配" }[role], course);
}

/** Types in the order papers print them; names no subject lists come last. */
export function compareQuestionTypes(left: string, right: string): number {
  return (orderOf.get(left) ?? Infinity) - (orderOf.get(right) ?? Infinity) || left.localeCompare(right, "zh-Hans-CN");
}
