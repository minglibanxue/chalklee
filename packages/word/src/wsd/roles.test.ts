import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { readRoleList, readRoles } from "./roles";
import { StyleReader } from "./styleReader";

const word = (n: number) => [n & 255, n >>> 8 & 255];
const int = (n: number) => [...word(n), ...word(n >>> 16)];
const zero = (n: number) => Array(n).fill(0);

function track(version: number) {
  const path = [...int(1), ...word(0x4701), 0, ...word(2), ...[0, 0, 100, 200].flatMap(int)];
  const frames = version >= 0x01070613 && version <= 0x0200002e ?
    [...word(1), ...word(6), ...word(2), ...int(0), ...path] : [];
  const show = [...zero(version < 0x0106070b ? 8 : version < 0x0107010e ? 12 : 16), ...frames];
  const effect = [...word(1), ...show, ...int(3)];
  const action = [...word(2), ...show, 0, ...zero(12), ...word(2), ...[-20,30,50,-70].flatMap(int)];
  return Uint8Array.from([...zero(8), ...int(version), ...int(1), ...int(3), ...word(1),
    ...version < 0x0106070b ? [...word(42), ...int(0x10003)] : [...word(3), ...word(42)],
    ...zero(4), 1, ...word(65), ...word(1), ...word(3), ...zero(8), ...word(2), ...effect, ...action,
    ...zero(version <= 0x0106060a ? 10 : version < 0x0107010e ? 16 : 20), 0, ...word(0x2001)]);
}

describe("EE role tracks", () => {
  it.each([0x0106060a, 0x0106070b, 0x0106080c, 0x0107010e, 0x01070612, 0x01070613, 0x0109092d, 0x0200002e, 0x0200012f])(
    "reads both actions and any motion paths before the next page in version %i", version => {
      const input = track(version), before = input.slice();
      const reader = new StyleReader(new Binary(input), 12, input.length);
      readRoles(reader);
      expect(input).toEqual(before);
      expect(reader.word()).toBe(0x2001);
      expect(reader.pos).toBe(input.length);
      expect(() => readRoles(new StyleReader(new Binary(input), 12, input.length - 3))).toThrow(RangeError);
    });

  it.each([0x0200012f, 0x02000836, 0x02000837])("bounds the two references and name after a role in %i", version => {
    const role = [...track(version).subarray(20, -2)];
    const item = (key: number) => [...role, ...word(key), ...word(0xffff), 255,254,255,2, ...word(65), ...word(66)];
    const bytes = Uint8Array.from([...zero(8), ...int(version), ...int(23), ...word(2), ...item(0x3018), ...item(0x9028),
      ...word(0x2001)]);
    const reader = new StyleReader(new Binary(bytes), 12, bytes.length);
    readRoleList(reader);
    expect(reader.word()).toBe(0x2001);
    expect(reader.pos).toBe(bytes.length);
    expect(() => readRoleList(new StyleReader(reader.data, 12, bytes.length - 3))).toThrow(RangeError);
  });

  it("rejects a truncated path instead of interpreting a point as the next table", () => {
    const input = track(0x01070613);
    const at = input.indexOf(0x47);
    expect(() => readRoles(new StyleReader(new Binary(input), 12, at + 12))).toThrow(RangeError);
  });
});
