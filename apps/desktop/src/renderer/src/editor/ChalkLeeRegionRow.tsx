import { MapPin } from "lucide-react";
import { isQuestionRegion, questionCities, questionProvinces, regionLabel, regionProvince } from "../../../shared/questionBank/regions";
import { AppSelect } from "../ui/AppSelect";

const provinces = questionProvinces.map(name => ({ value: name, label: name }));

/** Leaving the city unspecified is a valid province-wide setting. Automatic also follows future source changes. */
export function ChalkLeeRegionRow({ value, auto, document = false, disabled, onChange }: {
  value: unknown;
  auto?: string | null;
  document?: boolean;
  disabled?: boolean;
  onChange(region: string | null): void;
}) {
  const own = isQuestionRegion(value) ? value : "";
  const province = regionProvince(own);
  const cities = province ? questionCities(province) : [];
  const label = document ? "文档" : "题目";
  const automatic = auto ? regionLabel(auto) + "（自动）" : own ? "自动识别" : "未识别";
  return <div className="chalklee-property-row">
    <MapPin size={16} strokeWidth={1.75} aria-hidden="true" /><span>地区</span>
    <AppSelect className="chalklee-property-select" label={label + "地区"} menuWidth="fit" menuAlign="end"
      title={document ? "用于题库的地区筛选，自动时从出处、标题、文件名和文件夹识别" : "用于题库的地区筛选，自动时优先取题目出处中的地区，其次跟随文档"}
      value={province} disabled={disabled} options={[{ value: "", label: automatic }, ...provinces]}
      onChange={next => onChange(next || null)} />
    {cities.length > 0 && <AppSelect className="chalklee-property-select" label={label + "城市"} menuWidth="fit" menuAlign="end"
      value={own} disabled={disabled} options={[{ value: province, label: "不限城市" },
        ...cities.map(city => ({ value: province + "/" + city, label: city }))]}
      onChange={onChange} />}
  </div>;
}
