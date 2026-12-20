import { CHALKLEE_INDENTS, type ChalkLeeBoxText, type ChalkLeeParagraphLook } from "@chalklee/format";
import { useLayoutEffect, useRef, useState } from "react";
import { chalkLeeWithIndentPoints, type ChalkLeeStylePatch } from "../../../shared/document/styleEdits";
import { AppSelect } from "../ui/AppSelect";

const ALIGNMENTS: ReadonlyArray<{ value: NonNullable<ChalkLeeParagraphLook["textAlign"]>; label: string }> = [
  { value: "left", label: "左对齐" }, { value: "center", label: "居中" }, { value: "right", label: "右对齐" }, { value: "justify", label: "两端对齐" }
];

export function ChalkLeeAlignRow({ name, look, shown = null, onPatch }: { name: string; look: Pick<ChalkLeeParagraphLook, "textAlign">; shown?: string | null; onPatch(patch: ChalkLeeStylePatch): void }) {
  return <div className="chalklee-property-row">
    <span>对齐</span>
    <AppSelect className="chalklee-property-select" label={`${name}对齐`} menuWidth="fit" menuAlign="end" value={look.textAlign ?? "default"}
      valueLabel={look.textAlign ? undefined : ALIGNMENTS.find(item => item.value === shown)?.label}
      options={[{ value: "default", label: "默认" }, ...ALIGNMENTS]}
      onChange={value => onPatch({ textAlign: value === "default" ? null : value as NonNullable<ChalkLeeParagraphLook["textAlign"]> })} />
  </div>;
}

/**
 * A number in points, written by hand. What is typed is kept until it is a number the style sheet allows, so a value
 * half typed (“1” of “12”) never reaches the file; an empty field takes the setting off.
 */
export function NumberRow({ label, name, field, value, onPatch, onChange, onValue, placeholder = "默认", allowNegative = false, unit = "磅", limit = 144 }: {
  label: string;
  /** What it is set for, said before the label to a screen reader. */
  name: string;
  field: string;
  /** The value shown; `null` for a setting written some way the one field cannot show, as four paddings that differ. */
  value: number | null | undefined;
  onPatch(patch: ChalkLeeStylePatch): void;
  onChange?(value: number): void;
  /** A setting kept outside the style: a number, or null when the field is emptied. */
  onValue?(value: number | null): void;
  /** What an empty field stands for: the value followed. */
  placeholder?: string;
  allowNegative?: boolean;
  unit?: string;
  limit?: number;
}) {
  const shown = value == null ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (document.activeElement !== input.current) setDraft(shown); }, [shown]);
  const commit = (text: string) => {
    setDraft(text);
    const trimmed = text.trim();
    if (onValue) {
      const number = Number(trimmed);
      if (!trimmed) onValue(null);
      else if (Number.isFinite(number) && (allowNegative || number >= 0)) onValue(number);
      return;
    }
    // A field written through `onChange` sets more than one setting (a frame's width, a padding all round), and an
    // empty one has nothing to say.
    if (onChange) {
      const number = Number(trimmed);
      if (trimmed && Number.isFinite(number) && (allowNegative || number >= 0)) onChange(number);
      return;
    }
    if (!trimmed) { onPatch({ [field]: null } as ChalkLeeStylePatch); return; }
    const number = Number(trimmed);
    if (Number.isFinite(number)) onPatch({ [field]: number } as ChalkLeeStylePatch);
  };
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <span className="chalklee-paper-number-input chalklee-property-input chalklee-style-number" data-unit="pt">
      <input ref={input} type="number" inputMode="decimal" aria-label={`${name}${label}`}
        min={allowNegative ? -limit : 0} max={limit} step="0.5" value={draft} placeholder={placeholder}
        onChange={event => commit(event.currentTarget.value)} />
      <small>{unit}</small>
    </span>
  </div>;
}

const INDENT_LABELS = { firstLineIndentPt: "首行缩进", indentLeftPt: "左缩进", indentRightPt: "右缩进" } as const;

/**
 * The three indents in characters, as teachers say them (首行缩进 2 字符): they follow the size of the words. One set in
 * points shows as the characters it comes to at that size, and stays in points until it is changed.
 */
export function ChalkLeeIndentRows({ name, look, sizePt, onPatch }: { name: string; look: ChalkLeeBoxText; sizePt: number; onPatch(patch: ChalkLeeStylePatch): void }) {
  return <>{CHALKLEE_INDENTS.map(({ points, characters }) => {
    const set = look[points];
    return <NumberRow key={points} label={INDENT_LABELS[points]} name={name} field={characters} unit="字符" limit={20} allowNegative={points === "firstLineIndentPt"}
      value={look[characters] ?? (set == null ? undefined : Math.round(set / sizePt * 10) / 10)} onPatch={onPatch}
      onValue={value => onPatch(chalkLeeWithIndentPoints({ [characters]: value } as ChalkLeeStylePatch, sizePt))} />;
  })}</>;
}

/** 段前、段后 and the indents; `sizePt` is the size of the words, whose characters the indents are counted in. */
export function ChalkLeeParagraphRoomRows({ name, look, sizePt, onPatch }: { name: string; look: ChalkLeeBoxText; sizePt: number; onPatch(patch: ChalkLeeStylePatch): void }) {
  return <>
    <NumberRow label="段前" name={name} field="spaceBeforePt" value={look.spaceBeforePt} onPatch={onPatch} />
    <NumberRow label="段后" name={name} field="spaceAfterPt" value={look.spaceAfterPt} onPatch={onPatch} />
    <ChalkLeeIndentRows name={name} look={look} sizePt={sizePt} onPatch={onPatch} />
  </>;
}
