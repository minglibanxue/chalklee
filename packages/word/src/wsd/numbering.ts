import type { Bullet } from "./styles";

function chinese(value: number, financial: boolean) {
  const digits = financial ? "零壹贰叁肆伍陆柒捌玖" : "零一二三四五六七八九";
  const units = financial ? ["", "拾", "佰", "仟", "万"] : ["", "十", "百", "千", "万"];
  let result = "", zero = false;
  for (let i = units.length - 1; i >= 0; i--) {
    const digit = Math.floor(value / 10 ** i) % 10;
    if (!digit) { zero = !!result; continue; }
    if (zero) result += digits[0];
    if (digit !== 1 || i !== 1 || result || financial) result += digits[digit];
    result += units[i];
    zero = false;
  }
  return result || digits[0];
}

const stems = "甲乙丙丁戊己庚辛壬癸", branches = "子丑寅卯辰巳午未申酉戌亥";
export function formatWsdNumber(n: number, format: number) {
  if (!Number.isSafeInteger(n) || n <= 0) return String(n);
  if (format === 1) return String(n).replace(/\d/g, d => String.fromCharCode(0xff10 + Number(d)));
  if (format === 2 || format === 3) {
    let result = "";
    while (n) {
      n--;
      result = String.fromCharCode((format === 2 ? 97 : 65) + n % 26) + result;
      n = Math.floor(n / 26);
    }
    return result;
  }
  if (format === 4 || format === 5) return chinese(n, format === 5);
  if ((format === 6 || format === 7) && n < 4000) {
    let result = "";
    for (const [amount, digit] of [[1000,"M"],[900,"CM"],[500,"D"],[400,"CD"],[100,"C"],[90,"XC"],
      [50,"L"],[40,"XL"],[10,"X"],[9,"IX"],[5,"V"],[4,"IV"],[1,"I"]] as const) {
      while (n >= amount) { result += digit; n -= amount; }
    }
    return format === 7 ? result.toLowerCase() : result;
  }
  if (format === 8 && n <= 12) return String.fromCharCode(0x215f + n);
  if (format === 9 && n <= 10) return String.fromCharCode(0x216f + n);
  if (format === 10 && n <= 10) return stems[n - 1];
  if (format === 11 && n <= 12) return branches[n - 1];
  if (format === 12 && n <= 60) return stems[(n - 1) % 10] + branches[(n - 1) % 12];
  if (format === 13 && n <= 20) return String.fromCharCode(0x2487 + n);
  if (format === 14 && n <= 20) return String.fromCharCode(0x2473 + n);
  if (format === 15 && n <= 10) return String.fromCharCode(0x245f + n);
  if (format === 16 && n <= 10) return String.fromCharCode(0x321f + n);
  return String(n);
}

/** A counter can be inactive in this outline but still have a previous value.
 * Only a continuing style may resume that value after a higher level closes it.
 * A nonzero start on the current paragraph always wins. */
class Counters {
  private values = new Map<number, number>();
  private active = new Set<number>();

  close(level = -1) {
    for (const key of this.active) if (key > level) this.active.delete(key);
  }

  next(level: number, bullet?: Bullet) {
    this.close(level);
    const resume = this.active.has(level) || !!(bullet && (bullet.attributes & 0x80));
    const value = bullet?.start || (resume ? this.values.get(level) ?? 0 : 0) + 1;
    this.values.set(level, value);
    this.active.add(level);
    return value;
  }
}

export class Numbering {
  private titles = new Counters();
  private questions = new Counters();
  private items = new Counters();

  read(type: number, series: number, bullet?: Bullet) {
    const role = type & 15, depth = type >> 4 & 7;
    const format = bullet?.format ?? 32;
    const numbered = format < 32;
    let value: number | undefined;
    if (role === 8 && series) {
      this.items.close();
      value = this.questions.next(series * 8 + depth, bullet);
    } else if (role >= 8 && role <= 12) {
      const level = role * 8 + depth;
      this.items.close(level);
      if (numbered) value = this.items.next(level, bullet);
    } else {
      const title = role > 0 && role <= 7;
      // The additional title style (7) sorts between the first two levels.
      const rank = [7, 0, 2, 3, 4, 5, 6, 1][role] ?? role;
      const level = rank * 8 + depth;
      this.titles.close(level);
      if (title) this.questions.close();
      if (numbered) value = this.titles.next(level, bullet);
    }
    const digits = numbered && value !== undefined ? formatWsdNumber(value, format) : "";
    const label = bullet ? bullet.prefix + digits + bullet.suffix : "";
    return { value, label };
  }
}
