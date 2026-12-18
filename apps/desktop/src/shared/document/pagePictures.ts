import { CHALKLEE_PAGE_DECORATION_LIMIT, chalkLeePageDecorationArea, type ChalkLeePageAppearance, type ChalkLeePageDecoration } from "@chalklee/format";
import { chalkLeeDecorationPresetChanged } from "./decorationPresets";

/**
 * 装饰: pictures a teacher puts on the page, such as a pattern in a corner or a band along the top. Each is a drawing of
 * its own over the whole sheet, under the text, header and footer, and is drawn as it is, not faded. They are part of
 * the look: a template keeps them, and taking another template takes its own.
 */
export interface ChalkLeePagePicture {
  /** A data URL, small enough to be kept with the drawing. */
  image: string;
  /** Height over width. */
  ratio: number;
  /** Its centre, in shares of the page's width and height, so it keeps its place on the sheet whatever the margins. */
  x: number;
  y: number;
  /** Its width, a share of the page's width. */
  size: number;
  opacity: number;
  pages: "all" | "first";
}

const PICTURE = "chalklee-picture";
/** A picture's data URL leaves room in its drawing for the rest, within what a page drawing may hold. */
export const CHALKLEE_PAGE_PICTURE_MAX_LENGTH = 56_000;
const PICTURE_URL = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
const PICTURE_NEW = { x: .82, y: .1, size: .25, opacity: 1, pages: "all" as const };
const round = (value: number) => Math.round(value * 10) / 10;
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const clamp = (value: number | undefined, min: number, max: number, fallback: number) => value === undefined || !Number.isFinite(value) ? fallback : Math.min(max, Math.max(min, value));

export const isChalkLeePagePicture = (decoration: ChalkLeePageDecoration) => new RegExp(`^\\s*<svg\\b[^>]*\\sid="${PICTURE}"`).test(decoration.svg);

/** A decoration's picture and its settings; none for anything else drawn on the page. */
export function chalkLeePagePictureOf(decoration: ChalkLeePageDecoration | undefined): ChalkLeePagePicture | null {
  if (!decoration || !isChalkLeePagePicture(decoration)) return null;
  const tag = /^\s*<svg\b[^>]*>/.exec(decoration.svg)?.[0] ?? "";
  const number = (name: string) => { const value = new RegExp(`\\sdata-${name}="([^"]*)"`).exec(tag)?.[1]; return value === undefined ? undefined : Number(value); };
  return chalkLeePagePictureSettled({
    image: /<image\b[^>]*\shref="(data:image\/[^"]+)"/.exec(decoration.svg)?.[1], ratio: number("ratio"), x: number("x"), y: number("y"),
    size: number("size"), opacity: number("opacity"), pages: decoration.pages as ChalkLeePagePicture["pages"] | undefined
  });
}

/** Settings as given, made whole and kept on the paper; none without a picture that can be kept. */
export function chalkLeePagePictureSettled(change: Partial<ChalkLeePagePicture>, base?: ChalkLeePagePicture | null): ChalkLeePagePicture | null {
  const image = change.image ?? base?.image;
  if (!image || image.length > CHALKLEE_PAGE_PICTURE_MAX_LENGTH || !PICTURE_URL.test(image)) return null;
  const from = base ?? PICTURE_NEW;
  return {
    image, ratio: clamp(change.ratio ?? base?.ratio, .02, 50, 1),
    x: clamp(change.x ?? from.x, 0, 1, PICTURE_NEW.x), y: clamp(change.y ?? from.y, 0, 1, PICTURE_NEW.y),
    size: clamp(change.size ?? from.size, .03, 1, PICTURE_NEW.size),
    opacity: clamp(change.opacity ?? from.opacity, .1, 1, PICTURE_NEW.opacity),
    pages: change.pages === "all" || change.pages === "first" ? change.pages : from.pages
  };
}

/** Where the picture is on the sheet, in points: its centre and size. */
export function chalkLeePagePictureBox(page: ChalkLeePageAppearance, picture: ChalkLeePagePicture) {
  const { width, height } = chalkLeePageDecorationArea(page, "page");
  const w = picture.size * width;
  return { x: picture.x * width, y: picture.y * height, width: w, height: w * picture.ratio };
}

/** The drawing of a picture over the whole sheet. */
export function chalkLeePagePictureDrawn(page: ChalkLeePageAppearance, picture: ChalkLeePagePicture): ChalkLeePageDecoration {
  const { width, height } = chalkLeePageDecorationArea(page, "page");
  const box = chalkLeePagePictureBox(page, picture);
  const settings = [["x", round3(picture.x)], ["y", round3(picture.y)], ["size", round3(picture.size)], ["ratio", round3(picture.ratio)], ["opacity", round3(picture.opacity)]]
    .map(([name, value]) => ` data-${name}="${value}"`).join("");
  return {
    place: "page", ...(picture.pages === "first" ? { pages: "first" as const } : {}),
    svg: `<svg id="${PICTURE}"${settings} viewBox="0 0 ${round(width)} ${round(height)}"><image href="${picture.image}" x="${round(box.x - box.width / 2)}" y="${round(box.y - box.height / 2)}" `
      + `width="${round(box.width)}" height="${round(box.height)}" preserveAspectRatio="none"${picture.opacity < 1 ? ` opacity="${round3(picture.opacity)}"` : ""}/></svg>`
  };
}

/** No more can be drawn on the page. */
export const chalkLeePageDecorationsFull = (decorations: readonly ChalkLeePageDecoration[] | undefined) => (decorations?.length ?? 0) >= CHALKLEE_PAGE_DECORATION_LIMIT;

/**
 * The decorations with one changed: a new picture added at the end (no index), the picture at the index set as asked,
 * or, with nothing asked, whatever is drawn at the index taken off.
 */
export function chalkLeeWithPageDecoration(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance, index: number | null, change: Partial<ChalkLeePagePicture> | null): ChalkLeePageDecoration[] {
  const next = [...decorations ?? []];
  if (index === null) {
    const picture = change && !chalkLeePageDecorationsFull(next) ? chalkLeePagePictureSettled(change) : null;
    return picture ? [...next, chalkLeePagePictureDrawn(page, picture)] : next;
  }
  if (!next[index]) return next;
  if (!change) return next.filter((_, at) => at !== index);
  const preset = chalkLeeDecorationPresetChanged(page, next[index], { opacity: change.opacity, pages: change.pages });
  if (preset) {
    next[index] = preset;
    return next;
  }
  const picture = chalkLeePagePictureSettled(change, chalkLeePagePictureOf(next[index]));
  if (picture) next[index] = chalkLeePagePictureDrawn(page, picture);
  return next;
}

/** The pictures drawn again for the page as it is now: its size changes where a picture's place falls in points. */
export const chalkLeePagePicturesRedrawn = (decorations: readonly ChalkLeePageDecoration[], page: ChalkLeePageAppearance) =>
  decorations.map(decoration => { const picture = chalkLeePagePictureOf(decoration); return picture ? chalkLeePagePictureDrawn(page, picture) : decoration; });
