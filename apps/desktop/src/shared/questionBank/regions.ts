import type { ChalkLeeRegionSource } from "@chalklee/format";
import { questionCitation, storedCitation } from "../document/citation";

/** Short names used on exam papers. A city is always qualified, e.g. 吉林/吉林. */
const cities = {
  北京: "", 天津: "",
  河北: "石家庄 唐山 秦皇岛 邯郸 邢台 保定 张家口 承德 沧州 廊坊 衡水",
  山西: "太原 大同 阳泉 长治 晋城 朔州 晋中 运城 忻州 临汾 吕梁",
  内蒙古: "呼和浩特 包头 乌海 赤峰 通辽 鄂尔多斯 呼伦贝尔 巴彦淖尔 乌兰察布 兴安盟 锡林郭勒盟 阿拉善盟",
  辽宁: "沈阳 大连 鞍山 抚顺 本溪 丹东 锦州 营口 阜新 辽阳 盘锦 铁岭 朝阳 葫芦岛",
  吉林: "长春 吉林 四平 辽源 通化 白山 松原 白城 延边",
  黑龙江: "哈尔滨 齐齐哈尔 鸡西 鹤岗 双鸭山 大庆 伊春 佳木斯 七台河 牡丹江 黑河 绥化 大兴安岭",
  上海: "",
  江苏: "南京 无锡 徐州 常州 苏州 南通 连云港 淮安 盐城 扬州 镇江 泰州 宿迁",
  浙江: "杭州 宁波 温州 嘉兴 湖州 绍兴 金华 衢州 舟山 台州 丽水",
  安徽: "合肥 芜湖 蚌埠 淮南 马鞍山 淮北 铜陵 安庆 黄山 滁州 阜阳 宿州 六安 亳州 池州 宣城",
  福建: "福州 厦门 莆田 三明 泉州 漳州 南平 龙岩 宁德",
  江西: "南昌 景德镇 萍乡 九江 新余 鹰潭 赣州 吉安 宜春 抚州 上饶",
  山东: "济南 青岛 淄博 枣庄 东营 烟台 潍坊 济宁 泰安 威海 日照 临沂 德州 聊城 滨州 菏泽",
  河南: "郑州 开封 洛阳 平顶山 安阳 鹤壁 新乡 焦作 濮阳 许昌 漯河 三门峡 南阳 商丘 信阳 周口 驻马店 济源",
  湖北: "武汉 黄石 十堰 宜昌 襄阳 鄂州 荆门 孝感 荆州 黄冈 咸宁 随州 恩施 仙桃 潜江 天门 神农架",
  湖南: "长沙 株洲 湘潭 衡阳 邵阳 岳阳 常德 张家界 益阳 郴州 永州 怀化 娄底 湘西",
  广东: "广州 韶关 深圳 珠海 汕头 佛山 江门 湛江 茂名 肇庆 惠州 梅州 汕尾 河源 阳江 清远 东莞 中山 潮州 揭阳 云浮",
  广西: "南宁 柳州 桂林 梧州 北海 防城港 钦州 贵港 玉林 百色 贺州 河池 来宾 崇左",
  海南: "海口 三亚 三沙 儋州 五指山 琼海 文昌 万宁 东方 定安 屯昌 澄迈 临高 白沙 昌江 乐东 陵水 保亭 琼中",
  重庆: "",
  四川: "成都 自贡 攀枝花 泸州 德阳 绵阳 广元 遂宁 内江 乐山 南充 眉山 宜宾 广安 达州 雅安 巴中 资阳 阿坝 甘孜 凉山",
  贵州: "贵阳 六盘水 遵义 安顺 毕节 铜仁 黔西南 黔东南 黔南",
  云南: "昆明 曲靖 玉溪 保山 昭通 丽江 普洱 临沧 楚雄 红河 文山 西双版纳 大理 德宏 怒江 迪庆",
  西藏: "拉萨 日喀则 昌都 林芝 山南 那曲 阿里",
  陕西: "西安 铜川 宝鸡 咸阳 渭南 延安 汉中 榆林 安康 商洛",
  甘肃: "兰州 嘉峪关 金昌 白银 天水 武威 张掖 平凉 酒泉 庆阳 定西 陇南 临夏 甘南",
  青海: "西宁 海东 海北 黄南 海南 果洛 玉树 海西",
  宁夏: "银川 石嘴山 吴忠 固原 中卫",
  新疆: "乌鲁木齐 克拉玛依 吐鲁番 哈密 昌吉 博尔塔拉 巴音郭楞 阿克苏 克孜勒苏 喀什 和田 伊犁 塔城 阿勒泰 石河子 阿拉尔 图木舒克 五家渠 北屯 铁门关 双河 可克达拉 昆玉 胡杨河 新星 白杨",
  台湾: "台北 新北 桃园 台中 台南 高雄 基隆 新竹 嘉义 苗栗 彰化 南投 云林 屏东 宜兰 花莲 台东 澎湖 金门 连江",
  香港: "", 澳门: ""
};

export const questionProvinces = Object.keys(cities);
const citiesByProvince = new Map(Object.entries(cities).map(([name, list]) => [name, list ? list.split(" ") : []]));
export const questionCities = (province: string) => citiesByProvince.get(province) ?? [];
const regions = new Set(questionProvinces);
const names = new Map(questionProvinces.map(name => [name, name]));
for (const province of questionProvinces) {
  for (const city of questionCities(province)) {
    const region = province + "/" + city;
    regions.add(region);
    if (!names.has(city)) names.set(city, region);
  }
}
names.set("吉林市", "吉林/吉林");
names.set("海南州", "青海/海南");
names.set("海南藏族自治州", "青海/海南");
const places = new RegExp([...names.keys()].sort((a, b) => b.length - a.length).join("|"), "g");

// A numbered national paper is often written without 卷. Require a boundary
// or the start of a subject in that case: 新高考一模 and 新高考一轮 are not paper names.
const nationalPaper = /(?:全国|新课标|新高考)\s*(?:[一二三甲乙丙IV\d]*\s*卷|(?:III|II|I|[123一二三甲乙丙])(?=$|[^\p{L}\d]|语文|数学|英语|物理|化学|生物|地理|历史|政治|试题|真题|试卷))/iu;

/** Both citation printing and location inference read the very same exam designation. */
export function parseExamName(input: string) {
  const text = input.normalize("NFKC").replace(/[“”"'‘’]/g, "");
  const match = nationalPaper.exec(text);
  if (!match) return { text, national: undefined };
  const name = match[0].replace(/\s+/g, "").toUpperCase();
  return { text, national: name.endsWith("卷") ? name : name + "卷" };
}
const jointProvinces = /(?:跨|多|[二两三四五六七八九十\d]+)省|江浙|[京津沪渝冀晋蒙辽吉黑苏浙皖闽赣鲁豫鄂湘粤桂琼川蜀贵黔云滇藏陕秦甘陇青宁新港澳台]{2,}/;

export const isQuestionRegion = (value: unknown): value is string => typeof value === "string" && regions.has(value);
export function regionProvince(value: string) {
  const slash = value.indexOf("/");
  return slash < 0 ? value : value.slice(0, slash);
}
export const regionLabel = (value: string) => value.replace("/", " / ");
export const inQuestionRegion = (value: string | undefined, filter: string) => value === filter || value?.startsWith(filter + "/") === true;

/** Undefined means no clue. Null means conflicting or nationwide evidence: don't fall back to a folder or compilation. */
function readRegion(input: string): string | null | undefined {
  const { text, national } = parseExamName(input);
  if (national) return null;
  let found: string | undefined;
  let multipleCities = false;
  for (const match of text.matchAll(places)) {
    const after = text.slice(match.index + match[0].length);
    // 朝阳区, 连江县, 上海东方中学 and schools named after people are not city names.
    if (/^[区县]/.test(after) && !citiesByProvince.has(match[0])) continue;
    // Printed citations often drop 区 after a city, e.g. 北京朝阳一模 or 长春朝阳期中.
    if (match[0] === "朝阳" && (found === "北京" || found === "吉林/长春") && !after.startsWith("市")) continue;
    if (/^(东方|中山|朝阳|大同|阿里|白银|文昌|白沙|新星|新竹|连江)$/.test(match[0])
      && !/^市/.test(after) && !/^(?:中考|高考|[一二三]模|期[中末]|$)/.test(after)) continue;
    const value = names.get(match[0])!;
    if (found && !inQuestionRegion(found, value) && !inQuestionRegion(value, found)) {
      // A joint paper of several cities in one province can still be counted for the province.
      const province = regionProvince(found);
      if (province !== regionProvince(value)) return null;
      multipleCities = true;
      found = province;
      continue;
    }
    if (!multipleCities && (!found || inQuestionRegion(value, found))) found = value;
  }
  // Full place names take precedence: 辽宁 itself contains two province abbreviations.
  if (found) return found;
  if (text.includes("全国")) return null;
  if (/联考|联合考试/.test(text) && jointProvinces.test(text.replace(/[、,\s]+/g, ""))) return null;
  return undefined;
}

/** The printed citation can lose a city (吉林市 → 吉林) or disagree with
 * a document setting. A later edit to that citation gets a fresh reading. */
function citedRegion(citation: unknown, inherited?: ChalkLeeRegionSource): ChalkLeeRegionSource | undefined {
  const text = questionCitation(citation);
  const source = inherited && (inherited.region === null || isQuestionRegion(inherited.region)) ? inherited : undefined;
  if (text && text !== source?.citation) {
    const region = readRegion(text);
    if (region !== undefined) return { from: "citation", region };
  }
  return source;
}

/** Only an unknown source can take on a region from a less specific source. */
export function paperRegionSource(lead: string, relativePath: string, citation?: string | null, inherited?: ChalkLeeRegionSource): ChalkLeeRegionSource | undefined {
  const known = citedRegion(citation, inherited);
  if (known) return known;
  const [title, ...opening] = lead.split("\n", 3);
  // A paper can start with prose or an unmarked exercise. Only short title-like lines supply a place.
  const headings = opening.filter(line => line.length <= 80 && !/[。！？]/.test(line));
  for (const line of [title, ...headings]) {
    if (!line) continue;
    const region = readRegion(line);
    if (region !== undefined) return { from: "heading", region };
  }
  const names = relativePath.replace(/\.chalklee$/i, "").split(/[\\/]/).reverse();
  for (const [index, name] of names.entries()) {
    const region = readRegion(name);
    if (region !== undefined) return { from: index ? "folder" : "file", region };
  }
  return undefined;
}

export function detectedPaperRegion(lead: string, relativePath: string, citation?: string | null) {
  return paperRegionSource(lead, relativePath, citation)?.region;
}

export function automaticQuestionRegion(citation: unknown, paper?: string | null) {
  const known = citedRegion(citation);
  return known ? known.region : paper;
}

/** Explicit question settings are applied separately so the inspector can
 * show what returning to automatic would do, including on older copies. */
function questionSource(attrs: Record<string, unknown>, originalPath?: string): ChalkLeeRegionSource | undefined {
  if (attrs.regionSource === "document") return citedRegion(attrs.citation);
  const inherited = attrs.regionSource as ChalkLeeRegionSource | undefined;
  const known = citedRegion(attrs.citation, inherited);
  if (known) return known;
  if (attrs.nonRegional === true || (originalPath && detectedPaperRegion("", originalPath) === null)) {
    return { from: "file", region: null };
  }
  return undefined;
}

export function questionRegionFromSource(attrs: Record<string, unknown>, paper: string | null | undefined, originalPath?: string) {
  const known = questionSource(attrs, originalPath);
  return known ? known.region : paper;
}

/** Save only what the printed citation cannot convey. Never turn an inference
 * into a teacher's setting, or copy a whole path or opening paragraph. */
export function inheritedRegion(source: ChalkLeeRegionSource | undefined, citation?: string | null): ChalkLeeRegionSource | undefined {
  if (!source) return undefined;
  const printed = automaticQuestionRegion(citation);
  if (printed === source.region) return undefined;
  return { from: source.from, region: source.region, ...(citation && printed !== undefined ? { citation } : {}) };
}

/** Resolve before replacing the paper and provenance. A second transfer must
 * not substitute the intermediate collection's citation for an original source. */
export function carryQuestionSource(attrs: Record<string, unknown>, source: {
  regionSource?: ChalkLeeRegionSource | "document";
  citation?: string | null;
}, originalPath?: string) {
  if ((attrs.regionSource && attrs.regionSource !== "document") || attrs.nonRegional) return;
  const own = questionSource(attrs, originalPath);
  const regionSource = own ?? source.regionSource;
  // A link to the current paper ends at this transfer. Resolve it before replacing the provenance.
  if (attrs.regionSource === "document") delete attrs.regionSource;
  if (regionSource === "document") {
    attrs.regionSource = "document";
    return;
  }
  if (!own && source.citation && storedCitation(attrs.citation) === null) attrs.citation = source.citation;
  const inherited = inheritedRegion(regionSource, questionCitation(attrs.citation));
  if (inherited) attrs.regionSource = inherited;
}

/** In a split or homogeneous merge the document itself keeps the region.
 * Only add per-question evidence if the new link to the original file would
 * otherwise contradict it (for example a corrected national filename). */
export function sourceForPaperPart(path: string) {
  return detectedPaperRegion("", path) === null ? "document" as const : undefined;
}
