import { expect, it } from "vitest";
import { coordinateAxes } from "./axes";
import { Binary } from "./binary";
import { paperScale } from "./metrics";

const word = (n: number) => [n & 255, n >>> 8 & 255];
const int = (n: number) => [...word(n), ...word(n >>> 16)];
const float = (n: number) => [...new Uint8Array(new Float32Array([n]).buffer)];
const zero = (n: number) => Array(n).fill(0);
const styles = { fonts: new Map([[1, { size: 1000 * paperScale }]]), theme: "#2080ff", palette: ["#000000"] };

function axes(version: number, x: number, y: number, origin = 0, moved: number[][] = [], names = 0) {
  const old = version < 0x0200012f;
  const ruler = (flags: number) => [...word(flags), ...word(2000),
    ...int(10 | (old ? origin << 16 : origin * 1000 << 8)), ...int(10000)];
  const legend = (code: number) => [...word(8), ...int(1), ...word(1), ...int(1), ...word(code), ...word(1), ...word(1),
    ...(version >= 0x01080621 ? word(0) : []), ...(version >= 0x0106070b ? word(5) : []), ...word(0)];
  const data = new Binary(Uint8Array.from([...zero(8), ...int(version), ...ruler(x), ...ruler(y),
    ...(old ? [] : [moved.length, ...moved.flatMap(([id, dx, dy]) => [id, ...float(dx), ...float(dy)])]),
    ...word(400), ...word(80), ...word(40), ...int(0xff01), ...int(0xff01),
    ...word(40), ...zero(4), 2, 0, 0, ...int(0xff01), ...zero(12), 6,
    ...(version >= 0x0109082b ? [...float(1), ...float(1)] : []), ...word(1), ...zero(24),
    ...(version >= 0x01060308 ? [names] : []), ...[79, 88, 89].flatMap((v, i) => names & (1 << i) ? legend(v) : []),
    ...int(0xff01), ...int(0), ...int(80), ...word(0), ...word(0x302), ...word(0x3008)]));
  const bounds: number[][] = [];
  const result = coordinateAxes(data, [[0, 0], [-6000, -9000], [9000, 6000]], 12, data.byteLength,
    pt => bounds.push(pt), styles, () => "#000000", () => { throw new RangeError(); }, () => {});
  expect(result.end).toBe(data.byteLength - 2);
  return { ...result, bounds };
}

it("reads the original mandatory legends, sparse masks, row spacing and assigned roles", () => {
  for (const version of [0x01060007, 0x01060308, 0x0109082b, 0x0200012f]) {
    const all = version < 0x01060308;
    const { svg } = axes(version, 0x120, 0x120, -2, [], all ? 7 : 2);
    expect(svg.includes(">O</text>")).toBe(all);
    expect(svg).toContain(">X</text>");
    expect(svg.includes(">Y</text>")).toBe(all);
    expect(svg).toContain('aria-label="−4"');
  }
});

it("stops dashed grids at the last tick in either direction and reserves space for the numbers", () => {
  const { svg, bounds } = axes(0x02000230, 0x160, 0x160);
  expect(svg).toContain('d="M2000,-6000L2000,4000"');
  expect(svg).toContain('d="M-4000,-2000L6000,-2000"');
  expect(svg).toContain('stroke-dasharray="320 132"');
  expect(bounds).toContainEqual([-2350, 0]);
  expect(bounds).toContainEqual([0, 1600]);
  expect(axes(0x0200012f, 0, 0x140).svg).not.toContain("stroke-dasharray");
  expect(axes(0x02000230, 0, 0x140).svg).toContain("stroke-dasharray");
});

it("moves individual numbers relative to their physical tick even on a reversed ruler", () => {
  const moved = [[0x41, 0, .5], [0x51, 0, -.5], [0x62, -300, 0], [0x71, 100, 0]];
  const { svg } = axes(0x02000837, 0x121, 0x120, 0, moved);
  const labels = Array.from(svg.matchAll(/<text x="([^"]+)" y="([^"]+)"/g),
    ([, x, y]) => [Math.round(Number(x)), Math.round(Number(y))]);
  expect(labels).toEqual(expect.arrayContaining([[-2000, 500], [2225, -500], [-550, -4000], [800, 2000]]));
});
