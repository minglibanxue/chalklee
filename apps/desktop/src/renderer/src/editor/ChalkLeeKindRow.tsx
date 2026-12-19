import { CHALKLEE_ORDINARY_CATEGORY, type ChalkLeeQuestionCategory } from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { chalkLeeBoxStyleWords, type ChalkLeeBoxGroup } from "../../../shared/document/blockKinds";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import { AppSelect } from "../ui/AppSelect";
import { BoxStylePaper } from "./ChalkLeeBoxProperties";
import { useChalkLeeQuestionKindLooks } from "./ChalkLeeQuestionKindStyles";
import { chalkLeeTemplateBoxStyles } from "./boxKinds";
import { chalkLeeApplyBoxStyleToKindTransaction, chalkLeeBoxStylesCss } from "./boxStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeQuestionKindLookTransaction, chalkLeeQuestionKindStyleOf } from "./questionCategories";
import { chalkLeeApplyStyle } from "./styleSteps";

/** A style of the template a kind may be in: its name, the names it is for, and how it looks, drawn small. */
type KindStyle = { value: string; name: string; fits: string; paper: ReactNode };

/** Names enough to tell a style by: 练、变、巩等. */
const shortly = (fits: string) => { const words = fits.split("、"); return words.length > 3 ? `${words.slice(0, 3).join("、")}等` : fits; };

/**
 * A kind of the document in 排版's list, and at the row's end the style of the template it is in, drawn as the paper has
 * it and named (例题 … 二类), so what a template did to each kind is read down the list. The name opens the kind's page;
 * the style is a menu of the template's others, each with the names it is for.
 */
function KindRow({ name, styles, current, changed = false, own, scope, css, onOpen, onStyle }: {
  name: string;
  styles: readonly KindStyle[];
  /** The style the kind is in or was changed from; null for a look from none of the template's. */
  current: string | null;
  changed?: boolean;
  /** The kind as the paper draws it now. */
  own: ReactNode;
  scope: string;
  css: string;
  onOpen(): void;
  /** None where the kind has no other style to take: 普通题's is the paper's own. */
  onStyle?(value: string): void;
}) {
  const thumb = (paper: ReactNode) => <span className={`chalklee-kind-style-thumb ${scope}`} aria-hidden="true">{paper}</span>;
  const shown = styles.find(style => style.value === current);
  const said = shown ? changed ? `${shown.name}，已改` : shown.name : "自定义";
  return <div className="chalklee-kind-row">
    {css ? <style>{css}</style> : null}
    <button type="button" className="chalklee-property-row chalklee-property-link" onClick={onOpen}>
      <span>{name}</span>
      <ChevronRight size={14} aria-hidden="true" />
    </button>
    {onStyle ? <AppSelect className="chalklee-property-select chalklee-kind-style" label={`${name}的样式`} title={`${name}的样式：${said}`}
      menuWidth="fit" menuAlign="end" value={shown?.value ?? ""}
      triggerIcon={<>{thumb(own)}<span>{said}</span><ChevronDown size={12} aria-hidden="true" /></>}
      options={styles.map(style => changed && style === shown ? { value: style.value, label: style.name, meta: "恢复原样", again: true }
        : { value: style.value, label: style.name, ...style.fits ? { meta: `适用于${shortly(style.fits)}`, title: `适用于${style.fits}` } : {} })}
      renderOptionIcon={option => thumb(styles.find(style => style.value === option.value)?.paper)} onChange={onStyle} />
      : <span className="chalklee-kind-style is-fixed">{thumb(own)}<span>{said}</span></span>}
  </div>;
}

/** A kind of question, with the template's 一类, 二类, 三类 to be in. */
export function ChalkLeeQuestionKindRow({ editor, category, name, template, onOpen }: {
  editor: Editor;
  category: ChalkLeeQuestionCategory;
  name: string;
  /** The template the document is in, in the document's colours. */
  template: ChalkLeeLayout;
  onOpen(): void;
}) {
  const { doc } = editor.state;
  const { looks, own, css, scope, draw } = useChalkLeeQuestionKindLooks(editor, category, template);
  // Read again only when a look or a name changed, not at every word typed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { from, changed } = useMemo(() => chalkLeeQuestionKindStyleOf(doc, category, template), [doc.attrs.runtimeLayout, doc.attrs.runtimeDesign, category, template]);
  return <KindRow name={name} scope={scope} css={css} own={draw(own)} onOpen={onOpen} current={String(from)} changed={changed}
    styles={looks.map(look => ({ value: String(look.from), name: look.name, fits: look.fits, paper: draw(look) }))}
    onStyle={category === CHALKLEE_ORDINARY_CATEGORY ? undefined
      : value => chalkLeeApplyStyle(editor, chalkLeeQuestionKindLookTransaction(editor.state, category, template, Number(value)))} />;
}

const FRAMES = "chalklee-framed-kind-styles";

/** A framed kind, 正文's or 知识's, with the template's styles for such blocks to be in. */
export function ChalkLeeFramedKindRow({ editor, name, group, styleRef, position, onOpen }: {
  editor: Editor;
  name: string;
  group: ChalkLeeBoxGroup;
  /** The style the kind's blocks are drawn in. */
  styleRef: string | null;
  /** Where the kind's first block is. */
  position: number;
  onOpen(): void;
}) {
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const listed = useMemo(() => chalkLeeTemplateBoxStyles(layout, group).map(({ ref, name: title, isDefault }, index) => ({
    ref, title, key: `framed-${group}-${index}`, style: layout!.boxStyles![ref],
    fits: isDefault ? group === "knowledge" ? "其他知识" : "其他" : chalkLeeBoxStyleWords(layout!.boxStyles!, ref, layout!.boxStyleRef ?? undefined).words.join("、")
  })), [layout, group]);
  const own = styleRef ? layout?.boxStyles?.[styleRef] : undefined, ownKey = `framed-own-${position}`;
  const css = useMemo(() => chalkLeeBoxStylesCss({ ...Object.fromEntries(listed.map(item => [item.key, item.style])), ...own ? { [ownKey]: own } : {} },
    `.${FRAMES}`, { keepControls: false }), [listed, own, ownKey]);
  const current = listed.find(item => item.ref === styleRef) ?? listed.find(item => item.ref === own?.basedOn);
  return <KindRow name={name} scope={FRAMES} css={css} own={own ? <BoxStylePaper styleKey={ownKey} title={name} style={own} /> : null} onOpen={onOpen}
    current={current?.ref ?? null} changed={current?.ref !== styleRef}
    styles={listed.map(item => ({ value: item.ref, name: item.title, fits: item.fits, paper: <BoxStylePaper styleKey={item.key} title={item.title} style={item.style} /> }))}
    onStyle={value => {
      const id = editor.state.doc.nodeAt(position)?.attrs.id, item = listed.find(style => style.ref === value);
      if (typeof id === "string" && item) chalkLeeApplyStyle(editor, chalkLeeApplyBoxStyleToKindTransaction(editor.state, id, { name: item.ref, style: item.style }));
    }} />;
}
