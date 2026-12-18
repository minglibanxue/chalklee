import { chalkLeeColumnLayout } from "./columnLayout";
import { chalkLeePageDecorationArea, chalkLeePageDecorationShows, type ChalkLeePageAppearance, type ChalkLeePageDecoration } from "@chalklee/format";

/**
 * 密封线 and 水印: drawings on the page a teacher turns on for a paper, kept among its page decorations under an id of
 * their own. They belong to the paper, not to its look: changing the template keeps them.
 */
export interface ChalkLeePaperMarks { seal: boolean; watermark: string }
export const CHALKLEE_WATERMARK_MAX_LENGTH = 20;

/** How a seal is drawn: its line, and the words that break it. */
export type ChalkLeeSealLook = "standard" | "notice" | "dashed" | "solid" | "binding";
export const CHALKLEE_SEAL_LOOKS: readonly { id: ChalkLeeSealLook; name: string; words: string; line: "dots" | "dashes" | "solid" }[] = [
  { id: "standard", name: "标准", words: "密封线", line: "dots" },
  { id: "notice", name: "提示", words: "密封线内不要答题", line: "dots" },
  { id: "dashed", name: "虚线", words: "密封线", line: "dashes" },
  { id: "solid", name: "实线", words: "密封线", line: "solid" },
  { id: "binding", name: "装订线", words: "装订线", line: "dots" }
];
/** What a student fills in outside the line, in the order offered. */
export const CHALKLEE_SEAL_FIELDS = ["学校", "年级", "班级", "姓名", "学号", "考号", "座位号"] as const;
const SEAL_FIELDS_MAX = 8, SEAL_FIELD_MAX_LENGTH = 6;
/**
 * A seal's settings, kept on its own drawing. It is on the first page of questions, the odd pages after it (the front
 * of each sheet printed on both sides), or every page.
 */
export interface ChalkLeeSeal { look: ChalkLeeSealLook; fields: string[]; color: string; pages: "first" | "odd" | "all" }
export const CHALKLEE_SEAL_STANDARD: ChalkLeeSeal = { look: "standard", fields: ["学校", "班级", "姓名", "考号"], color: "#111111", pages: "first" };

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

/** The paper's seal and its settings; a seal drawn before it had any is the standard one. */
export function chalkLeeSealOf(decorations: readonly ChalkLeePageDecoration[] | undefined): ChalkLeeSeal | null {
  const seal = decorations?.find(isChalkLeeSeal);
  if (!seal) return null;
  const tag = /^\s*<svg\b[^>]*>/.exec(seal.svg)?.[0] ?? "";
  const attribute = (name: string) => { const value = new RegExp(`\\sdata-${name}="([^"]*)"`).exec(tag)?.[1]; return value === undefined ? undefined : unescapeXml(value); };
  const fields = attribute("fields");
  return chalkLeeSealSettled({
    look: attribute("look") as ChalkLeeSealLook | undefined,
    fields: fields === undefined ? undefined : fields.split(","),
    color: attribute("color"),
    pages: seal.pages as ChalkLeeSeal["pages"] | undefined
  });
}

/** Settings as given, made whole and kept to what can be drawn. */
export function chalkLeeSealSettled(seal: Partial<ChalkLeeSeal>, base: ChalkLeeSeal = CHALKLEE_SEAL_STANDARD): ChalkLeeSeal {
  const fields = seal.fields === undefined ? base.fields
    : [...new Set(seal.fields.map(field => field.replace(/[,\s]/g, "").slice(0, SEAL_FIELD_MAX_LENGTH)).filter(Boolean))].slice(0, SEAL_FIELDS_MAX);
  return {
    look: CHALKLEE_SEAL_LOOKS.some(look => look.id === seal.look) ? seal.look! : base.look,
    fields,
    color: seal.color && /^#[0-9a-f]{6}$/i.test(seal.color) ? seal.color.toLowerCase() : base.color,
    pages: seal.pages === "odd" || seal.pages === "all" || seal.pages === "first" ? seal.pages : base.pages
  };
}

/** The decorations with the seal set as asked, on or off, keeping what is not asked. */
export function chalkLeeWithSeal(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance, seal: Partial<ChalkLeeSeal>): ChalkLeePageDecoration[] {
  const next = (decorations ?? []).filter(item => !isChalkLeeSeal(item));
  return [...next, sealLine(page, chalkLeeSealSettled(seal, chalkLeeSealOf(decorations) ?? CHALKLEE_SEAL_STANDARD))];
}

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
  // On again, or drawn again for a new page, the seal keeps its settings.
  if (patch.seal !== undefined) put(SEAL, patch.seal ? sealLine(page, chalkLeeSealOf(decorations) ?? CHALKLEE_SEAL_STANDARD) : null);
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

/** The left margin, read from the bottom up: what each student fills in, outside a line its words break. */
function sealLine(page: ChalkLeePageAppearance, seal: ChalkLeeSeal): ChalkLeePageDecoration {
  const area = chalkLeePageDecorationArea(page, "left");
  // Older papers can contain a seal even with a zero margin.
  const margin = area.width || SEAL_MARGIN_PT;
  // A narrow margin draws it smaller rather than over the text.
  const scale = Math.min(1, margin / 46), width = margin / scale, length = area.height / scale;
  const line = width - 11, words = width - 29, colour = seal.color;
  const look = CHALKLEE_SEAL_LOOKS.find(item => item.id === seal.look) ?? CHALKLEE_SEAL_LOOKS[0];
  const labels = seal.fields.map(name => [...name].length * 10.5 + 3), gap = 16;
  const taken = labels.reduce((sum, label) => sum + label, 0) + Math.max(0, labels.length - 1) * gap;
  const blank = labels.length ? Math.max(12, Math.min(120, (length - taken) / labels.length)) : 0;
  let x = (length - taken - labels.length * blank) / 2;
  const field = seal.fields.map((name, index) => {
    const at = x;
    x += labels[index] + blank + gap;
    return `<text x="${round(at)}" y="${round(words)}">${escapeXml(name)}</text><path d="M${round(at + labels[index])} ${round(words + 2)}h${round(blank)}" stroke="${colour}" stroke-width=".6" fill="none"/>`;
  }).join("");
  const characters = [...look.words];
  const marks = characters.map((mark, index) => ({ mark, at: length * (index + 1) / (characters.length + 1) }));
  // Each word sits in a break in the line, the breaks narrower when the words are many.
  const room = Math.min(11, length / (characters.length + 1) / 2 - 2);
  const segments = [0, ...marks.map(item => item.at + room)].map((from, index) => `M${round(from)} ${round(line)}H${round(index < marks.length ? marks[index].at - room : length)}`).join("");
  const stroke = look.line === "dots" ? `stroke-width=".75" stroke-dasharray="2 3"` : look.line === "dashes" ? `stroke-width=".75" stroke-dasharray="6 3"` : `stroke-width=".6"`;
  return { place: "left", pages: seal.pages, svg: `<svg id="${SEAL}" data-look="${look.id}" data-fields="${escapeXml(seal.fields.join(","))}" data-color="${colour}" `
    + `viewBox="0 0 ${round(width)} ${round(length)}" font-family="'Songti SC', SimSun, serif" font-size="10.5" fill="${colour}">`
    + `<g transform="translate(0 ${round(length)}) rotate(-90)"><g stroke="none">${field}</g>`
    + `<path d="${segments}" stroke="${colour}" ${stroke} fill="none"/>`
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
