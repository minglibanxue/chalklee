/**
 * A paper and its answers are often two files beside each other, named alike: 期中数学试卷.pdf and 期中数学答案.pdf, or
 * 某某卷（原卷版）.docx and 某某卷（解析版）.docx. Such a pair is converted into one ChalkLee, the answers after the paper.
 */
interface NamedFile { path: string; name: string; extension: string }

// Longest first, so that 参考答案 goes before 答案 and 解析版 before 解析.
const ANSWER_WORDS = ["答案与解析", "答案及解析", "答案和解析", "答案解析", "参考答案", "详细解析", "试题解析", "解析版", "答案版", "教师版", "教师用", "详解", "答案", "解析"];
const PAPER_WORDS = ["原卷版", "学生版", "试题卷", "考试卷", "练习卷", "试卷", "试题", "原卷", "题目"];
// A file that holds both the paper and its answers: 试题及答案, 试卷+答案, 含答案, 附答案解析.
const BOTH = /(?<!答案)(?:及|和|与|\+|含|附|带|加)\s*(?:参考)?(?:答案|解析)/;

const plain = (name: string) => name.normalize("NFKC").replace(/\.[^.]+$/, "").toLowerCase()
  // A browser's second download of the same file: (1), (2).
  .replace(/\s*\(\d{1,2}\)$/, "");
const family = (extension: string) => extension === "pdf" ? "pdf" : extension === "doc" || extension === "docx" ? "word" : undefined;
/** Two originals that can be converted as one: both PDF, or both Word. */
export const sameKindOfOriginal = (a: string, b: string) => !!family(a) && family(a) === family(b);
const folderOf = (file: NamedFile) => file.path.slice(0, Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\")));

/** What is left of a name once the words for the version of the file are taken out. */
function nameKey(name: string): string {
  let key = plain(name);
  for (const word of [...ANSWER_WORDS, ...PAPER_WORDS].sort((a, b) => b.length - a.length)) key = key.split(word).join(" ");
  return key.replace(/[\s()[\]{}<>【】《》\-_—–·.,、:;!?+]/g, "");
}

const VERSION_MARK = new RegExp(`\\s*[(（\\[【]\\s*(?:${[...ANSWER_WORDS, ...PAPER_WORDS].join("|")})\\s*[)）\\]】]`, "g");
/** A name or title without the bracketed words for the version printed: 某某卷（原卷版） and 某某卷（解析版） are both 某某卷. */
export const withoutVersionMark = (text: string) => text.replace(VERSION_MARK, "").trim();

/** Its name says it holds a paper and its answers both, as 试题及答案. */
export const holdsPaperAndAnswers = (name: string) => BOTH.test(plain(name));
/** Its name says it holds answers only, not a paper with them. */
export function isAnswerFileName(name: string): boolean {
  const text = plain(name);
  return ANSWER_WORDS.some(word => text.includes(word)) && !BOTH.test(text);
}

/**
 * The answer file of each paper among these files, by the paper's path: one beside it, of the same kind (PDF with PDF,
 * Word with Word), whose name is the paper's but for the words saying it is the answers. A paper that two answer files
 * fit, or an answer file that two papers fit, is left alone: there is no telling which belongs to which.
 */
export function answerFilePairs<T extends NamedFile>(files: readonly T[]): Map<string, T> {
  const papers = files.filter(file => family(file.extension) && !isAnswerFileName(file.name) && !BOTH.test(plain(file.name)));
  const answers = files.filter(file => family(file.extension) && isAnswerFileName(file.name));
  const fits = (paper: T, answer: T) => paper.path !== answer.path && folderOf(paper) === folderOf(answer) && family(paper.extension) === family(answer.extension)
    && nameKey(paper.name) === nameKey(answer.name);
  const pairs = new Map<string, T>();
  for (const paper of papers) {
    const found = answers.filter(answer => fits(paper, answer));
    if (found.length === 1 && papers.filter(other => fits(other, found[0])).length === 1) pairs.set(paper.path, found[0]);
  }
  return pairs;
}

/** The paper and its answer file that `file` is one of, among the files of its folder; undefined when it is neither. */
export function answerFilePairOf<T extends NamedFile>(file: T, siblings: readonly T[]): { paper: T; answers: T } | undefined {
  const all = siblings.some(item => item.path === file.path) ? siblings : [file, ...siblings];
  for (const [paperPath, answers] of answerFilePairs(all)) {
    if (paperPath === file.path || answers.path === file.path) return { paper: all.find(item => item.path === paperPath)!, answers };
  }
  return undefined;
}
