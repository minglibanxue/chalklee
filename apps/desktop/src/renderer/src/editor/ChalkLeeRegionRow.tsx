import { MapPin } from "lucide-react";
import { isQuestionRegion, questionCities, questionProvinces, regionLabel, regionProvince } from "../../../shared/questionBank/regions";
import { ChalkLeePropertySelect } from "./ChalkLeePropertySelect";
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
  return <div className="chalklee-property-row">
    <MapPin size={16} strokeWidth={1.75} aria-hidden="true" /><span>地区</span>
    <ChalkLeePropertySelect label={label + "地区"} auto={auto && regionLabel(auto)}
      title={document ? "用于题库的地区筛选，自动时从出处、标题、文件名和文件夹识别" : "用于题库的地区筛选，自动时优先取题目出处中的地区，其次跟随文档"}
      value={value === "" ? "" : province || null} disabled={disabled} options={provinces} onChange={onChange} />
    {cities.length > 0 && <AppSelect className="chalklee-property-select" label={label + "城市"} menuWidth="fit" menuAlign="end"
      value={own} disabled={disabled} options={[{ value: province, label: "不限城市" },
        ...cities.map(city => ({ value: province + "/" + city, label: city }))]}
      onChange={onChange} />}
  </div>;
}
