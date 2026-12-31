import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";

const AUTO = "auto";

/** Only the open menu needs to disambiguate an inferred value from the same fixed value. */
export function ChalkLeePropertySelect({ label, title, value, auto, options, disabled, onChange, allowUnset = true }: {
  label: string;
  title: string;
  value: string | null;
  auto?: string | null;
  options: AppSelectOption[];
  disabled?: boolean;
  allowUnset?: boolean;
  onChange(value: string | null): void;
}) {
  const automatic = auto ? `${auto}（自动）` : allowUnset ? "自动识别" : "未识别";
  return <AppSelect className="chalklee-property-select" label={label} title={title} menuWidth="fit" menuAlign="end"
    value={value ?? AUTO} disabled={disabled} valueLabel={value == null && allowUnset ? auto || "未识别" : undefined}
    options={[{ value: AUTO, label: automatic }, ...allowUnset ? [{ value: "", label: "未设置" }] : [], ...options]}
    onChange={next => onChange(next === AUTO ? null : next)} />;
}
