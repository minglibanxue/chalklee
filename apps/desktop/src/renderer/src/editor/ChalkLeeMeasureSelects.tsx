import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import {
  CHALKLEE_BODY_FONT_SIZES, CHALKLEE_BODY_LINE_HEIGHTS, chalkLeeBodyFontSizeLabel, chalkLeeBodyLineHeightLabel, chalkLeeTypedFontSize, chalkLeeTypedLineHeight
} from "./bodySettings";

/** Chosen, the last row is written in: a value none of the rows has. */
const TYPED = "typed:", CUSTOM = "custom";
const typedRow = (placeholder: string): AppSelectOption => ({ value: TYPED, label: "其他", action: true, group: " ", input: { placeholder, maxLength: 12 } });

/** Room for the row written in, its example in full. */
const MENU_WIDTH = 164;

/** The value shown among the rows, by its size, where it is none of them; last where it is no number. */
const withCurrent = (options: AppSelectOption[], current: string, label: string): AppSelectOption[] => {
  if (options.some(option => option.value === current)) return options;
  const after = options.findIndex(option => Number(option.value) > Number(current)), at = after < 0 ? options.length : after;
  return [...options.slice(0, at), { value: current, label }, ...options.slice(at)];
};

type Measure = {
  label: string;
  /** Null where nothing sets it, or the CSS says it some way these cannot; `unset` is then what shows. */
  value: number | null;
  unset: string;
  onChange(value: number): void;
};

export function ChalkLeeFontSizeSelect({ label, value, unset, onChange }: Measure) {
  const current = value == null ? CUSTOM : String(value);
  return <AppSelect className="chalklee-property-select" label={label} menuWidth={MENU_WIDTH} menuAlign="end" value={current}
    options={[...withCurrent(CHALKLEE_BODY_FONT_SIZES.map(item => ({ value: String(item.pt), label: chalkLeeBodyFontSizeLabel(item.pt), ...(item.name ? { meta: `${item.pt} 磅` } : {}) })),
      current, value == null ? unset : chalkLeeBodyFontSizeLabel(value)), typedRow("如 13 或 小三")]}
    onChange={chosen => {
      const size = chosen.startsWith(TYPED) ? chalkLeeTypedFontSize(chosen.slice(TYPED.length)) : Number(chosen);
      if (size) onChange(size);
    }} />;
}

/** `fontSizePt` is the size of the words, for a distance between lines typed in points. */
export function ChalkLeeLineHeightSelect({ label, value, unset, fontSizePt, onChange }: Measure & { fontSizePt: number }) {
  const current = value == null ? CUSTOM : String(value);
  return <AppSelect className="chalklee-property-select" label={label} menuWidth={MENU_WIDTH} menuAlign="end" value={current}
    options={[...withCurrent(CHALKLEE_BODY_LINE_HEIGHTS.map(item => ({ value: String(item), label: chalkLeeBodyLineHeightLabel(item) })),
      current, value == null ? unset : chalkLeeBodyLineHeightLabel(value)), typedRow("如 1.9 或 20 磅")]}
    onChange={chosen => {
      const height = chosen.startsWith(TYPED) ? chalkLeeTypedLineHeight(chosen.slice(TYPED.length), fontSizePt) : Number(chosen);
      if (height) onChange(height);
    }} />;
}
