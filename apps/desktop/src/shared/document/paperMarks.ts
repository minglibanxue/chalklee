import { chalkLeeColumnLayout } from "./columnLayout";
import { chalkLeePagePicturesRedrawn } from "./pagePictures";
import { chalkLeeDecorationPresetOf, chalkLeeDecorationPresetsRedrawn, chalkLeePageWithDecorationPreset } from "./decorationPresets";
import type { ChalkLeePalette } from "./palettes";
import { chalkLeePageDecorationArea, chalkLeePageDecorationShows, type ChalkLeeAppearance, type ChalkLeePageAppearance, type ChalkLeePageDecoration } from "@chalklee/format";

/**
 * 密封线 and 水印: drawings on the page a teacher turns on for a paper, kept among its page decorations under an id of
 * their own. They belong to the paper, not to its look: changing the template keeps them.
 */
export interface ChalkLeePaperMarks {
  seal: boolean;
  /** A word watermark's words; empty for none or a picture. */
  watermark: string;
  /** The watermark is a picture. */
  watermarkImage: boolean;
}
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
export const isChalkLeeWatermark = (decoration: ChalkLeePageDecoration) => markOf(decoration) === WATERMARK;

/** A seal belongs to the first sheet of questions. Other decorations count the cover and contents. */
export function chalkLeePaperDecorationShows(item: ChalkLeePageDecoration, page: number, front: number) {
  // The seal and what is drawn over the body count from the first page of questions: a cover or contents has neither.
  return page > front && chalkLeePageDecorationShows(item, isChalkLeeSeal(item) || item.place === "content" || item.place === "page" ? page - front : page);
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
const XML_NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (value: string) => value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi,
  (whole, decimal?: string, hex?: string, named?: string) => decimal ? String.fromCodePoint(Number(decimal)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : XML_NAMED[named!.toLowerCase()] ?? whole);
const round = (value: number) => Math.round(value * 10) / 10;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * A watermark: words or a picture, faint under what is printed. Its centre is a share of the body's width and height
 * from the body's top left: 0–1 is within the body, and it goes on into the margins, the header and the footer as far as
 * the paper's edge. A word watermark's size is a share of the size that spans the body, a picture's a share of its width.
 * Tiled, copies of it cover the whole sheet in rows along its angle, each row set half a step along; the one at its centre
 * places them all.
 */
export interface ChalkLeeWatermark {
  kind: "text" | "image";
  text: string;
  /** A picture as a data URL, small enough to be kept with the drawing. */
  image: string | null;
  /** The picture's height over its width. */
  ratio: number;
  x: number;
  y: number;
  size: number;
  angle: number;
  opacity: number;
  color: string;
  pages: "all" | "first";
  /** Copies cover the whole sheet. */
  tile: boolean;
  /** Tiled, the room between copies, a share of the body's width. */
  gap: number;
}
const WATERMARK_TEXT: Omit<ChalkLeeWatermark, "kind" | "text" | "image" | "ratio"> = { x: .5, y: .5, size: 1, angle: -32, opacity: .13, color: "#8b8d98", pages: "all", tile: false, gap: .12 };
const WATERMARK_IMAGE = { size: .5, angle: 0, opacity: .15 };
/** Tiled, each copy starts smaller. */
const WATERMARK_TILE_SIZE = { text: .3, image: .15 } as const;
/** A picture's data URL leaves room in its drawing for the rest, within what a page drawing may hold. */
export const CHALKLEE_WATERMARK_IMAGE_MAX_LENGTH = 56_000;
const WATERMARK_IMAGE_URL = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
const clamp = (value: number | undefined, min: number, max: number, fallback: number) => value === undefined || !Number.isFinite(value) ? fallback : Math.min(max, Math.max(min, value));

/** The paper's watermark and its settings; one drawn before it had any is the standard word watermark. */
export function chalkLeeWatermarkOf(decorations: readonly ChalkLeePageDecoration[] | undefined): ChalkLeeWatermark | null {
  const drawn = decorations?.find(item => markOf(item) === WATERMARK);
  if (!drawn) return null;
  const tag = /^\s*<svg\b[^>]*>/.exec(drawn.svg)?.[0] ?? "";
  const attribute = (name: string) => { const value = new RegExp(`\\sdata-${name}="([^"]*)"`).exec(tag)?.[1]; return value === undefined ? undefined : unescapeXml(value); };
  const number = (name: string) => { const value = attribute(name); return value === undefined ? undefined : Number(value); };
  const image = /<image\b[^>]*\shref="(data:image\/[^"]+)"/.exec(drawn.svg)?.[1] ?? null;
  const kind = attribute("kind") === "image" && image ? "image" : "text";
  const text = attribute("text") ?? unescapeXml(/<text\b[^>]*>([^<]*)<\/text>/.exec(drawn.svg)?.[1] ?? "");
  return chalkLeeWatermarkSettled({
    kind, text, image, ratio: number("ratio"), x: number("x"), y: number("y"), size: number("size"), angle: number("angle"),
    opacity: number("opacity"), color: attribute("color"), pages: drawn.pages as ChalkLeeWatermark["pages"] | undefined,
    tile: attribute("tile") === "true", gap: number("gap")
  });
}

/**
 * Settings as given, made whole and kept to what can be drawn; none where there is nothing to draw. Words and a
 * picture start at their own size and angle, and tiling or not at its own size; the place, depth, pages and tiling
 * carry over from words to a picture and back.
 */
export function chalkLeeWatermarkSettled(change: Partial<ChalkLeeWatermark>, base?: ChalkLeeWatermark | null): ChalkLeeWatermark | null {
  const kind = change.kind ?? base?.kind ?? "text";
  const tile = typeof change.tile === "boolean" ? change.tile : base?.tile ?? false;
  const own = { ...WATERMARK_TEXT, ...kind === "image" ? WATERMARK_IMAGE : {}, ...tile ? { size: WATERMARK_TILE_SIZE[kind] } : {} };
  const carried = base ? { ...own, x: base.x, y: base.y, opacity: base.opacity, pages: base.pages, color: base.color, gap: base.gap } : own;
  const from = base && base.kind === kind ? { ...base, ...base.tile === tile ? {} : { size: own.size } } : carried;
  const text = (change.text ?? base?.text ?? "").replace(/\s+/g, " ").trim().slice(0, CHALKLEE_WATERMARK_MAX_LENGTH);
  const image = change.image !== undefined ? change.image : base?.image ?? null;
  const usable = image && image.length <= CHALKLEE_WATERMARK_IMAGE_MAX_LENGTH && WATERMARK_IMAGE_URL.test(image) ? image : null;
  if (kind === "text" ? !text : !usable) return null;
  return {
    kind, text, image: usable, ratio: clamp(change.ratio ?? base?.ratio, .05, 20, 1),
    x: clamp(change.x ?? from.x, -2, 3, own.x), y: clamp(change.y ?? from.y, -2, 3, own.y),
    size: clamp(change.size ?? from.size, kind === "image" ? .05 : .2, kind === "image" ? 1 : 1.6, own.size),
    angle: clamp(change.angle ?? from.angle, -90, 90, own.angle),
    opacity: clamp(change.opacity ?? from.opacity, .03, .6, own.opacity),
    color: change.color && /^#[0-9a-f]{6}$/i.test(change.color) ? change.color.toLowerCase() : from.color,
    pages: change.pages === "all" || change.pages === "first" ? change.pages : from.pages,
    tile, gap: clamp(change.gap ?? from.gap, .02, .4, own.gap)
  };
}

/** The decorations with the watermark set as asked, keeping what is not asked; nothing to draw takes it off. */
export function chalkLeeWithWatermark(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance, change: Partial<ChalkLeeWatermark>): ChalkLeePageDecoration[] {
  const next = (decorations ?? []).filter(item => markOf(item) !== WATERMARK);
  const watermark = chalkLeeWatermarkSettled(change, chalkLeeWatermarkOf(decorations));
  return watermark ? [...next, watermarkOf(page, chalkLeeWatermarkOnPaper(page, watermark))] : next;
}

/** How far the watermark's centre can go, in shares of the body: from the body out to the paper's edges. */
export function chalkLeeWatermarkReach(page: ChalkLeePageAppearance) {
  const body = chalkLeePageDecorationArea(page, "content"), sheet = chalkLeePageDecorationArea(page, "page");
  const width = Math.max(1, body.width), height = Math.max(1, body.height);
  return { left: -body.x / width, right: (sheet.width - body.x) / width, top: -body.y / height, bottom: (sheet.height - body.y) / height };
}

/** The watermark with its centre kept on the paper. */
function chalkLeeWatermarkOnPaper(page: ChalkLeePageAppearance, watermark: ChalkLeeWatermark): ChalkLeeWatermark {
  const reach = chalkLeeWatermarkReach(page);
  return { ...watermark, x: Math.min(reach.right, Math.max(reach.left, watermark.x)), y: Math.min(reach.bottom, Math.max(reach.top, watermark.y)) };
}

/** Where the watermark is drawn in the body, in points: its centre, its size before turning, and its angle. */
export function chalkLeeWatermarkBox(page: ChalkLeePageAppearance, watermark: ChalkLeeWatermark) {
  const { width, height } = chalkLeePageDecorationArea(page, "content");
  const centre = { x: watermark.x * width, y: watermark.y * height };
  if (watermark.kind === "image") {
    const w = watermark.size * width;
    return { ...centre, width: w, height: w * watermark.ratio, angle: watermark.angle };
  }
  const { size, ems } = watermarkWords(width, height, watermark);
  return { ...centre, width: size * ems + size * .12 * Math.max(0, [...watermark.text].length - 1), height: size * 1.2, angle: watermark.angle };
}

/** A word watermark's size: what spans the page across, then the share chosen. */
function watermarkWords(width: number, height: number, watermark: ChalkLeeWatermark) {
  const ems = [...watermark.text].reduce((sum, char) => sum + (/[\u2E80-\uFFFF]/.test(char) ? 1.12 : .66), 0);
  const fit = Math.max(16, Math.min(76, Math.hypot(width, Math.min(height, width * 1.1)) * .74 / Math.max(1, ems)));
  return { size: fit * watermark.size, ems };
}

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
  const watermark = chalkLeeWatermarkOf(decorations);
  return { seal: Boolean(decorations?.some(isChalkLeeSeal)), watermark: watermark?.kind === "text" ? watermark.text : "", watermarkImage: watermark?.kind === "image" };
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
  // New words keep where and how the watermark was drawn; none take it off, a picture too.
  if (patch.watermark !== undefined) {
    const watermark = chalkLeeWatermarkSettled({ kind: "text", text: patch.watermark }, chalkLeeWatermarkOf(decorations));
    put(WATERMARK, watermark ? watermarkOf(page, watermark) : null);
  }
  return next;
}

/** The marks and the 装饰 drawn again for the page as it now is, after its size or margins changed. */
export function chalkLeePaperMarksRedrawn(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance): ChalkLeePageDecoration[] {
  const { seal } = chalkLeePaperMarks(decorations);
  const next = chalkLeeDecorationPresetsRedrawn(chalkLeePagePicturesRedrawn(chalkLeeWithPaperMarks(decorations, page, seal ? { seal } : {}), page), page);
  return chalkLeeWatermarkOf(next) ? chalkLeeWithWatermark(next, page, {}) : next;
}

/**
 * The page and its drawings with a built-in decoration added or taken off, as 装饰 does it; where a note column moved
 * the outer margin, everything else on the page is drawn again for it.
 */
export function chalkLeePaperWithDecorationPreset(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance, id: string, palette: Pick<ChalkLeePalette, "primary" | "secondary">) {
  const next = chalkLeePageWithDecorationPreset(decorations, page, id, palette);
  return next.page === page ? next : { page: next.page, decorations: chalkLeePaperMarksRedrawn(next.decorations, next.page) };
}

/** What is drawn on the page besides the marks: the look's own. */
export const chalkLeeDecorationsWithoutMarks = (decorations: readonly ChalkLeePageDecoration[] | undefined): ChalkLeePageDecoration[] => (decorations ?? []).filter(item => !markOf(item));

export const chalkLeeHasPageDecoration = (decorations: readonly ChalkLeePageDecoration[] | undefined) =>
  Boolean(decorations?.some(item => !markOf(item)));

export const chalkLeeHasHeaderGround = (decorations: readonly ChalkLeePageDecoration[] | undefined) =>
  Boolean(decorations?.some(item => {
    const preset = chalkLeeDecorationPresetOf(item);
    return preset === "header-band" || preset === "header-tab";
  }));

/** Screen, template thumbnails and printing share this view. Saved drawings and header ink stay intact. */
export function chalkLeeVisiblePaperLayout<T extends Pick<ChalkLeeAppearance, "pageDecorations" | "hidePageDecorations" | "headerFooter">>(layout: T): T {
  if (!layout.hidePageDecorations) return layout;
  const visible = { ...layout, pageDecorations: layout.pageDecorations?.filter(markOf) };
  // The header over a coloured band uses white text. Fall back to the paper's usual ink while the band is hidden.
  const header = layout.headerFooter?.header;
  if (header?.style?.color?.toLowerCase() === "#ffffff" && chalkLeeHasHeaderGround(layout.pageDecorations)) {
    const { color: _color, ...style } = header.style;
    visible.headerFooter = { ...layout.headerFooter, header: { ...header, style } };
  }
  return visible;
}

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

/** Faint words or a picture under the body, on every page or the first; its settings kept on the drawing. */
function watermarkOf(page: ChalkLeePageAppearance, watermark: ChalkLeeWatermark): ChalkLeePageDecoration {
  if (watermark.tile) return watermarkTiled(page, watermark);
  const body = chalkLeePageDecorationArea(page, "content");
  // Within the body it is drawn there, as every version shows it; reaching past it, on the whole page, under the
  // header and footer as well.
  const box = chalkLeeWatermarkBox(page, watermark), turn0 = Math.abs(box.angle) * Math.PI / 180;
  const across = (Math.abs(box.width * Math.cos(turn0)) + Math.abs(box.height * Math.sin(turn0))) / 2;
  const down = (Math.abs(box.width * Math.sin(turn0)) + Math.abs(box.height * Math.cos(turn0))) / 2;
  const inside = box.x - across >= -.5 && box.x + across <= body.width + .5 && box.y - down >= -.5 && box.y + down <= body.height + .5;
  const place = inside ? "content" as const : "page" as const;
  const { width, height } = inside ? body : chalkLeePageDecorationArea(page, "page");
  const offsetX = inside ? 0 : body.x, offsetY = inside ? 0 : body.y;
  const cx = round(offsetX + watermark.x * body.width), cy = round(offsetY + watermark.y * body.height), turn = `rotate(${round(watermark.angle)} ${cx} ${cy})`;
  const open = `<svg id="${WATERMARK}"${watermarkSettings(watermark)} viewBox="0 0 ${round(width)} ${round(height)}">`;
  const pages = watermark.pages === "first" ? { pages: "first" as const } : {};
  if (watermark.kind === "image" && watermark.image) {
    const w = box.width, h = box.height;
    return { place, ...pages, svg: open + `<image href="${watermark.image}" x="${round(cx - w / 2)}" y="${round(cy - h / 2)}" width="${round(w)}" height="${round(h)}" `
      + `preserveAspectRatio="none" opacity="${round3(watermark.opacity)}" transform="${turn}"/></svg>` };
  }
  return { place, ...pages, svg: open + watermarkWordsDrawn(body, watermark, `x="${cx}" y="${cy}" transform="${turn}"`) + "</svg>" };
}

/** The settings kept on the drawing, read back when it is changed. */
function watermarkSettings(watermark: ChalkLeeWatermark) {
  return [["kind", watermark.kind], ["x", round3(watermark.x)], ["y", round3(watermark.y)], ["size", round3(watermark.size)], ["angle", round(watermark.angle)],
    ["opacity", round3(watermark.opacity)], ["color", watermark.color], ...(watermark.tile ? [["tile", "true"], ["gap", round3(watermark.gap)]] : []),
    ...(watermark.kind === "image" ? [["ratio", round3(watermark.ratio)]] : [["text", escapeXml(watermark.text)]])]
    .map(([name, value]) => ` data-${name}="${value}"`).join("");
}

function watermarkWordsDrawn(body: { width: number; height: number }, watermark: ChalkLeeWatermark, at: string) {
  const { size } = watermarkWords(body.width, body.height, watermark);
  return `<text ${at} text-anchor="middle" dominant-baseline="middle" `
    + `font-family="'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="${round(size)}" letter-spacing="${round(size * .12)}" fill="${watermark.color}" fill-opacity="${round3(watermark.opacity)}">${escapeXml(watermark.text)}</text>`;
}

const WATERMARK_COPY = "chalklee-watermark-copy";
/** What a page drawing may hold. */
const DRAWING_MAX_LENGTH = 60_000;

/**
 * Copies over the whole sheet: one drawn once, turned, then placed in rows along its angle through its centre, each row
 * set half a step along. Rows are further apart for words than for a picture, so slanted lines of words stay apart.
 * Should the copies not fit in a drawing, they are spaced out until they do.
 */
function watermarkTiled(page: ChalkLeePageAppearance, watermark: ChalkLeeWatermark): ChalkLeePageDecoration {
  const body = chalkLeePageDecorationArea(page, "content"), sheet = chalkLeePageDecorationArea(page, "page");
  const box = chalkLeeWatermarkBox(page, watermark);
  const turn = box.angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const cx = body.x + box.x, cy = body.y + box.y, room = watermark.gap * body.width;
  const copy = watermark.kind === "image" && watermark.image
    ? `<image href="${watermark.image}" x="${round(-box.width / 2)}" y="${round(-box.height / 2)}" width="${round(box.width)}" height="${round(box.height)}" `
      + `preserveAspectRatio="none" opacity="${round3(watermark.opacity)}" transform="rotate(${round(box.angle)})"/>`
    : watermarkWordsDrawn(body, watermark, `x="0" y="0" transform="rotate(${round(box.angle)})"`);
  const open = `<svg id="${WATERMARK}"${watermarkSettings(watermark)} viewBox="0 0 ${round(sheet.width)} ${round(sheet.height)}"><defs><g id="${WATERMARK_COPY}">${copy}</g></defs>`;
  // The sheet's corners in the copies' own frame, turned back about the centre: the rows and places that cover it.
  const corners = [[0, 0], [sheet.width, 0], [0, sheet.height], [sheet.width, sheet.height]]
    .map(([x, y]) => [(x - cx) * cos + (y - cy) * sin, -(x - cx) * sin + (y - cy) * cos]);
  const reach = Math.hypot(box.width, box.height) / 2;
  let uses = "";
  for (let spread = 1; ; spread *= 1.15) {
    const along = (box.width + room) * spread, across = (box.height * (watermark.kind === "image" ? 1 : 2.5) + room) * spread;
    const [u0, u1] = [Math.min(...corners.map(c => c[0])) - reach, Math.max(...corners.map(c => c[0])) + reach];
    const [v0, v1] = [Math.min(...corners.map(c => c[1])) - reach, Math.max(...corners.map(c => c[1])) + reach];
    const places: string[] = [];
    for (let row = Math.floor(v0 / across); row <= Math.ceil(v1 / across); row++) {
      const shift = Math.abs(row) % 2 ? along / 2 : 0;
      for (let column = Math.floor((u0 - shift) / along); column <= Math.ceil((u1 - shift) / along); column++) {
        const u = column * along + shift, v = row * across;
        const x = cx + u * cos - v * sin, y = cy + u * sin + v * cos;
        if (x < -reach || y < -reach || x > sheet.width + reach || y > sheet.height + reach) continue;
        places.push(`<use href="#${WATERMARK_COPY}" x="${round(x)}" y="${round(y)}"/>`);
      }
    }
    uses = places.join("");
    if (open.length + uses.length + 6 <= DRAWING_MAX_LENGTH || places.length <= 1) break;
  }
  return { place: "page", ...watermark.pages === "first" ? { pages: "first" as const } : {}, svg: `${open}${uses}</svg>` };
}
