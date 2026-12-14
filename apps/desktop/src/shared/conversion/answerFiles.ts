/**
 * A paper and its answers are often two files beside each other, named alike: 期中数学试卷.pdf and 期中数学答案.pdf, or
 * 某某卷（原卷版）.docx and 某某卷（解析版）.docx. Such a pair is converted into one ChalkLee, the answers after the paper.
 */
interface NamedFile { answerPaths?: readonly string[]; path: string; name: string; extension: string }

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
export const folderOf = (file: { path: string }) => file.path.slice(0, Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\")));

/** What is left of a name once the words for the version of the file are taken out. */
const versionWords = [...ANSWER_WORDS, ...PAPER_WORDS].sort((a, b) => b.length - a.length);
function nameKey(name: string): string {
  let key = plain(name);
  for (const word of versionWords) key = key.split(word).join(" ");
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

export const canLinkAnswers = (file: NamedFile) => !!family(file.extension);

/** A key and a commentary are complementary. Two versions of either need a teacher's choice. */
function role(file: NamedFile) {
  const name = plain(file.name);
  const explanation = /解析|详解/.test(name);
  return /教师/.test(name) || explanation && name.includes("答案") ? "both" : explanation ? "analysis" : "key";
}

export interface AnswerGroup<T> { paper: T; answers: T[] }

/** Index a group by every member. An explicit empty list opts the paper out of name matching. */
export function answerGroups<T extends NamedFile>(files: readonly T[]): Map<string, AnswerGroup<T>> {
  const groups = new Map<string, AnswerGroup<T>>();
  const add = (paper: T, answers: T[]) => {
    const group = { paper, answers };
    for (const file of [paper, ...answers]) groups.set(file.path, group);
  };
  const byPath = new Map(files.map(file => [file.path, file]));
  for (const file of files) {
    if (!file.answerPaths) continue;
    const answers = file.answerPaths.map(path => byPath.get(path));
    if (answers.length && answers.every((answer): answer is T => !!answer)) add(file, answers);
  }
  const buckets = new Map<string, { papers: T[]; answers: T[] }>();
  for (const file of files) {
    if (!canLinkAnswers(file) || groups.has(file.path) || file.answerPaths || holdsPaperAndAnswers(file.name)) continue;
    const key = JSON.stringify([folderOf(file), family(file.extension), nameKey(file.name)]);
    const bucket = buckets.get(key) ?? { papers: [], answers: [] };
    (isAnswerFileName(file.name) ? bucket.answers : bucket.papers).push(file);
    buckets.set(key, bucket);
  }
  for (const { papers, answers } of buckets.values()) {
    if (papers.length !== 1) continue;
    if (answers.length === 1) add(papers[0], answers);
    if (answers.length === 2) {
      const key = answers.find(file => role(file) === "key"), analysis = answers.find(file => role(file) === "analysis");
      if (key && analysis) add(papers[0], [key, analysis]);
    }
  }
  return groups;
}
