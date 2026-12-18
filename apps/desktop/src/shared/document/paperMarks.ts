import { chalkLeeColumnLayout } from "./columnLayout";
import { chalkLeePageDecorationArea, chalkLeePageDecorationShows, type ChalkLeePageAppearance, type ChalkLeePageDecoration } from "@chalklee/format";

/**
 * 密封线 and 水印: drawings on the page a teacher turns on for a paper, kept among its page decorations under an id of
 * their own. They belong to the paper, not to its look: changing the template keeps them.
 */
export interface ChalkLeePaperMarks { seal: boolean; watermark: string }
export const CHALKLEE_WATERMARK_MAX_LENGTH = 20;

const SEAL = "chalklee-seal", WATERMARK = "chalklee-watermark";
const markOf = (decoration: ChalkLeePageDecoration) => /^\s*<svg\b[^>]*\sid="(chalklee-(?:seal|watermark))"/.exec(decoration.svg)?.[1] ?? null;
export const isChalkLeeSeal = (decoration: ChalkLeePageDecoration) => markOf(decoration) === SEAL;

/** A seal belongs to the first sheet of questions. Other decorations count the cover and contents. */
export function chalkLeePaperDecorationShows(item: ChalkLeePageDecoration, page: number, front: number) {
  return page > front && chalkLeePageDecorationShows(item, isChalkLeeSeal(item) ? page - front : page);
}

const SEAL_MARGIN_PT = 36;
/** A zero margin has no drawing area. Make room in the same edit that adds the seal, without losing a column. */
export function chalkLeePageWithSealRoom(page: ChalkLeePageAppearance): ChalkLeePageAppearance | null {
  if (page.marginsPt.left > 0) return page;
  const next = { ...page, marginsPt: { ...page.marginsPt, left: SEAL_MARGIN_PT } };
  const columns = chalkLeeColumnLayout(next);
  if (columns.count !== (page.columnCount ?? 1) || columns.widthPt < 36) return null;
  return next;
}

const escapeXml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
const unescapeXml = (value: string) => value.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
const round = (value: number) => Math.round(value * 10) / 10;

export function chalkLeePaperMarks(decorations: readonly ChalkLeePageDecoration[] | undefined): ChalkLeePaperMarks {
  const watermark = decorations?.find(item => markOf(item) === WATERMARK);
  return { seal: Boolean(decorations?.some(isChalkLeeSeal)), watermark: watermark ? unescapeXml(/<text\b[^>]*>([^<]*)<\/text>/.exec(watermark.svg)?.[1] ?? "") : "" };
}

/** The decorations with the marks set as asked; what else is drawn on the page stays. */
export function chalkLeeWithPaperMarks(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance, patch: Partial<ChalkLeePaperMarks>): ChalkLeePageDecoration[] {
  let next = [...decorations ?? []];
  const put = (id: string, mark: ChalkLeePageDecoration | null) => {
    next = next.filter(item => markOf(item) !== id);
    if (mark) next.push(mark);
  };
  if (patch.seal !== undefined) put(SEAL, patch.seal ? sealLine(page) : null);
  if (patch.watermark !== undefined) {
    const words = patch.watermark.replace(/\s+/g, " ").trim().slice(0, CHALKLEE_WATERMARK_MAX_LENGTH);
    put(WATERMARK, words ? watermarkOf(page, words) : null);
  }
  return next;
}

/** The marks drawn again for the page as it now is, after its size or margins changed. */
export function chalkLeePaperMarksRedrawn(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance): ChalkLeePageDecoration[] {
  const { seal, watermark } = chalkLeePaperMarks(decorations);
  return chalkLeeWithPaperMarks(decorations, page, { ...(seal ? { seal } : {}), ...(watermark ? { watermark } : {}) });
}

/** What is drawn on the page besides the marks: the look's own. */
export const chalkLeeDecorationsWithoutMarks = (decorations: readonly ChalkLeePageDecoration[] | undefined): ChalkLeePageDecoration[] => (decorations ?? []).filter(item => !markOf(item));

/** A template's decorations on a document: the marks the document has stay, and those only the template has come with it. */
export function chalkLeeDecorationsKeepingMarks(own: readonly ChalkLeePageDecoration[] | undefined, taken: readonly ChalkLeePageDecoration[] | undefined): ChalkLeePageDecoration[] {
  const marks = (own ?? []).filter(markOf), kept = new Set(marks.map(markOf));
  return [...(taken ?? []).filter(item => !kept.has(markOf(item))), ...marks];
}

/** First page's left margin, read from the bottom up: what each student fills in, outside a dotted line saying 密封线. */
function sealLine(page: ChalkLeePageAppearance): ChalkLeePageDecoration {
  const area = chalkLeePageDecorationArea(page, "left");
  // Older papers can contain a seal even with a zero margin.
  const margin = area.width || SEAL_MARGIN_PT;
  // A narrow margin draws it smaller rather than over the text.
  const scale = Math.min(1, margin / 46), width = margin / scale, length = area.height / scale;
  const line = width - 11, words = width - 29;
  const fields = ["学校", "班级", "姓名", "考号"], label = 24, gap = 16;
  const blank = Math.min(120, (length - fields.length * label - (fields.length - 1) * gap) / fields.length);
  const start = (length - fields.length * (label + blank) - (fields.length - 1) * gap) / 2;
  const field = fields.map((name, index) => {
    const x = start + index * (label + blank + gap);
    return `<text x="${round(x)}" y="${round(words)}">${name}</text><path d="M${round(x + label)} ${round(words + 2)}h${round(blank)}"/>`;
  }).join("");
  const marks = ["密", "封", "线"].map((mark, index) => ({ mark, at: length * (index + 1) / 4 }));
  const dots = [0, ...marks.map(item => item.at + 11)].map((from, index) => `M${round(from)} ${round(line)}H${round(index < marks.length ? marks[index].at - 11 : length)}`).join("");
  return { place: "left", pages: "first", svg: `<svg id="${SEAL}" viewBox="0 0 ${round(width)} ${round(length)}" font-family="'Songti SC', SimSun, serif" font-size="10.5" fill="#111111">`
    + `<g transform="translate(0 ${round(length)}) rotate(-90)"><g fill="#111111" stroke="none">${field.replace(/<path/g, `<path stroke="#111111" stroke-width=".6" fill="none"`)}</g>`
    + `<path d="${dots}" stroke="#111111" stroke-width=".75" stroke-dasharray="2 3" fill="none"/>`
    + `<g font-size="9.5" text-anchor="middle">${marks.map(item => `<text x="${round(item.at)}" y="${round(line + 3.4)}">${item.mark}</text>`).join("")}</g></g></svg>` };
}

/** Faint words across every page's body. */
function watermarkOf(page: ChalkLeePageAppearance, words: string): ChalkLeePageDecoration {
  const { width, height } = chalkLeePageDecorationArea(page, "content");
  const ems = [...words].reduce((sum, char) => sum + (/[\u2E80-\uFFFF]/.test(char) ? 1.12 : .66), 0);
  const size = Math.max(16, Math.min(76, Math.hypot(width, Math.min(height, width * 1.1)) * .74 / Math.max(1, ems)));
  return { place: "content", svg: `<svg id="${WATERMARK}" viewBox="0 0 ${round(width)} ${round(height)}">`
    + `<text x="${round(width / 2)}" y="${round(height / 2)}" transform="rotate(-32 ${round(width / 2)} ${round(height / 2)})" text-anchor="middle" dominant-baseline="middle" `
    + `font-family="'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="${round(size)}" letter-spacing="${round(size * .12)}" fill="#8b8d98" fill-opacity=".13">${escapeXml(words)}</text></svg>` };
}
