import type { ChalkLeeGraphicNode, ChalkLeeImageRedraw } from "./types";

/** Characters of SVG a graphic may hold, its print version included. */
export const CHALKLEE_GRAPHIC_MAX_LENGTH = 200_000;

/**
 * Problems with an SVG that is only ever shown as a picture: it must be one complete drawing that runs no script
 * and loads nothing from elsewhere. Pictures written into it as `data:image/…` and references to its own parts
 * (`#id`) are allowed, and so are its own animations (SMIL and CSS inside the SVG).
 */
export function chalkLeeSvgIssues(svg: string): string[] {
  const issues: string[] = [];
  if (!/^\s*<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) issues.push("需要是完整的 <svg>…</svg>。");
  if (/<\s*(script|foreignObject|iframe|object|embed)\b|\son[a-z]+\s*=/i.test(svg)) issues.push("不能包含脚本、事件或嵌入的网页内容。");
  if (/(href|src)\s*=\s*["']\s*(?!#|data:image\/)/i.test(svg) || /url\(\s*["']?\s*(?!#|data:image\/)/i.test(svg) || /@import\b/i.test(svg)) {
    issues.push("只能引用自身的图形或写在其中的图片，不能引用网址或文件。");
  }
  return issues;
}

/** Problems with a graphic block, each naming what to fix. */
export function chalkLeeGraphicIssues(attrs: ChalkLeeGraphicNode["attrs"]): string[] {
  const issues: string[] = [];
  for (const [name, svg] of [["图形", attrs.svg], ["图形的打印版本", attrs.printSvg]] as const) {
    if (svg === undefined) continue;
    issues.push(...chalkLeeSvgIssues(svg).map(issue => `${name}${issue}`));
    if (!/^\s*<svg\b[^>]*\sviewBox\s*=/i.test(svg)) issues.push(`${name}的根元素需要 viewBox，才能按宽度缩放。`);
  }
  if (attrs.svg.length + (attrs.printSvg?.length ?? 0) > CHALKLEE_GRAPHIC_MAX_LENGTH) issues.push(`图形连同打印版本最多 ${CHALKLEE_GRAPHIC_MAX_LENGTH / 1000}K 字符。`);
  if (attrs.widthPercent !== undefined && !(attrs.widthPercent >= 10 && attrs.widthPercent <= 100)) issues.push("图形宽度为正文宽度的 10% 至 100%。");
  return issues;
}

/** The smallest and largest `lineScale` and `spacingScale` of a redrawing. */
export const CHALKLEE_REDRAW_SCALES = [0.05, 50] as const;

/** A redrawing's own fields, without anything else that came with them. */
export function chalkLeeRedrawFields({ tikz, svg, fontSizePt, lineScale, spacingScale }: ChalkLeeImageRedraw): ChalkLeeImageRedraw {
  return {
    tikz, svg, ...(fontSizePt === undefined ? {} : { fontSizePt }),
    ...(lineScale === undefined ? {} : { lineScale }), ...(spacingScale === undefined ? {} : { spacingScale })
  };
}

/** Problems with a picture's redrawing, each naming what to fix. */
export function chalkLeeRedrawIssues(redraw: ChalkLeeImageRedraw): string[] {
  if (typeof redraw?.tikz !== "string" || !redraw.tikz.trim() || typeof redraw.svg !== "string") return ["重画的图需要 TikZ 代码和 SVG。"];
  const issues = chalkLeeSvgIssues(redraw.svg).map(issue => `重画的图${issue}`);
  if (!svgSize(redraw.svg)) issues.push("重画的图的根元素需要 viewBox、宽度和高度。");
  const within = (value: unknown, least: number, most: number) => value === undefined || typeof value === "number" && value >= least && value <= most;
  const [least, most] = CHALKLEE_REDRAW_SCALES;
  if (!within(redraw.fontSizePt, 5, 30)) issues.push("重画的图的字号为 5 至 30 磅。");
  if (!within(redraw.lineScale, least, most)) issues.push(`重画的图的线宽倍数为 ${least} 至 ${most}。`);
  if (!within(redraw.spacingScale, least, most)) issues.push(`重画的图的虚线和花纹倍数为 ${least} 至 ${most}。`);
  if (redraw.svg.length + redraw.tikz.length > CHALKLEE_GRAPHIC_MAX_LENGTH) issues.push(`重画的图连同代码最多 ${CHALKLEE_GRAPHIC_MAX_LENGTH / 1000}K 字符。`);
  return issues;
}

const ROOT = /^(\s*<svg)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)(\s*>)/i;
const rootAttribute = (svg: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(ROOT.exec(svg)?.[2] ?? "")?.slice(1).find(value => value !== undefined);
const withRootAttributes = (svg: string, values: Record<string, string>) => svg.replace(ROOT, (_, open: string, attributes: string, close: string) =>
  `${open}${Object.keys(values).reduce((rest, name) => rest.replace(new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`, "gi"), ""), attributes)}${Object.entries(values).map(([name, value]) => ` ${name}="${value}"`).join("")}${close}`);

function viewBox(svg: string): [x: number, y: number, width: number, height: number] | null {
  const box = rootAttribute(svg, "viewBox")?.trim().split(/[\s,]+/).map(Number);
  return box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box as [number, number, number, number] : null;
}

/** The size in px a redrawing's root gives, which is that of the original picture. */
function svgSize(svg: string): { width: number; height: number } | null {
  const [width, height] = ["width", "height"].map(name => Number(rootAttribute(svg, name)));
  return viewBox(svg) && width > 0 && height > 0 && Number.isFinite(width * height) ? { width, height } : null;
}

/**
 * A drawing centered on a page the size of the original picture, in px. It then takes exactly the original's place
 * wherever the picture is shown, with or without a width of its own.
 */
export function chalkLeeRedrawSvg(svg: string, original: { width: number; height: number }): string {
  const box = viewBox(svg);
  if (!box || !(original.width > 0 && original.height > 0)) throw new Error("重画的图缺少尺寸。");
  const [x, y, width, height] = box, ratio = original.width / original.height;
  const wide = Math.max(width, height * ratio), tall = Math.max(height, width / ratio);
  const round = (value: number) => String(Math.round(value * 1000) / 1000);
  return withRootAttributes(svg, {
    width: String(Math.round(original.width)), height: String(Math.round(original.height)),
    viewBox: [x - (wide - width) / 2, y - (tall - height) / 2, wide, tall].map(round).join(" ")
  });
}

/** The drawing at print resolution. For a scalable drawing with no pixel size use its viewBox proportions. */
export function chalkLeeRedrawAtWidth(svg: string, width?: number): { svg: string; width: number; height: number } {
  const box = viewBox(svg);
  if (!box) throw new Error("图形缺少尺寸。");
  const size = svgSize(svg) ?? { width: box[2], height: box[3] };
  const wanted = Math.max(1, Math.round(width ?? size.width)), height = Math.max(1, Math.round(wanted * size.height / size.width));
  return { ...size, svg: withRootAttributes(svg, { width: String(wanted), height: String(height) }) };
}

const ANIMATION_ELEMENTS = "animate|animateTransform|animateMotion|animateColor|set";

/**
 * What a graphic looks like on paper: its print version, otherwise the drawing as it starts, with its SMIL
 * animations removed and CSS animations stopped.
 */
export function chalkLeeStaticGraphicSvg(attrs: Pick<ChalkLeeGraphicNode["attrs"], "svg" | "printSvg">): string {
  if (attrs.printSvg?.trim()) return attrs.printSvg;
  const stripped = attrs.svg
    .replace(new RegExp(`<(${ANIMATION_ELEMENTS})\\b[^>]*\\/>`, "g"), "")
    .replace(new RegExp(`<(${ANIMATION_ELEMENTS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, "g"), "");
  return /animation|transition/i.test(stripped)
    ? stripped.replace(/^(\s*<svg\b[^>]*>)/i, "$1<style>*{animation:none!important;transition:none!important}</style>")
    : stripped;
}

/** The SVG as a file of its own: with its namespace, which a picture needs. */
export function chalkLeeGraphicSvgFile(svg: string): string {
  return (/^\s*<svg\b[^>]*\sxmlns\s*=/i.test(svg) ? svg : svg.replace(/^\s*<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')).trim();
}

/** The SVG as a picture URL, for `<img>`, where it can animate but never run anything. */
export function chalkLeeGraphicPicture(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(chalkLeeGraphicSvgFile(svg))}`;
}
