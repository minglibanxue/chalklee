import type { WordPrintColumns, WordSection } from "../model";
import type { DrawingStyles } from "./drawing";
import { paperScale } from "./metrics";
import type { StyleReader } from "./styleReader";
import { printColor } from "./styles";

export const penWidths = [1, 10, 15, 20, 25, 30, 40, 50, 65, 80, 100, 125, 150, 200, 250, 300];

/** An extended cell owns its columns. The stored widths and gaps are
 * relative to the width at which the settings were originally created.
 * Equal columns store a single width and a single gap. */
export function readColumns(reader: StyleReader, available: number, styles: DrawingStyles) {
  const settings = readColumnSettings(reader);
  return settings && columnLayout(settings, available, styles);
}

// Grid dimensions follow the last cell. Consume each cell's complete
// settings now and resolve the widths once the containing span is known.
export function readColumnSettings(reader: StyleReader) {
  const count = reader.byte();
  if (!count) return;
  const total = reader.data.int(8) >= 0x01070210 ? reader.int() : 0;
  const background = reader.ink(), pen = reader.byte(), color = reader.ink();
  const flags = reader.data.int(8) >= 0x01060509 ? reader.byte() : 2;
  const equal = flags & 1;
  const widths = Array.from({ length: equal ? 1 : count }, () => reader.int());
  const gaps = Array.from({ length: equal && count > 1 ? 1 : count - 1 }, () => reader.int());
  return { count, total, background, pen, color, flags, widths, gaps };
}

export function columnLayout(settings: NonNullable<ReturnType<typeof readColumnSettings>>, available: number, styles: DrawingStyles) {
  const { count, total, background, pen, color, flags, widths, gaps } = settings;
  const equal = flags & 1;
  if (widths.some(w => w < 1) || gaps.some(g => g < 0)) return;
  // The working width and each product are truncated in tenths of a
  // millimetre. The design width is independent of the sum of the tracks.
  const unit = 40 * paperScale;
  const applied = Math.floor(available / unit + 1e-8);
  if (applied < 1 || total < 0) return;
  const scale = (v: number) => Math.floor(v * applied / (total || applied));
  let offset = 0;
  const tracks = Array.from({ length: count }, (_, i) => {
    const w = scale(widths[equal ? 0 : i]);
    const g = i + 1 === count ? 0 : scale(gaps[equal ? 0 : i]);
    const track = { left: offset * unit, width: w * unit, gap: g * unit };
    offset += w + g;
    return track;
  });
  if (tracks.some(t => t.width < 16) || offset * unit > 10000) return;
  const { width, gap } = tracks[0];
  const uniform = tracks.every((t, i) => t.width === width && (i + 1 === count || gap === t.gap));
  const columns: WordPrintColumns = {
    count, width, gap, ...!uniform && { tracks }, ...count > 1 && !!(flags & 2) && { balance: true },
    background: background ? printColor(background, styles) : undefined,
    rule: color ? { color: printColor(color, styles), width: 4 * penWidths[pen & 15] * paperScale, dash: pen >> 4 } : undefined
  };
  return columns;
}

/** Split the measurement flow only. The editable document, running
 * matter and numbering keep their original section boundaries. */
export function* printRanges(sections: WordSection[]) {
  for (const [sectionIndex, source] of sections.entries()) {
    const ranges = source.printColumnRanges;
    if (!ranges?.length) {
      yield { section: source, sectionIndex, continued: false, lastRange: true, spacing: 0 };
      continue;
    }
    for (const [i, range] of ranges.entries()) {
      const section: WordSection = {
        ...source, blocks: source.blocks.slice(range.start, ranges[i + 1]?.start),
        printColumns: range.columns,
        ...(i > 0 && { breakType: "continuous", pageNumberStart: undefined })
      };
      yield { section, sectionIndex, continued: i > 0, lastRange: i === ranges.length - 1, spacing: range.spacing ?? 0 };
    }
  }
}

export function columnTrack(columns: WordPrintColumns, index: number) {
  const { width, gap } = columns;
  return columns.tracks?.[index] ?? { width, gap, left: index * (width + gap) };
}

/** Each column needs its own clip, including a last column shorter than
 * the first. A line overflowing one cut must never show in its neighbour. */
export function columnFragment(content: HTMLElement, columns: WordPrintColumns, index: number, height: number, offset = 0) {
  const { left, width } = columnTrack(columns, index);
  Object.assign(content.style, { position: "absolute", top: "0", left: left + offset + "px",
    width: width + "px", height: height + "px", overflow: "visible clip" });
  return content.outerHTML;
}

export function columnRule(rule: NonNullable<WordPrintColumns["rule"]>) {
  const style = rule.dash === 0 ? "solid" : rule.dash < 3 ? "dotted" : "dashed";
  return rule.width + "px " + style + " " + rule.color;
}

export function columnBackground(columns: WordPrintColumns, left: number, top: number, height: number) {
  const { count, background, rule } = columns;
  if (!background && !rule) return "";
  const result = document.createElement("div");
  for (let i = 0; i < count; i++) {
    const { left: offset, width, gap } = columnTrack(columns, i);
    const x = left + offset;
    if (background) {
      const area = document.createElement("span");
      Object.assign(area.style, { position: "absolute", left: x + "px", top: top + "px", height: height + "px",
        width: width + "px", background });
      result.append(area);
    }
    if (rule && i < count - 1) {
      const line = document.createElement("span");
      Object.assign(line.style, { position: "absolute", left: x + width + (gap - rule.width) / 2 + "px",
        top: top + "px", height: height + "px", borderLeft: columnRule(rule) });
      result.append(line);
    }
  }
  return result.innerHTML;
}
