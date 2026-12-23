/** Hatch tiles use a square 40-unit coordinate space. Period and line
 * thickness below are in document units, independent of the SVG scale. */
export interface HatchTile {
  period: number;
  path: string;
  weight: number;
  solid?: boolean;
  dash?: string;
}

const rising = "M-1 41L41 -1";
const falling = "M-1 -1L41 41";
const frame = "M0 0H40V40H0Z";
const diamond = "M20 0L40 20L20 40L0 20Z";
const square = "M10 10H30V30H10Z";
const cross = "M10 20H30M20 10V30";
const bricks = "M0 0H40M0 40H40M0 20H40M0 0V20M40 0V20M20 20V40";

function stripes(vertical: boolean, divisions: number) {
  let path = "";
  for (let i = 0; i <= divisions; i++) {
    const d = 40 * i / divisions;
    path += vertical ? `M${d} 0V40` : `M0 ${d}H40`;
  }
  return path;
}

function staggered(vertical: boolean) {
  let path = stripes(vertical, 4);
  for (let d = 0; d <= 40; d += 10) {
    path += vertical ? `M${d % 40} ${d}h10` : `M${d} ${d % 40}v10`;
  }
  return path;
}

function weave(pitch: number) {
  let path = frame + "M0 20H40M20 0V40";
  for (let d = pitch; d < 20; d += pitch) {
    path += `M0 ${d}H20M${d + 20} 0V20M${d} 20V40M20 ${d + 20}H40`;
  }
  return path;
}

function extendedPath(pattern: number) {
  const up = !(pattern & 1);
  const diagonal = up ? rising : falling;
  switch (pattern) {
    case 0: case 1: return diagonal;
    case 2: case 3: return stripes(!up, 1);
    case 4: return frame;
    case 5: return rising + falling;
    case 6: case 7: case 8: case 9: {
      const d = pattern < 8 ? 10 : 15;
      return diagonal + (up ? `M0 ${d}L${d} 0M${d} 40L40 ${d}` : `M0 ${d}L${40-d} 40M${40-d} 0L40 ${d}`);
    }
    case 10: return "M10 10L30 30M10 30L30 10";
    case 11: case 12: return diagonal + (up ? "M2 22L18 38" : "M22 38L38 22");
    case 13: return stripes(false, 1) + "M0 20H20";
    case 14: return stripes(true, 1) + "M20 0V20";
    case 15: return "M0 25L20 15L40 25";
    case 16: case 17: return diagonal + (up ? "M22 38L39 21M7 13L12 8" : "M1 21L18 38M28 8L31 11");
    case 18: return stripes(false, 1) + "M0 20H20M28 20H32";
    case 19: return stripes(true, 1) + "M20 0V20M20 28V32";
    case 20: return "M10 10L30 30";
    case 21: return "M30 10L10 30";
    case 22: return "M20 0H40M20 40H40M0 20H20";
    case 23: return "M0 0H12M28 0H40M0 40H12M28 40H40M8 20H32";
    case 24: return "M0 0H20M0 20H20M0 40H20";
    case 25: return bricks;
    case 26: case 27: return staggered(!up);
    case 28: case 29: return weave(up ? 10 : 5);
    case 30: return square + "M20 0V10M20 30V40M0 20H10M30 20H40";
    case 31: return square + "M0 0L10 10M40 0L30 10M0 40L10 30M40 40L30 30";
    case 32: return square + diamond;
    case 33: return "M13 0H27L40 13V27L27 40H13L0 27V13Z";
    case 34: return "M20 0V5M35 20H40M20 35V40M0 20H5M20 5a15 15 0 1 1 0 30a15 15 0 1 1 0 -30";
    case 35: return cross;
    case 36: return "M14 20H26";
    case 37: return "M20 10a10 10 0 1 1 0 20a10 10 0 1 1 0 -20";
    case 38: return "M10 10H30L20 30Z";
    case 39: return "M10 30H30L20 10Z";
    default: return "";
  }
}

/** Extended hatches keep the shape index in the first word. Only the
 * last byte changes the pitch. Some shapes span two grid intervals. */
export function extendedHatch(pattern: number, spacing: number): HatchTile {
  const pitch = spacing < 6 ? 4 + spacing * 2 : 4 * spacing - 8;
  const doubled = pattern >= 16 && pattern <= 19 || pattern >= 26 && pattern <= 29;
  return { period: pitch * (doubled ? 200 : 100), weight: 60, path: extendedPath(pattern) };
}

// Distribute ink on an 8-by-8 grid using ordered dithering. The compact
// record specifies the percentage, not a bitmap or an opacity.
function screen(percent: number) {
  const count = Math.round(64 * percent / 100);
  let result = "";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    let rank = 0;
    for (let bit = 0; bit < 3; bit++) {
      const a = x >> bit & 1, b = y >> bit & 1;
      rank = rank * 4 + (a ^ b) * 2 + b;
    }
    if (rank < count) result += `M${5*x} ${5*y}h5v5h-5Z`;
  }
  return result;
}

/** The compact record uses the GDI+ HatchStyle numbering. Curves,
 * ornamental patterns and percentage screens are vector approximations. */
export function compactHatch(pattern: number): HatchTile {
  const lines = (path: string, period = 800, weight = 100, dash?: string) => ({ path, period, weight, dash });
  const solid = (path: string, period = 800) => ({ path, period, weight: 0, solid: true });
  const diagonal = pattern & 1 ? rising : falling;
  const checker = "M0 0H20V20H0ZM20 20H40V40H20Z";
  if (pattern >= 6 && pattern <= 17) {
    const percent = [5, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90][pattern - 6];
    return solid(screen(percent));
  }
  switch (pattern) {
    case 0: return lines("M0 20H40");
    case 1: return lines("M20 0V40");
    case 2: case 3: return lines(diagonal);
    case 4: return lines("M0 20H40M20 0V40");
    case 5: return lines(rising + falling);
    case 18: case 19: return lines(diagonal, 400, 80);
    case 20: case 21: return lines(diagonal, 400, 160);
    case 22: case 23: return lines(diagonal, 800, 240);
    case 24: case 25: return lines(stripes(pattern === 24, 2));
    case 26: case 27: return lines(stripes(pattern === 26, 4));
    case 28: case 29: return lines(stripes(pattern === 28, 2), 800, 200);
    case 30: case 31: return lines(diagonal, 800, 80, "14.142 14.142");
    case 32: return lines("M0 10H20M20 30H40");
    case 33: return lines("M10 0V20M30 20V40");
    case 34: return solid("M5 0h5v5H5ZM25 5h5v5h-5ZM15 15h5v5h-5ZM0 25h5v5H0ZM30 25h5v5h-5ZM15 35h5v5h-5Z");
    case 35: return solid("M0 0H10V10H0ZM25 5h10v10H25ZM10 20h10v10H10ZM30 30h10v10H30Z");
    case 36: return lines("M0 15L10 5L30 25L40 15");
    case 37: return lines("M0 10Q10 0 20 10T40 10M0 30Q10 20 20 30T40 30");
    case 38: return lines(rising + "M0 20L20 40M20 0L40 20");
    case 39: return lines(bricks);
    case 40: return lines(weave(10));
    case 41: return lines("M0 15H40M15 0V40M0 30H40M30 0V40", 800, 140);
    case 42: return lines("M0 5L5 10L0 15M40 25L35 30L40 35");
    case 43: return lines("M0 20H40M20 0V40", 800, 100, "5 5");
    case 44: return lines(diamond, 800, 80, "4 3.071");
    case 45: return lines("M0 0L20 20H40M0 20L20 40H40M20 20V0");
    case 46: return lines(rising + falling, 800, 240);
    case 47: return lines("M20 2a18 18 0 1 1 0 36a18 18 0 1 1 0 -36M5 10Q20 25 35 10");
    case 48: return lines("M0 20H40M20 0V40", 400);
    case 49: return solid(checker, 400);
    case 50: return solid(checker);
    case 51: return lines(diamond);
    case 52: return solid(diamond);
    default: return solid(frame);
  }
}
