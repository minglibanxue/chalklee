import type { CSSProperties } from "react";
import type { ChalkLeeBoxFrame, ChalkLeeBoxStyle, ChalkLeeQuestionStyle } from "@chalklee/format";
import { CHALKLEE_BOX_SIDE_ROOM_PT, chalkLeeFrameLabelText, chalkLeeFrameTint } from "./frameCustomization";

type Css = CSSProperties & Record<string, string | number>;

function spacing(style: ChalkLeeQuestionStyle, css: Css) {
  if (style.gapPt != null) css["--chalklee-question-gap"] = `${style.gapPt}pt`;
  if (style.spaceBeforePt != null) css.marginTop = `${style.spaceBeforePt}pt`;
  if (style.spaceAfterPt != null) css.marginBottom = `${style.spaceAfterPt}pt`;
  if (style.breakInside) css.breakInside = style.breakInside;
  // Read by pagination and print; subquestions inherit it but never break for it.
  if (style.breakBefore === "page") css["--chalklee-break-before"] = "page";
  return css;
}

/** A question's spacing and page breaks for its node view; derived only, the file keeps the style and its styleRef. */
export function chalkLeeQuestionAppearance(style: ChalkLeeQuestionStyle | undefined) {
  return { runtimeStyle: style ? spacing(style, {}) : null };
}

/** A box's frame, surface and spacing for its node view; derived only, the file keeps the style and its styleRef. */
export function chalkLeeFrameAppearance(style: ChalkLeeBoxStyle) {
  const css: Css = {};
  if (style.backgroundColor) css.backgroundColor = style.backgroundColor;
  if (style.border) css.border = `${style.border.widthPt}pt ${style.border.style} ${style.border.color}`;
  if (style.borderRadiusPt != null) css.borderRadius = `${style.borderRadiusPt}pt`;
  if (style.paddingPt) {
    const { top, right, bottom, left } = style.paddingPt;
    css.padding = `${top}pt ${right}pt ${bottom}pt ${left}pt`;
    css["--chalklee-question-padding-top"] = `${top}pt`;
    css["--chalklee-question-padding-left"] = `${left}pt`;
    css["--chalklee-question-padding-right"] = `${right}pt`;
    css["--chalklee-question-padding-bottom"] = `${bottom}pt`;
  }
  if (style.textFlush) {
    const line = style.border && style.border.style !== "none" ? style.border.widthPt : 0;
    css["--chalklee-box-out-left"] = `${(style.paddingPt?.left ?? CHALKLEE_BOX_SIDE_ROOM_PT) + line}pt`;
    css["--chalklee-box-out-right"] = `${(style.paddingPt?.right ?? CHALKLEE_BOX_SIDE_ROOM_PT) + line}pt`;
  }
  spacing(style, css);
  // Keep an empty style label available for the inline "添加标题" affordance.
  const frame = style.frame ?? null;
  if (frame) {
    const accent = frame.accentColor ?? style.border?.color ?? "#486879";
    css["--chalklee-frame-accent"] = accent;
    css["--chalklee-frame-label-text"] = chalkLeeFrameLabelText(accent, style.backgroundColor);
    css["--chalklee-frame-tint"] = chalkLeeFrameTint(accent, .6);
    css["--chalklee-frame-border"] = style.border?.color ?? accent;
    css["--chalklee-frame-width"] = `${style.border?.widthPt ?? .75}pt`;
    css["--chalklee-frame-line"] = style.border?.style ?? "solid";
    css["--chalklee-frame-radius"] = `${style.borderRadiusPt ?? 0}pt`;
    css["--chalklee-frame-surface"] = style.backgroundColor ?? "var(--chalklee-page-background, #fff)";
  }
  return { runtimeStyle: css, runtimeFrame: frame ? { ...frame } : null };
}

/**
 * The style of a frame that prints no title, whose room above the words is for one: the words start a little lower
 * than they end, whatever the style keeps for a title inside it.
 */
export function chalkLeeUntitledFrameStyle<T extends object | null | undefined>(style: T): T {
  const value = style as Record<string, string | number> | null | undefined;
  const at = (side: string) => Number.parseFloat(String(value?.[`--chalklee-question-padding-${side}`]));
  const top = Math.min(at("top"), at("bottom") + 2);
  if (!value || !(top < at("top"))) return style;
  return { ...value, padding: `${top}pt ${at("right")}pt ${at("bottom")}pt ${at("left")}pt`, "--chalklee-question-padding-top": `${top}pt` } as T;
}

/**
 * A title straddling a box's top edge needs room above the box that a page break cannot take away:
 * the node view's wrapper keeps it as padding, and the frame's own space above shrinks by the same amount.
 * Every key is always written, as the wrapper only ever sets attributes.
 */
export function chalkLeeFrameWrapperAttrs(attrs: { runtimeFrame?: unknown; runtimeStyle?: unknown }, defaultSpaceBefore = "0pt"): Record<string, string> {
  const frame = attrs.runtimeFrame as ChalkLeeBoxFrame | null | undefined;
  const style = attrs.runtimeStyle as Record<string, unknown> | null | undefined;
  // A frame drawn with no line and no fill (不加框) has no edge for a title to sit on, and keeps no room for one.
  const edgeless = style?.["--chalklee-frame-line"] === "none" && String(style?.["--chalklee-frame-surface"] ?? "").startsWith("var(");
  const room = Boolean(frame) && !edgeless && frame!.labelPosition !== "left" && !["fold", "band", "rail"].includes(frame!.design ?? "");
  const spaceBefore = style?.marginTop;
  return {
    "data-frame-room": room ? "true" : "false",
    style: room ? `--chalklee-frame-space-before: ${typeof spaceBefore === "string" ? spaceBefore : defaultSpaceBefore}` : ""
  };
}
