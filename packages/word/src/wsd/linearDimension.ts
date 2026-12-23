/** Width projected on the dimension axis and the intersection with
 * the line through the middle are different for oblique labels. */
export function dimensionProjection(width: number, height: number, angle: number) {
  const c = Math.abs(Math.cos(angle * Math.PI / 180)), s = Math.abs(Math.sin(angle * Math.PI / 180));
  const half = Math.min(c > 1e-8 ? width / (2 * c) : Infinity, s > 1e-8 ? height / (2 * s) : Infinity);
  return { width: Math.round(width * c + height * s), height: width * s + height * c, half: Math.trunc(half) };
}

/** Fit the text box and both tips to a linear dimension. The space
 * reserved for a tip is independent of the pen's painted arrowhead. */
export function fitDimension(a: number, b: number, width: number, em: number, text: number,
  first: boolean, last: boolean, half: number, onLine: boolean) {
  const span = Math.abs(b - a), dir = b < a ? -1 : 1;
  const tip = 1200, gap = Math.trunc(em * .4);
  const space = span - Math.trunc(em * .2);
  const fits = width + 2 * tip <= space;
  let outerText = false, outerTips = false;
  if (!fits) {
    switch (text >> 16 & 7) {
      case 0:
        outerText = width > space;
        outerTips = 2 * tip > space;
        if (!outerText && !outerTips) {
          outerText = width <= 2 * tip;
          outerTips = !outerText;
        }
        break;
      case 1: outerTips = true; outerText = width > space; break;
      case 2: outerText = true; outerTips = 2 * tip > space; break;
      case 3: outerTips = outerText = true; break;
      default: outerTips = true;
    }
  }

  const middle = Math.trunc((a + b) / 2);
  const leader = outerText && (!!(text & 0x100000) || (!first && !last));
  const dotStart = outerTips && !first && !!(text & 0x80000);
  const dotEnd = outerTips && !last && !!(text & 0x80000);
  const reserve = outerTips ? tip + gap : 0;
  let x = middle;
  if (outerText && !leader) {
    const offset = gap + Math.trunc(width / 2) + (outerTips ? tip : 0);
    x = last ? b + dir * offset : a - dir * offset;
  } else if (fits && (text & 15)) {
    const offset = Math.trunc(span / 2) - half - tip - gap;
    x += (text & 1 ? -dir : dir) * offset;
  }

  // The label may be centred inside the line, above the line,
  // outside the measured interval, or placed on a separate leader.
  const split = onLine && !outerText;
  const left = split ? x - dir * half : middle;
  const right = split ? x + dir * half : middle;
  const outside = outerText && !leader;
  const start = outerTips && !dotStart ? a - dir * reserve : left;
  const end = outerTips && !dotEnd ? b + dir * reserve : right;
  const extend = outside && !onLine ? width : 0;
  return {
    x, middle, dotStart, dotEnd, leader,
    start: start + (!last && outerTips ? extend : 0),
    end: end + (last && outerTips ? dir * extend : 0),
    bridge: outerTips && (outerText || !!(text & 0x30))
  };
}

/** An outside label can carry a saved centre. When the leader is
 * visible, it turns half an em from the nearer end of the text box. */
export function dimensionLeader(middle: number, level: number, below: boolean,
  saved: [number, number], width: number, projectedWidth: number, em: number, rotation: number, visible: boolean) {
  const x = middle + (visible ? Math.trunc(projectedWidth / 2) + em : 0);
  const y = level + (below ? 1 : -1) * Math.trunc(em * 1.5);
  const center: [number, number] = saved[0] || saved[1] ? saved : [x, y];
  const points: [number, number][] = [];
  if (visible) {
    const angle = rotation * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    const sign = (middle - center[0]) * c + (level - center[1]) * s < 0 ? -1 : 1;
    const edge = Math.trunc(width / 2);
    points.push([middle, level]);
    for (const arm of [edge + Math.trunc(em / 2), edge]) {
      points.push([center[0] + sign * arm * c, center[1] + sign * arm * s]);
    }
  }
  return { center, points };
}
