import { TikzError } from "./error";

export type Rgb = readonly [number, number, number];

const NAMED: Record<string, Rgb> = {
  black: [0, 0, 0], white: [1, 1, 1], gray: [0.5, 0.5, 0.5], darkgray: [0.25, 0.25, 0.25], lightgray: [0.75, 0.75, 0.75],
  red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], cyan: [0, 1, 1], magenta: [1, 0, 1], yellow: [1, 1, 0],
  orange: [1, 0.5, 0], purple: [0.75, 0, 0.25], brown: [0.75, 0.5, 0.25], pink: [1, 0.75, 0.75], lime: [0.75, 1, 0],
  olive: [0.5, 0.5, 0], teal: [0, 0.5, 0.5], violet: [0.5, 0, 0.5]
};

/** Ways to write a color without naming it first, such as `rgb,255:red,200;green,220;blue,240`. */
function mixedColor(text: string): Rgb | undefined {
  const match = /^\s*rgb\s*(?:,\s*(\d+(?:\.\d+)?)\s*)?:([\s\S]+)$/.exec(text);
  if (!match) return undefined;
  const parts = match[2].split(";").map(part => /^\s*(red|green|blue)\s*,\s*(\d+(?:\.\d+)?)\s*$/.exec(part));
  const amount = (name: string) => Number(parts.find(part => part?.[1] === name)?.[2] ?? 0);
  const values = ["red", "green", "blue"].map(amount), whole = match[1] === undefined ? values[0] + values[1] + values[2] : Number(match[1]);
  return parts.every(Boolean) && whole > 0 && values.every(value => value <= whole) ? values.map(value => value / whole) as unknown as Rgb : undefined;
}

/** An xcolor expression such as `blue!30` or `red!50!black`, or nothing when it is not a color. */
export function findColor(text: string, defined: ReadonlyMap<string, Rgb>): Rgb | undefined {
  const mixed = mixedColor(text);
  if (mixed) return mixed;
  const [base, ...mixes] = text.trim().split("!");
  const named = (name: string) => defined.get(name) ?? (Object.hasOwn(NAMED, name) ? NAMED[name] : undefined);
  let color = named(base);
  for (let i = 0; color && i < mixes.length; i += 2) {
    const share = /^\s*\d+(\.\d+)?\s*$/.test(mixes[i]) ? Number(mixes[i]) / 100 : NaN;
    const other = i + 1 < mixes.length ? named(mixes[i + 1]) : NAMED.white;
    if (!(share >= 0 && share <= 1) || !other) return undefined;
    const from = color;
    color = [0, 1, 2].map(k => from[k] * share + other[k] * (1 - share)) as unknown as Rgb;
  }
  return color;
}

/** The color of `\definecolor{…}{model}{values}`. */
export function modelColor(model: string, values: string): Rgb {
  const parts = values.split(",").map(Number);
  const color: number[] | undefined = model === "HTML" && /^\s*[0-9A-Fa-f]{6}\s*$/.test(values)
    ? [0, 2, 4].map(i => parseInt(values.trim().slice(i, i + 2), 16) / 255)
    : model === "RGB" && parts.length === 3 ? parts.map(value => value / 255)
    : model === "rgb" && parts.length === 3 ? parts
    : model === "gray" && parts.length === 1 ? [parts[0], parts[0], parts[0]]
    : model === "cmyk" && parts.length === 4 ? parts.slice(0, 3).map(value => Math.max(0, 1 - value - parts[3]))
    : undefined;
  if (!color?.every(value => value >= 0 && value <= 1)) throw new TikzError(`不支持这种颜色写法：${model} ${values}。`);
  return color as unknown as Rgb;
}

/** The parts of a color such as `#e5484d`, or nothing when it is not one. */
export const parseHex = (text: string): Rgb | undefined => /^#[0-9a-f]{6}$/i.test(text) ? [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16) / 255) as unknown as Rgb : undefined;
export const hex = (color: Rgb) => `#${color.map(value => Math.round(value * 255).toString(16).padStart(2, "0")).join("")}`;
