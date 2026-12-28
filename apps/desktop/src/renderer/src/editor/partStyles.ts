import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
  chalkLeeCategoryNumberingWith, chalkLeeDesignHeadingLevelRules, type ChalkLeeDesign, type ChalkLeeQuestionCategory
} from "@chalklee/format";
import { chalkLeeDesignedNow } from "../../../shared/document/designedLooks";
import { chalkLeeDesignWithHeadingLevelColour, chalkLeeHeadingLevelVariables, chalkLeeWithoutHeadingColours, type ChalkLeeHeadingLevelPreset } from "../../../shared/document/headingPresets";
import type { PartStyle } from "../../../shared/document/savedPartStyle";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeClassSolutionPreset, chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeDesignedSolutionTransaction, chalkLeeDesignedSourceOf, chalkLeeHeadingLevelPresetTransaction, chalkLeeNumberLookTransaction, chalkLeeSolutionPresetTransaction } from "./documentLooks";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

/** Do not carry the class name, prefix, frame or spacing to another paper with its number. */
export function numberPart(state: EditorState, category: ChalkLeeQuestionCategory): PartStyle {
  const source = chalkLeeDesignedSourceOf(state);
  const css = chalkLeeDesignedNow(source, `number.${category}`)?.css ?? "";
  const { numberLook, color, labelColor, words, brackets, numberStyle } = source.styles?.categories?.[category] ?? {};
  const ordinary = category === 1;
  const { style, color: ink, fontWeight, frame } = source.questionNumbering ?? {};
  return {
    for: `number.${category}`, css,
    numbering: { numberLook, color, labelColor }, category: { words, brackets, numberStyle },
    ...(ordinary ? { questionNumbering: { style, color: ink, fontWeight, frame } } : {})
  };
}

export function subNumberPart(state: EditorState): PartStyle {
  const source = chalkLeeDesignedSourceOf(state);
  const { subLook, subStyle, subColor, subFontWeight } = source.questionNumbering ?? {};
  return { for: "subNumbers", css: chalkLeeDesignedNow(source, "subNumbers")?.css ?? "", questionNumbering: { subLook, subStyle, subColor, subFontWeight } };
}

export function solutionPart(state: EditorState, category?: number): PartStyle | undefined {
  const source = chalkLeeDesignedSourceOf(state);
  const { solutionFill, solutionSpacePt } = source.styles?.categories?.[category ?? 1] ?? {};
  const own = category === undefined ? "document" : chalkLeeClassSolutionPreset(source.css, category);
  const preset = own === "document" ? chalkLeeCurrentSolutionPreset(source.css) : own;
  const css = preset ? "" : chalkLeeDesignedNow(source, "solutions")?.css;
  if (css === undefined) return;
  return { for: "solutions", css, preset: preset?.id, category: { solutionFill, solutionSpacePt } };
}

/** Merge the class-specific controls into the same undo step as the drawing. */
export function classPartTransaction(state: EditorState, style: PartStyle, category?: ChalkLeeQuestionCategory) {
  const key = category ?? 1;
  let transaction: Transaction;
  const solution = style.for === "solutions";
  if (solution) {
    if (style.css && category !== undefined) return null;
    const preset = CHALKLEE_SOLUTION_PRESETS.find(item => item.id === style.preset);
    transaction = (preset ? chalkLeeSolutionPresetTransaction(state, preset, category) : chalkLeeDesignedSolutionTransaction(state, style)) ?? state.tr;
  } else {
    // The number column belongs to the destination paper, independently of the number's appearance.
    const width = chalkLeeDesignedSourceOf(state).questionNumbering?.slotPt;
    const drawing = key === 1 && width != null ? { ...style, questionNumbering: { ...style.questionNumbering, slotPt: width } } : style;
    transaction = chalkLeeNumberLookTransaction(state, key, drawing) ?? state.tr;
  }
  const layout = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
  const { solutionFill = null, solutionSpacePt = null, words = null, brackets = null, numberStyle = null } = style.category ?? {};
  const styles = chalkLeeCategoryNumberingWith(layout.styles, key, solution ? { solutionFill, solutionSpacePt } : { words, brackets, numberStyle });
  if (styles !== layout.styles) transaction.setDocAttribute("runtimeLayout", { ...layout, styles });
  return transaction.docChanged ? transaction : null;
}

export function headingPart(state: EditorState, level: number): PartStyle {
  const { css, styles } = chalkLeeDesignedSourceOf(state), key = `h${level}`;
  const drawing = chalkLeeDesignHeadingLevelRules(chalkLeeWithoutHeadingColours(css ?? ""), level).replace(/^(@\w+ \w+) (.*)$/gm, "$1 { $2 }");
  return { for: key, css: drawing, colours: chalkLeeHeadingLevelVariables(css, level), look: styles?.paragraphs[key]?.look };
}

export function headingPartCss(css: string | undefined, style: PartStyle) {
  return chalkLeeDesignWithHeadingLevelColour(css, Number(style.for[1]), style.colours ?? null);
}

export function headingPartTransaction(state: EditorState, style: PartStyle): Transaction | null {
  if (style.levels) {
    const all = state.tr;
    for (const level of style.levels) {
      const next = headingPartTransaction(state, level);
      if (!next) continue;
      for (const step of next.steps) all.step(step);
      state = state.apply(next);
    }
    return all.docChanged ? all : null;
  }
  const preset: ChalkLeeHeadingLevelPreset = {
    id: "saved", name: "我的样式", level: Number(style.for[1]), css: style.css, designed: style,
    alike: [], needsBackground: /\bbackground(?:-color)?\s*:/.test(style.css), numbered: false
  };
  const transaction = chalkLeeHeadingLevelPresetTransaction(state, preset) ?? state.tr;
  const design = transaction.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = headingPartCss(design?.css, style);
  if (css !== (design?.css ?? "")) transaction.setDocAttribute("runtimeDesign", css || design?.name ? { ...design, css } : null);
  return transaction.docChanged ? transaction : null;
}
